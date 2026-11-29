import type { Bounds, Frame, Rectangle } from "./types.js"

/** Conservative AABB after rotating the coordinate frame by -frame.angle. */
export function project(rect: Rectangle, frame: Frame): Bounds {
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
