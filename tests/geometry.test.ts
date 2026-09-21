import { expect, test } from "bun:test"
import {
  segmentsTouch,
  type TraceSegment,
} from "../scripts/benchmark/lib/geometry.js"

const segment = (
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  width = 0.2,
): TraceSegment => ({ traceId: "a", layer: "top", x1, y1, x2, y2, width })

test("exact capsule check handles crossings, parallel spacing, round caps and degenerate segments", () => {
  expect(segmentsTouch(segment(-10, 0, 10, 0), segment(0, -10, 0, 10))).toBe(
    true,
  )
  expect(segmentsTouch(segment(0, 0, 10, 10), segment(0, 1, 10, 11))).toBe(
    false,
  )
  expect(segmentsTouch(segment(0, 0, 1, 0), segment(1.15, 0, 2, 0))).toBe(true)
  expect(segmentsTouch(segment(0, 0, 1, 0), segment(1.21, 0, 2, 0))).toBe(false)
  expect(segmentsTouch(segment(0, 0, 1, 0), segment(1.15, 0.15, 2, 0.15))).toBe(
    false,
  )
  expect(segmentsTouch(segment(0, 0, 1, 0), segment(0, 0.2, 1, 0.2))).toBe(true)
  expect(segmentsTouch(segment(0, 0, 1, 0), segment(0, 0.3, 1, 0.3), 0.1)).toBe(
    true,
  )
  expect(segmentsTouch(segment(0, 0, 0, 0), segment(0.1, 0, 0.1, 0))).toBe(true)
  expect(segmentsTouch(segment(0, 0, 0, 0), segment(1, 0, 1, 0))).toBe(false)
  expect(segmentsTouch(segment(0, 0, 2, 0, 0), segment(1, 0, 3, 0, 0))).toBe(
    true,
  )
  expect(segmentsTouch(segment(0, 0, 1, 0, 0), segment(2, 0, 3, 0, 0))).toBe(
    false,
  )
})
