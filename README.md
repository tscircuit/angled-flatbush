# angled-flatbush

A static spatial index for rotated rectangles, using [Flatbush](https://github.com/mourner/flatbush) internally in multiple coordinate frames.

A long, thin 45° rectangle occupies a large world-axis bounding box. Rotating the index's coordinate frame by 45° makes that rectangle's bounds tight again. `angled-flatbush` chooses a frame for each item and searches across frames, reducing candidates that need an expensive exact geometry check.

## Usage

```ts
import AngledFlatbush from "angled-flatbush"

const index = new AngledFlatbush(2, { angles: [0, 45] })

const diagonalId = index.add({
  centerX: 10,
  centerY: 10,
  width: 20,
  height: 0.2,
  rotation: 45, // counterclockwise degrees about the center
})
const rectangleId = index.add(0, 0, 2, 2) // minX, minY, maxX, maxY
index.finish()

const candidates = index.search({
  centerX: 10,
  centerY: 10,
  width: 5,
  height: 0.2,
  rotation: -45,
})
const axisAlignedCandidates = index.search(0, 0, 5, 5)

// IDs are insertion IDs. Apply your own exact shape-intersection test afterward.
```

## How it works

1. Project each rectangle into the configured frames, defaulting to 0° and 45°.
2. Put the item into the **one Flatbush with the smallest projected bounding-box area**. Insertion IDs remain global across the indexes.
3. Project a query into every populated index and search all of them.
4. Reject candidates whose bounds do not overlap the query in any other configured frame. These extra bounds tests address queries that fit poorly in another frame.

Each item occurs in exactly one tree, so results have no duplicates. We also retain the projected bounds in every frame for step 4. With `k` frames and `n` objects, these bounds take `32kn` bytes, in addition to Flatbush buffers and ID maps. More angles can tighten candidates but increase memory and query work.

Rotations preserve intersections. If two shapes intersect, their enclosing bounds overlap in every frame, including the frame containing the indexed item. Searching every tree and using conservative bounds filters therefore preserves intersection candidates. Bounds receive a small outward floating-point padding to preserve touching edges under rotation.

This is a **broad-phase index**. Results can include false positives and still need an exact geometric check. It does not detect shorts, connectivity, or design-rule violations by itself.

## API

The package exports `AngledFlatbush` as both default and named exports, plus the `RotatedRectangle`, `AngledFlatbushOptions` and `ProjectionStats` types.

- `new AngledFlatbush(numItems, { angles?: number[], nodeSize?: number })`: exact capacity, including zero; default node size 16. Equivalent frames modulo 90° are deduplicated.
- `add({ centerX, centerY, width, height, rotation? })`: adds a rectangle; rotation defaults to zero. Returns its insertion ID.
- `add(minX, minY, maxX?, maxY?)`: Flatbush-style bounds; omitted maxima create a point.
- `finish()`: builds the trees. Must be called exactly once, after adding the declared number of items.
- `search(rectangle, filter?)` or `search(minX, minY, maxX, maxY, filter?)`: unique candidate insertion IDs, in unspecified order. An optional `(id) => boolean` filters results.
- `projectionStats`: per-frame item counts, Flatbush buffer bytes, and additional bounds bytes.
- `numItems`, `nodeSize`, `angles`: index configuration.

Dimensions must be nonnegative; zero-width lines and points are supported. Coordinates and rotations must be finite, and projected bounds must fit in finite JavaScript numbers. Inputs are copied during insertion. The index is immutable after `finish()`.

The initial API covers insertion, building, and intersection queries. Flatbush's nearest-neighbor and binary serialization APIs are not implemented.

## Board benchmark

```sh
bun install --frozen-lockfile
bun run benchmark
```

[`scripts/benchmark/benchmark01-am3552-board.ts`](scripts/benchmark/benchmark01-am3552-board.ts) uses the actual AM3352 board traces. The filename preserves the requested `am3552` spelling; the fixture is from the AM3352 board.

Both indexes run the same exact copper geometry check after candidate selection. The benchmark separately measures index construction, searches, and exact geometry. It verifies every resulting segment pair against an index-free brute-force reference and reports the resulting unique trace pairs too.

See [methodology and measured results](scripts/benchmark/README.md), including the tradeoff: on this board, the angled index reduces geometry candidates substantially but takes longer overall because ordinary Flatbush already narrows the segmented traces very effectively. Fewer candidates do not automatically mean a faster complete check.

## Development

The initial version is available in this repository; it has not been published to npm.

```sh
git clone https://github.com/tscircuit/angled-flatbush.git
cd angled-flatbush
bun install --frozen-lockfile
bun test
bun run typecheck
bun run build
bun run benchmark
```

The build produces ESM JavaScript and TypeScript declarations in `dist/`. The library itself does not depend on Bun; Bun runs the tests and benchmark.

Tests include seeded arbitrary-angle comparisons against an independent separating-axis implementation, touching edges and points, cross-frame queries, custom projections, input validation, and the static index lifecycle.
