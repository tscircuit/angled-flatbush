import type { Rectangle, RotatedRectangle } from "./types.js"

export function validateRectangle(rect: RotatedRectangle): Rectangle {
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
