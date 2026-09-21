# AM3352 trace-to-trace benchmark

Run from the repository root:

```sh
bun run benchmark
bun run benchmark --runs 15 --warmup 5 --clearance 0.1
bun run benchmark --fixture /path/to/circuit.json --output /tmp/result.json
```

The requested script name is `benchmark01-am3552-board.ts`; the actual board is AM3352. The bundled, offline fixture contains all 1,975 `pcb_trace` objects extracted from the four-layer dogbone board. Its manifest records provenance and SHA-256 hashes. The script checks the bundled fixture hash before benchmarking. A custom fixture may be a trace array or a full circuit JSON array, optionally gzip-compressed.

## Geometry and accuracy

- Split routes into the 5,914 consecutive wire-to-wire segments on the same layer. Retain the start point's width, including zero-length segments. Via transitions are counted but do not become planar copper segments. No trace is approximated by one large box.
- Treat each wire segment as a uniform-width capsule: a centerline segment swept by a disk of radius half the width. The narrow phase checks centerline crossings and the minimum segment distance against the combined radii. `--clearance` adds the requested edge-to-edge clearance to that radius sum.
- Use separate indexes per layer for both methods. Compare each unordered segment pair once, skipping only pairs belonging to the same trace. Include contacts on the same logical net: this is a physical-contact benchmark, not a shorts-only test.
- Regular Flatbush gets **tight world-axis capsule bounds**. Angled Flatbush gets a conservative rotated rectangle of dimensions `(segment length + width + clearance) × (width + clearance)`. Both enclose the same copper/clearance geometry. The regular baseline is deliberately not penalized with the looser world-axis bounds of the enclosing rotated rectangle.
- Both methods invoke the **same exact capsule predicate** on every candidate pair. Separately, brute force enumerates every eligible segment pair without either index. Verify the complete segment-contact set against brute force, then aggregate unique trace-contact pairs. The process fails on missed, extra, or duplicate pairs.
- Report broad-phase false positives separately from final accuracy. Contacts include intentional same-net connections; these counts are not counts of board errors. The benchmark excludes vias, pads, pours and the rest of DRC.

## Timing

Three warmup iterations precede nine measured iterations by default, alternating method order. Each measured iteration rebuilds its indexes. Every warmup and measured iteration is checked for accuracy.

1. **Build:** allocation, insertion and `finish()` for all layer indexes.
2. **Search:** all queries, projected-bounds filters, self/same-trace filtering and candidate-pair collection.
3. **Geometry:** a separate pass over candidate pairs using the exact capsule predicate; includes pair decoding and collection of successful contacts.

One timer surrounds each complete stage. There is no timer call per intersection test. File loading, fixture decoding, shape preparation, brute-force reference, validation, hashing, trace-pair aggregation and console output are outside these stage timings. Preparation and brute force have separate reported timings. Total is build + search + geometry; the median total is computed from each run's total, so it need not equal the sum of stage medians. JSON includes all raw samples, timing ranges, runtime, CPU, configuration, hashes, and index-buffer sizes. Memory figures exclude JavaScript object overhead and ID arrays; the angled index's additional projected-bounds buffers are reported separately.

## Measured result

Bun 1.3.2, Apple M3 Pro, darwin/arm64; measured 2026-09-21T19:37:26.981Z. Clearance: 0 mm. 9 measured iterations after 3 warmups.

| Method | Build ms | Search ms | Exact geometry ms | Total ms | Candidate pairs | Broad-phase false positives |
|---|---:|---:|---:|---:|---:|---:|
| flatbush | 0.462 | 3.816 | 0.289 | 4.578 | 3,217 | 2,010 |
| angled-flatbush | 1.678 | 8.490 | 0.125 | 10.224 | 1,281 | 74 |

Both methods return **1,207 exact segment contacts across 1,039 unique trace pairs**, with **zero false negatives and zero false positives after geometry**. Brute force checks 5,966,062 eligible pairs.

The angled index reduces candidate pairs by **60.2%** and the geometry stage is **2.31× faster** in this run. However, it is **2.23× slower overall**. Ordinary Flatbush already rejects nearly all pairs on these short, segmented board routes, so projection and multiple-tree overhead outweigh the saved geometry work. A workload with long diagonal objects or a more expensive narrow phase may have a different tradeoff; this result does not demonstrate an end-to-end DRC speedup.

[Raw samples and metadata](results/benchmark01-am3552-board.json). Timings are machine-dependent observations, not CI performance thresholds.
