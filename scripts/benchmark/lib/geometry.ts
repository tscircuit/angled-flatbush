import type { RotatedRectangle } from "../../../src/index.js"

export interface TraceSegment {
  traceId: string
  layer: string
  x1: number
  y1: number
  x2: number
  y2: number
  width: number
}

export type Bounds = [number, number, number, number]

/** Encloses a round-ended copper segment (a capsule), including its end caps. */
export function segmentRectangle(
  s: TraceSegment,
  clearance = 0,
): RotatedRectangle {
  return {
    centerX: (s.x1 + s.x2) / 2,
    centerY: (s.y1 + s.y2) / 2,
    width: Math.hypot(s.x2 - s.x1, s.y2 - s.y1) + s.width + clearance,
    height: s.width + clearance,
    rotation: (Math.atan2(s.y2 - s.y1, s.x2 - s.x1) * 180) / Math.PI,
  }
}

/** Tight world-axis capsule bounds; gives regular Flatbush its strongest baseline. */
export function segmentBounds(s: TraceSegment, clearance = 0): Bounds {
  const r = (s.width + clearance) / 2
  return [
    Math.min(s.x1, s.x2) - r,
    Math.min(s.y1, s.y2) - r,
    Math.max(s.x1, s.x2) + r,
    Math.max(s.y1, s.y2) + r,
  ]
}

function pointSegmentDistanceSquared(
  x: number,
  y: number,
  s: TraceSegment,
): number {
  const dx = s.x2 - s.x1
  const dy = s.y2 - s.y1
  const lengthSquared = dx * dx + dy * dy
  const t =
    lengthSquared === 0
      ? 0
      : Math.max(
          0,
          Math.min(1, ((x - s.x1) * dx + (y - s.y1) * dy) / lengthSquared),
        )
  const ex = x - (s.x1 + t * dx)
  const ey = y - (s.y1 + t * dy)
  return ex * ex + ey * ey
}

function orientation(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
): number {
  return (bx - ax) * (cy - ay) - (by - ay) * (cx - ax)
}

/** Exact narrow phase for uniform-width, round-ended straight copper segments. */
export function segmentsTouch(
  a: TraceSegment,
  b: TraceSegment,
  clearance = 0,
): boolean {
  const o1 = orientation(a.x1, a.y1, a.x2, a.y2, b.x1, b.y1)
  const o2 = orientation(a.x1, a.y1, a.x2, a.y2, b.x2, b.y2)
  const o3 = orientation(b.x1, b.y1, b.x2, b.y2, a.x1, a.y1)
  const o4 = orientation(b.x1, b.y1, b.x2, b.y2, a.x2, a.y2)
  if (
    ((o1 < 0 && o2 > 0) || (o1 > 0 && o2 < 0)) &&
    ((o3 < 0 && o4 > 0) || (o3 > 0 && o4 < 0))
  )
    return true
  // Also handles collinearity, shared endpoints, parallel segments and points.
  const distanceSquared = Math.min(
    pointSegmentDistanceSquared(a.x1, a.y1, b),
    pointSegmentDistanceSquared(a.x2, a.y2, b),
    pointSegmentDistanceSquared(b.x1, b.y1, a),
    pointSegmentDistanceSquared(b.x2, b.y2, a),
  )
  const radius = (a.width + b.width) / 2 + clearance
  return distanceSquared <= radius * radius
}
