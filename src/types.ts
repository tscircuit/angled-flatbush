import type Flatbush from "flatbush"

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

export type Bounds = [minX: number, minY: number, maxX: number, maxY: number]
export type Filter = (id: number) => boolean
export type Frame = {
  angle: number
  cos: number
  sin: number
  ids: number[]
  bounds: Float64Array
  index?: Flatbush
}
export type Rectangle = Required<RotatedRectangle> & {
  cos: number
  sin: number
}
