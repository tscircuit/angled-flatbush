import Flatbush from "flatbush"
import { canonicalizeAngles } from "./canonicalize-angles.js"
import { fromBounds } from "./from-bounds.js"
import { project } from "./project-rectangle.js"
import type {
  AngledFlatbushOptions,
  Bounds,
  Filter,
  Frame,
  ProjectionStats,
  RotatedRectangle,
} from "./types.js"
import { validateRectangle } from "./validate-rectangle.js"

export type {
  AngledFlatbushOptions,
  ProjectionStats,
  RotatedRectangle,
} from "./types.js"

/** A static broad-phase index. Search results still require an exact geometry check. */
export class AngledFlatbush {
  readonly numItems: number
  readonly nodeSize: number
  readonly angles: readonly number[]
  private readonly frames: Frame[]
  private count = 0
  private finished = false

  constructor(numItems: number, options: AngledFlatbushOptions = {}) {
    if (!Number.isSafeInteger(numItems) || numItems < 0) {
      throw new RangeError("numItems must be a nonnegative safe integer")
    }
    const nodeSize = options.nodeSize ?? 16
    if (!Number.isInteger(nodeSize) || nodeSize < 2 || nodeSize > 65535) {
      throw new RangeError("nodeSize must be an integer between 2 and 65535")
    }
    // Frames 90 degrees apart have identical bounding-box area and overlap tests.
    this.angles = canonicalizeAngles(options.angles ?? [0, 45])
    this.numItems = numItems
    this.nodeSize = nodeSize
    const frames: Frame[] = []
    for (const angle of this.angles) {
      frames.push({
        angle,
        cos: Math.cos((angle * Math.PI) / 180),
        sin: Math.sin((angle * Math.PI) / 180),
        ids: [],
        bounds: new Float64Array(numItems * 4),
      })
    }
    this.frames = frames
  }

  /** Returns the insertion ID, independent of the selected projection. */
  add(rect: RotatedRectangle): number
  add(minX: number, minY: number, maxX?: number, maxY?: number): number
  add(
    rectOrX: RotatedRectangle | number,
    minY?: number,
    maxX?: number,
    maxY?: number,
  ): number {
    if (this.finished) throw new Error("Cannot add after finish()")
    if (this.count >= this.numItems) {
      throw new Error("Cannot add more than numItems rectangles")
    }
    const rect = validateRectangle(
      typeof rectOrX === "number"
        ? fromBounds({
            minX: rectOrX,
            minY: minY ?? NaN,
            maxX: maxX ?? rectOrX,
            maxY: maxY ?? minY ?? NaN,
          })
        : rectOrX,
    )
    let bestFrame = this.frames[0]
    let bestArea = Infinity
    // Compare normalized areas without translation or rounding-padding effects.
    const scale = Math.max(rect.width, rect.height, Number.MIN_VALUE)
    const width = rect.width / scale
    const height = rect.height / scale
    for (const frame of this.frames) {
      const bounds = project(rect, frame)
      frame.bounds.set(bounds, this.count * 4)
      const cos = Math.abs(rect.cos * frame.cos + rect.sin * frame.sin)
      const sin = Math.abs(rect.sin * frame.cos - rect.cos * frame.sin)
      const area = (width * cos + height * sin) * (width * sin + height * cos)
      if (area < bestArea) {
        bestFrame = frame
        bestArea = area
      }
    }
    const id = this.count++
    if (bestFrame) bestFrame.ids.push(id)
    return id
  }

  finish(): void {
    if (this.finished) throw new Error("finish() has already been called")
    if (this.count !== this.numItems) {
      throw new Error(
        `Expected ${this.numItems} rectangles, received ${this.count}`,
      )
    }
    for (const frame of this.frames) {
      if (frame.ids.length === 0) continue
      const index = new Flatbush(frame.ids.length, this.nodeSize)
      for (const id of frame.ids) {
        const offset = id * 4
        index.add(
          frame.bounds[offset] ?? 0,
          frame.bounds[offset + 1] ?? 0,
          frame.bounds[offset + 2] ?? 0,
          frame.bounds[offset + 3] ?? 0,
        )
      }
      index.finish()
      frame.index = index
    }
    this.finished = true
  }

  /** Returns unique insertion IDs of candidates; result order is unspecified. */
  search(rect: RotatedRectangle, filter?: Filter): number[]
  search(
    minX: number,
    minY: number,
    maxX: number,
    maxY: number,
    filter?: Filter,
  ): number[]
  search(
    rectOrX: RotatedRectangle | number,
    yOrFilter?: number | Filter,
    maxX?: number,
    maxY?: number,
    boundsFilter?: Filter,
  ): number[] {
    if (!this.finished) throw new Error("Call finish() before searching")
    const rect = validateRectangle(
      typeof rectOrX === "number"
        ? fromBounds({
            minX: rectOrX,
            minY: typeof yOrFilter === "number" ? yOrFilter : NaN,
            maxX: maxX ?? NaN,
            maxY: maxY ?? NaN,
          })
        : rectOrX,
    )
    const filter =
      typeof rectOrX === "number"
        ? boundsFilter
        : (yOrFilter as Filter | undefined)
    const results: number[] = []
    const queryBounds: Bounds[] = []
    for (const frame of this.frames) {
      queryBounds.push(project(rect, frame))
    }
    for (const [frameId, frame] of this.frames.entries()) {
      const queryBound = queryBounds[frameId]
      if (!frame.index || !queryBound) continue
      const candidateLocalIds = frame.index.search(
        queryBound[0],
        queryBound[1],
        queryBound[2],
        queryBound[3],
      )
      for (const localId of candidateLocalIds) {
        const id = frame.ids[localId]
        if (id === undefined) continue
        const offset = id * 4
        let overlapsAllFrames = true
        // Still a broad-phase test: intersect projected AABBs, not original shapes.
        for (let other = 0; other < this.frames.length; other++) {
          if (other === frameId) continue
          const otherFrame = this.frames[other]
          const query = queryBounds[other]
          if (!otherFrame || !query) continue
          const bounds = otherFrame.bounds
          if (
            (bounds[offset] ?? 0) > query[2] ||
            (bounds[offset + 1] ?? 0) > query[3] ||
            (bounds[offset + 2] ?? 0) < query[0] ||
            (bounds[offset + 3] ?? 0) < query[1]
          ) {
            overlapsAllFrames = false
            break
          }
        }
        if (overlapsAllFrames && (!filter || filter(id))) {
          results.push(id)
        }
      }
    }
    return results
  }

  get projectionStats(): ProjectionStats[] {
    const stats: ProjectionStats[] = []
    for (const frame of this.frames) {
      stats.push({
        angle: frame.angle,
        numItems: frame.ids.length,
        indexBytes: frame.index?.data.byteLength ?? 0,
        boundsBytes: frame.bounds.byteLength,
      })
    }
    return stats
  }
}

export default AngledFlatbush
