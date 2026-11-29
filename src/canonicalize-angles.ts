export function canonicalizeAngles(
  angles: readonly number[],
): readonly number[] {
  if (angles.length === 0 || !angles.every(Number.isFinite)) {
    throw new RangeError("angles must contain at least one finite angle")
  }
  const canonical: number[] = []
  const scales: number[] = []
  for (const rawAngle of angles) {
    const remainder = rawAngle % 90
    const wrapped =
      remainder < 0 ? remainder + 90 : remainder === 0 ? 0 : remainder
    const normalized = wrapped === 90 ? 0 : wrapped
    const scale = Math.max(90, Math.abs(rawAngle))
    let duplicate = false
    for (let i = 0; i < canonical.length; i++) {
      const existing = canonical[i] ?? 0
      const diff = Math.abs(existing - normalized)
      const circularDiff = Math.min(diff, 90 - diff)
      const tolerance = 8 * Number.EPSILON * Math.max(scale, scales[i] ?? 90)
      if (circularDiff <= tolerance) {
        duplicate = true
        break
      }
    }
    if (!duplicate) {
      canonical.push(normalized)
      scales.push(scale)
    }
  }
  return Object.freeze(canonical)
}
