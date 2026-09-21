import Flatbush from "flatbush"

/** Rotation is counterclockwise in degrees, about the rectangle's center. */
export interface RotatedRectangle {
  centerX: number
  centerY: number
  width: number
  height: number
  rotation?: number
}

export interface AngledFlatbushOptions {
  /** Coordinate-frame rotations in degrees. Defaults to [0, 45]. */
  angles?: readonly number[]
  nodeSize?: number
}

export interface ProjectionStats {
  angle: number
  numItems: number
  /** Flatbush buffer only; excludes ID maps and JavaScript overhead. */
  indexBytes: number
  /** Projected item bounds used to reject candidates in other frames. */
  boundsBytes: number
}

type Bounds = [minX: number, minY: number, maxX: number, maxY: number]
type Filter = (id: number) => boolean
type Frame = {
  angle: number
  cos: number
  sin: number
  ids: number[]
  bounds: Float64Array
  index?: Flatbush
}
type Rectangle = Required<RotatedRectangle> & { cos: number; sin: number }

function validateRectangle(rect: RotatedRectangle): Rectangle {
  const { centerX, centerY, width, height, rotation = 0 } = rect
  if (![centerX, centerY, width, height, rotation].every(Number.isFinite)) {
    throw new RangeError(
      "Rectangle coordinates, dimensions and rotation must be finite",
    )
  }
  if (width < 0 || height < 0) {
    throw new RangeError("Rectangle dimensions must be nonnegative")
  }
  const radians = ((rotation % 360) * Math.PI) / 180
  return {
    centerX,
    centerY,
    width,
    height,
    rotation,
    cos: Math.cos(radians),
    sin: Math.sin(radians),
  }
}

function fromBounds(
  minX: number,
  minY: number,
  maxX: number,
  maxY: number,
): RotatedRectangle {
  if (
    ![minX, minY, maxX, maxY].every(Number.isFinite) ||
    minX > maxX ||
    minY > maxY
  ) {
    throw new RangeError("Bounds must be finite and ordered min <= max")
  }
  return {
    centerX: minX / 2 + maxX / 2,
    centerY: minY / 2 + maxY / 2,
    width: maxX - minX,
    height: maxY - minY,
  }
}

/** Conservative AABB after rotating the coordinate frame by -frame.angle. */
function project(rect: Rectangle, frame: Frame): Bounds {
  const x = rect.centerX * frame.cos + rect.centerY * frame.sin
  const y = -rect.centerX * frame.sin + rect.centerY * frame.cos
  const cos = Math.abs(rect.cos * frame.cos + rect.sin * frame.sin)
  const sin = Math.abs(rect.sin * frame.cos - rect.cos * frame.sin)
  const halfWidth = (rect.width / 2) * cos + (rect.height / 2) * sin
  const halfHeight = (rect.width / 2) * sin + (rect.height / 2) * cos
  // Expand outwards to keep touching edges conservative under floating-point rotation.
  const tolerance =
    32 *
    Number.EPSILON *
    Math.max(
      1,
      Math.abs(rect.centerX),
      Math.abs(rect.centerY),
      rect.width,
      rect.height,
    )
  const bounds: Bounds = [
    x - halfWidth - tolerance,
    y - halfHeight - tolerance,
    x + halfWidth + tolerance,
    y + halfHeight + tolerance,
  ]
  if (!bounds.every(Number.isFinite)) {
    throw new RangeError("Projected bounds exceed the finite coordinate range")
  }
  return bounds
}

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
    const angles = options.angles ?? [0, 45]
    if (angles.length === 0 || !angles.every(Number.isFinite)) {
      throw new RangeError("angles must contain at least one finite angle")
    }
    // Frames 90 degrees apart have identical bounding-box area and overlap tests.
    this.angles = Object.freeze([
      ...new Set(angles.map((angle) => ((angle % 90) + 90) % 90)),
    ])
    this.numItems = numItems
    this.nodeSize = nodeSize
    this.frames = this.angles.map((angle) => ({
      angle,
      cos: Math.cos((angle * Math.PI) / 180),
      sin: Math.sin((angle * Math.PI) / 180),
      ids: [],
      bounds: new Float64Array(numItems * 4),
    }))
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
    if (this.count >= this.numItems)
      throw new Error("Cannot add more than numItems rectangles")
    const rect = validateRectangle(
      typeof rectOrX === "number"
        ? fromBounds(rectOrX, minY!, maxX ?? rectOrX, maxY ?? minY!)
        : rectOrX,
    )
    let bestFrame = this.frames[0]!
    let bestArea = Infinity
    // Compare normalized areas without translation or rounding-padding effects.
    const scale = Math.max(rect.width, rect.height, Number.MIN_VALUE)
    const width = rect.width / scale,
      height = rect.height / scale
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
    bestFrame.ids.push(id)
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
          frame.bounds[offset]!,
          frame.bounds[offset + 1]!,
          frame.bounds[offset + 2]!,
          frame.bounds[offset + 3]!,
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
        ? fromBounds(rectOrX, yOrFilter as number, maxX!, maxY!)
        : rectOrX,
    )
    const filter =
      typeof rectOrX === "number"
        ? boundsFilter
        : (yOrFilter as Filter | undefined)
    const results: number[] = []
    const queryBounds = this.frames.map((frame) => project(rect, frame))
    for (const [frameId, frame] of this.frames.entries()) {
      if (!frame.index) continue
      frame.index.search(...queryBounds[frameId]!, (localId) => {
        const id = frame.ids[localId]!
        const offset = id * 4
        // Still a broad-phase test: intersect projected AABBs, not original shapes.
        for (let other = 0; other < this.frames.length; other++) {
          if (other === frameId) continue
          const bounds = this.frames[other]!.bounds
          const query = queryBounds[other]!
          if (
            bounds[offset]! > query[2] ||
            bounds[offset + 1]! > query[3] ||
            bounds[offset + 2]! < query[0] ||
            bounds[offset + 3]! < query[1]
          )
            return false
        }
        if (!filter || filter(id)) results.push(id)
        return false // Collect global IDs directly, avoiding a second result array.
      })
    }
    return results
  }

  get projectionStats(): ProjectionStats[] {
    return this.frames.map((frame) => ({
      angle: frame.angle,
      numItems: frame.ids.length,
      indexBytes: frame.index?.data.byteLength ?? 0,
      boundsBytes: frame.bounds.byteLength,
    }))
  }
}

export default AngledFlatbush
