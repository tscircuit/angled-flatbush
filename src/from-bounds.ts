import type { RotatedRectangle } from "./types.js"

export function fromBounds(bounds: {
  minX: number
  minY: number
  maxX: number
  maxY: number
}): RotatedRectangle {
  const { minX, minY, maxX, maxY } = bounds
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
