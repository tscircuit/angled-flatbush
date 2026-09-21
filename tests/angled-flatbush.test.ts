import { expect, test } from "bun:test"
import AngledFlatbush, { type RotatedRectangle } from "../src/index.js"

// Independent SAT reference: transform corners, then test all four edge normals.
function intersects(a: RotatedRectangle, b: RotatedRectangle): boolean {
  function corners(r: RotatedRectangle): [number, number][] {
    const theta = ((r.rotation ?? 0) * Math.PI) / 180
    const cos = Math.cos(theta),
      sin = Math.sin(theta)
    return [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ].map(([sx, sy]) => {
      const x = (sx! * r.width) / 2,
        y = (sy! * r.height) / 2
      return [r.centerX + x * cos - y * sin, r.centerY + x * sin + y * cos]
    })
  }
  const ac = corners(a),
    bc = corners(b)
  for (const r of [a, b]) {
    for (const degrees of [r.rotation ?? 0, (r.rotation ?? 0) + 90]) {
      const theta = (degrees * Math.PI) / 180
      const dot = ([x, y]: [number, number]) =>
        x * Math.cos(theta) + y * Math.sin(theta)
      const ap = ac.map(dot),
        bp = bc.map(dot)
      if (
        Math.max(...ap) < Math.min(...bp) - 1e-10 ||
        Math.max(...bp) < Math.min(...ap) - 1e-10
      )
        return false
    }
  }
  return true
}

test("assigns each rectangle to its smallest-area projection and preserves insertion IDs", () => {
  const index = new AngledFlatbush(3)
  expect(
    index.add({ centerX: 0, centerY: 0, width: 10, height: 0.1, rotation: 45 }),
  ).toBe(0)
  expect(index.add(-1, -1, 1, 1)).toBe(1)
  expect(
    index.add({
      centerX: 0,
      centerY: 0,
      width: 10,
      height: 0.1,
      rotation: -45,
    }),
  ).toBe(2)
  index.finish()
  expect(index.projectionStats.map((p) => p.numItems)).toEqual([1, 2])
  expect(index.search(-10, -10, 10, 10).sort()).toEqual([0, 1, 2])
  expect(index.search(-10, -10, 10, 10, (id) => id === 2)).toEqual([2])
})

test("rejects distant parallel diagonal rectangles whose world bounding boxes overlap", () => {
  const rect = { centerX: 0, centerY: 0, width: 100, height: 0.1, rotation: 45 }
  const index = new AngledFlatbush(1)
  index.add(rect)
  index.finish()
  expect(index.search({ ...rect, centerX: 1, centerY: -1 })).toEqual([])
  expect(index.search({ ...rect, centerX: 0.01 })).toEqual([0])
})

test("searches all projections, including when the query best fits a different one", () => {
  const index = new AngledFlatbush(2)
  index.add({ centerX: 0, centerY: 0, width: 100, height: 0.1, rotation: 45 })
  index.add({ centerX: 0, centerY: 0, width: 100, height: 0.1 })
  index.finish()
  expect(
    index.search({ centerX: 0, centerY: 0, width: 0.1, height: 100 }).sort(),
  ).toEqual([0, 1])
})

test("supports custom angles and canonicalizes equivalent coordinate frames", () => {
  const index = new AngledFlatbush(1, { angles: [0, 17, 90, 107, -73] })
  index.add({ centerX: 5, centerY: -5, width: 100, height: 0.1, rotation: 17 })
  index.finish()
  expect(index.angles).toEqual([0, 17])
  expect(index.projectionStats.map((p) => p.numItems)).toEqual([0, 1])
  expect(index.search(4, -6, 6, -4)).toEqual([0])
})

test("includes rotated touching edges, corners, lines and points", () => {
  for (const rotation of [0, 17, 45, 89, 135, -17]) {
    const theta = (rotation * Math.PI) / 180
    const rect = {
      centerX: 1000,
      centerY: -2000,
      width: 10,
      height: 2,
      rotation,
    }
    const index = new AngledFlatbush(3)
    index.add(rect)
    index.add({ ...rect, width: 0, height: 0 })
    index.add({ ...rect, height: 0 })
    index.finish()
    expect(
      index.search({
        ...rect,
        centerX: rect.centerX + 10 * Math.cos(theta),
        centerY: rect.centerY + 10 * Math.sin(theta),
      }),
    ).toContain(0)
    expect(index.search({ ...rect, width: 0, height: 0 }).sort()).toEqual([
      0, 1, 2,
    ])
    const corner = {
      centerX: rect.centerX + 5 * Math.cos(theta) - Math.sin(theta),
      centerY: rect.centerY + 5 * Math.sin(theta) + Math.cos(theta),
      width: 0,
      height: 0,
    }
    expect(index.search(corner)).toContain(0)
  }
})

test("has no false negatives against independent SAT for seeded arbitrary rotations", () => {
  let seed = 429
  const random = () =>
    (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32
  const rectangle = (): RotatedRectangle => ({
    centerX: random() * 200 - 100,
    centerY: random() * 200 - 100,
    width: random() * 80,
    height: random() * 3,
    rotation: random() * 720 - 360,
  })
  const rectangles = Array.from({ length: 600 }, rectangle)
  const queries = Array.from({ length: 150 }, rectangle)
  for (const angles of [[0, 45], [0], [17, 39, 76]]) {
    const index = new AngledFlatbush(rectangles.length, { angles })
    for (const rect of rectangles) index.add(rect)
    index.finish()
    for (const query of queries) {
      const candidates = index.search(query)
      expect(new Set(candidates).size).toBe(candidates.length)
      const actual = candidates
        .filter((id) => intersects(rectangles[id]!, query))
        .sort((a, b) => a - b)
      const expected = rectangles.flatMap((rect, id) =>
        intersects(rect, query) ? [id] : [],
      )
      expect(actual).toEqual(expected)
    }
  }
})

test("does not retain mutable input objects and handles an empty index", () => {
  const index = new AngledFlatbush(1)
  const rect = { centerX: 0, centerY: 0, width: 2, height: 2 }
  index.add(rect)
  rect.centerX = 1000
  index.finish()
  expect(index.search(-1, -1, 1, 1)).toEqual([0])
  const empty = new AngledFlatbush(0)
  empty.finish()
  expect(empty.search(-1, -1, 1, 1)).toEqual([])
})

test("validates inputs and the static index lifecycle", () => {
  for (const count of [-1, 0.5, NaN, Infinity])
    expect(() => new AngledFlatbush(count)).toThrow()
  expect(() => new AngledFlatbush(1, { angles: [] })).toThrow()
  expect(() => new AngledFlatbush(1, { angles: [NaN] })).toThrow()
  expect(() => new AngledFlatbush(1, { nodeSize: 1 })).toThrow()
  const index = new AngledFlatbush(1)
  expect(() => index.search(0, 0, 1, 1)).toThrow()
  expect(() => index.finish()).toThrow()
  expect(() => index.add(1, 0, -1, 0)).toThrow()
  expect(() =>
    index.add({ centerX: 0, centerY: 0, width: -1, height: 1 }),
  ).toThrow()
  expect(() =>
    index.add({ centerX: Infinity, centerY: 0, width: 1, height: 1 }),
  ).toThrow()
  index.add(0, 0)
  expect(() => index.add(1, 1)).toThrow()
  index.finish()
  expect(() => index.finish()).toThrow()
  expect(() => index.add(1, 1)).toThrow()
  expect(() => index.search(1, 0, 0, 0)).toThrow()
})
