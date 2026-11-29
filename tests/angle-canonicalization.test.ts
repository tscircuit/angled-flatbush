import { expect, test } from "bun:test"
import { AngledFlatbush } from "../src/index.js"

test("preserves exact canonical fractional angles in [0, 90) and deduplicates modulo-90 frames", () => {
  const single = new AngledFlatbush(1, { angles: [0.1, 12.3, 1e-16] })
  expect(single.angles).toEqual([0.1, 12.3, 1e-16])

  const orthogonalDuplicates = new AngledFlatbush(2, {
    angles: [33.7, 123.7, -56.3, 213.7, 0.2, 90.2, -89.8],
  })
  expect(orthogonalDuplicates.angles).toEqual([33.7, 0.2])
  expect(orthogonalDuplicates.projectionStats).toHaveLength(2)

  orthogonalDuplicates.add({
    centerX: 4,
    centerY: -3,
    width: 6,
    height: 1.2,
    rotation: 123.7,
  })
  orthogonalDuplicates.add({
    centerX: 4,
    centerY: -3,
    width: 6,
    height: 1.2,
    rotation: -89.8,
  })
  orthogonalDuplicates.finish()

  const hits = orthogonalDuplicates
    .search({
      centerX: 4,
      centerY: -3,
      width: 1,
      height: 1,
      rotation: 33.7,
    })
    .sort((a, b) => a - b)
  expect(hits).toEqual([0, 1])
})
