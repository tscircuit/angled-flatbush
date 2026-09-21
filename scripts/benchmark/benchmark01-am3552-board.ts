import { createHash } from "node:crypto"
import { readFileSync, mkdirSync, writeFileSync } from "node:fs"
import { cpus, platform, arch } from "node:os"
import { dirname, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { gunzipSync } from "node:zlib"
import { parseArgs } from "node:util"
import Flatbush from "flatbush"
import AngledFlatbush from "../../src/index.js"
import {
  segmentBounds,
  segmentRectangle,
  segmentsTouch,
  type TraceSegment,
} from "./lib/geometry.js"

const { values } = parseArgs({
  args: process.argv.slice(2),
  options: {
    runs: { type: "string", default: "9" },
    warmup: { type: "string", default: "3" },
    clearance: { type: "string", default: "0" },
    fixture: { type: "string" },
    output: {
      type: "string",
      default: "scripts/benchmark/results/benchmark01-am3552-board.json",
    },
  },
})
const runs = Number(values.runs),
  warmup = Number(values.warmup),
  clearance = Number(values.clearance)
if (
  !Number.isInteger(runs) ||
  runs < 1 ||
  !Number.isInteger(warmup) ||
  warmup < 0 ||
  !Number.isFinite(clearance) ||
  clearance < 0
) {
  throw new Error(
    "--runs must be positive; --warmup a nonnegative integer; --clearance finite and nonnegative",
  )
}
const fixturePath = values.fixture
  ? resolve(values.fixture)
  : fileURLToPath(new URL("./fixtures/am3352-traces.json.gz", import.meta.url))
const fixtureBytes = readFileSync(fixturePath)
const fixtureJson = fixturePath.endsWith(".gz")
  ? gunzipSync(fixtureBytes)
  : fixtureBytes
const fixtureSha256 = createHash("sha256").update(fixtureJson).digest("hex")
if (!values.fixture) {
  const manifest = JSON.parse(
    readFileSync(
      new URL("./fixtures/am3352-traces.manifest.json", import.meta.url),
      "utf8",
    ),
  )
  if (manifest.traceJsonSha256 !== fixtureSha256)
    throw new Error("Bundled board fixture checksum mismatch")
}
type Wire = {
  route_type: "wire"
  x: number
  y: number
  layer: string
  width: number
}
type Via = { route_type: "via" }
type Trace = { type: string; pcb_trace_id: string; route: (Wire | Via)[] }
const traces = (JSON.parse(fixtureJson.toString()) as Trace[]).filter(
  (e) => e.type === "pcb_trace",
)
const preparationStart = performance.now()
const segments: TraceSegment[] = []
let layerTransitionPairs = 0,
  skippedViaPairs = 0
for (const trace of traces) {
  for (let i = 1; i < trace.route.length; i++) {
    const a = trace.route[i - 1]!,
      b = trace.route[i]!
    if (a.route_type !== "wire" || b.route_type !== "wire") {
      skippedViaPairs++
      continue
    }
    if (a.layer !== b.layer) {
      layerTransitionPairs++
      continue
    }
    if (![a.x, a.y, b.x, b.y, a.width].every(Number.isFinite) || a.width < 0)
      throw new Error(`Invalid wire in ${trace.pcb_trace_id}`)
    // Circuit JSON uses the starting wire point's width for this segment.
    segments.push({
      traceId: trace.pcb_trace_id,
      layer: a.layer,
      x1: a.x,
      y1: a.y,
      x2: b.x,
      y2: b.y,
      width: a.width,
    })
  }
}
if (segments.length === 0)
  throw new Error("Fixture has no copper wire segments")
const n = segments.length
if (!Number.isSafeInteger(n * n))
  throw new Error("Fixture too large for numeric pair IDs")
const rectangles = segments.map((s) => segmentRectangle(s, clearance))
const bounds = segments.map((s) => segmentBounds(s, clearance))
const layerIds = new Map<string, number[]>()
for (const [id, segment] of segments.entries()) {
  const ids = layerIds.get(segment.layer) ?? []
  ids.push(id)
  layerIds.set(segment.layer, ids)
}
const preparationMs = performance.now() - preparationStart

const pairKey = (i: number, j: number) => i * n + j
const digest = (pairs: readonly number[]) =>
  createHash("sha256")
    .update([...pairs].sort((a, b) => a - b).join(","))
    .digest("hex")
const tracePairs = (pairs: readonly number[]) =>
  new Set(
    pairs.map((key) => {
      const a = segments[Math.floor(key / n)]!.traceId,
        b = segments[key % n]!.traceId
      return JSON.stringify(a < b ? [a, b] : [b, a])
    }),
  )

console.log(
  `${traces.length} traces, ${n} wire segments, ${layerIds.size} layers; clearance ${clearance} mm`,
)
console.log("Computing brute-force reference without a spatial index...")
// Independent candidate enumeration, with exactly the same narrow-phase predicate.
const reference: number[] = []
let bruteForcePairs = 0
const bruteForceStart = performance.now()
for (const ids of layerIds.values()) {
  for (let i = 0; i < ids.length; i++) {
    const ai = ids[i]!,
      a = segments[ai]!
    for (let j = i + 1; j < ids.length; j++) {
      const bi = ids[j]!,
        b = segments[bi]!
      if (a.traceId === b.traceId) continue
      bruteForcePairs++
      if (segmentsTouch(a, b, clearance)) reference.push(pairKey(ai, bi))
    }
  }
}
const bruteForceMs = performance.now() - bruteForceStart
const referenceSet = new Set(reference)
const referenceTracePairs = tracePairs(reference)
console.log(
  `Reference: ${bruteForcePairs.toLocaleString()} eligible segment pairs; ${reference.length} contacts across ${referenceTracePairs.size} trace pairs (${bruteForceMs.toFixed(2)} ms)`,
)

type Method = "flatbush" | "angled-flatbush"
type Sample = {
  buildMs: number
  searchMs: number
  geometryMs: number
  totalMs: number
  candidates: number
  contacts: number
  traceContacts: number
  falseNegatives: number
  falsePositivesAfterGeometry: number
  broadPhaseFalsePositives: number
  indexBytes: number
  projectionBoundsBytes: number
  resultSha256: string
  projections: { layer: string; angle: number; numItems: number }[]
}

function measure(method: Method): Sample {
  const buildStart = performance.now()
  const indexes = [...layerIds].map(([layer, ids]) => {
    const index =
      method === "flatbush"
        ? new Flatbush(ids.length)
        : new AngledFlatbush(ids.length)
    for (const id of ids) {
      if (index instanceof AngledFlatbush) index.add(rectangles[id]!)
      else index.add(...bounds[id]!)
    }
    index.finish()
    return { layer, ids, index }
  })
  const buildMs = performance.now() - buildStart

  // One timer around ALL searches, not a performance.now call per candidate.
  const candidates: number[] = []
  const searchStart = performance.now()
  for (const { ids, index } of indexes) {
    for (const ai of ids) {
      const found =
        index instanceof AngledFlatbush
          ? index.search(rectangles[ai]!)
          : index.search(...bounds[ai]!)
      for (const localId of found) {
        const bi = ids[localId]!
        // Each unordered pair once; exclude self/same-trace segments identically.
        if (bi <= ai || segments[ai]!.traceId === segments[bi]!.traceId)
          continue
        candidates.push(pairKey(ai, bi))
      }
    }
  }
  const searchMs = performance.now() - searchStart

  // Same candidate representation, predicate and result collection for both indexes.
  const contacts: number[] = []
  const geometryStart = performance.now()
  for (const key of candidates) {
    if (
      segmentsTouch(
        segments[Math.floor(key / n)]!,
        segments[key % n]!,
        clearance,
      )
    )
      contacts.push(key)
  }
  const geometryMs = performance.now() - geometryStart

  // Validation, set construction, result hashing and trace aggregation are NOT timed.
  const contactSet = new Set(contacts)
  const falseNegatives = reference.filter((key) => !contactSet.has(key)).length
  const falsePositivesAfterGeometry = contacts.filter(
    (key) => !referenceSet.has(key),
  ).length
  if (
    falseNegatives ||
    falsePositivesAfterGeometry ||
    contacts.length !== contactSet.size ||
    new Set(candidates).size !== candidates.length
  ) {
    throw new Error(
      `${method} failed accuracy: ${falseNegatives} missed, ${falsePositivesAfterGeometry} extra, or duplicate pairs`,
    )
  }
  return {
    buildMs,
    searchMs,
    geometryMs,
    totalMs: buildMs + searchMs + geometryMs,
    candidates: candidates.length,
    contacts: contacts.length,
    traceContacts: tracePairs(contacts).size,
    falseNegatives,
    falsePositivesAfterGeometry,
    broadPhaseFalsePositives: candidates.length - contacts.length,
    indexBytes: indexes.reduce(
      (sum, { index }) =>
        sum +
        (index instanceof AngledFlatbush
          ? index.projectionStats.reduce((n, p) => n + p.indexBytes, 0)
          : index.data.byteLength),
      0,
    ),
    projectionBoundsBytes: indexes.reduce(
      (sum, { index }) =>
        sum +
        (index instanceof AngledFlatbush
          ? index.projectionStats.reduce((n, p) => n + p.boundsBytes, 0)
          : 0),
      0,
    ),
    resultSha256: digest(contacts),
    projections: indexes.flatMap(({ layer, index }) =>
      index instanceof AngledFlatbush
        ? index.projectionStats.map(({ angle, numItems }) => ({
            layer,
            angle,
            numItems,
          }))
        : [],
    ),
  }
}

const methods: Method[] = ["flatbush", "angled-flatbush"]
for (let i = 0; i < warmup; i++)
  for (const method of i % 2 ? [...methods].reverse() : methods) measure(method)
const samples: Record<Method, Sample[]> = {
  flatbush: [],
  "angled-flatbush": [],
}
for (let i = 0; i < runs; i++) {
  for (const method of i % 2 ? [...methods].reverse() : methods)
    samples[method].push(measure(method))
}
const median = (numbers: number[]) => {
  const sorted = [...numbers].sort((a, b) => a - b)
  return (
    (sorted[Math.floor((sorted.length - 1) / 2)]! +
      sorted[Math.floor(sorted.length / 2)]!) /
    2
  )
}
const summarize = (measurements: Sample[]) => {
  const first = measurements[0]!
  return {
    medianBuildMs: median(measurements.map((s) => s.buildMs)),
    medianSearchMs: median(measurements.map((s) => s.searchMs)),
    medianGeometryMs: median(measurements.map((s) => s.geometryMs)),
    medianTotalMs: median(measurements.map((s) => s.totalMs)),
    minTotalMs: Math.min(...measurements.map((s) => s.totalMs)),
    maxTotalMs: Math.max(...measurements.map((s) => s.totalMs)),
    candidateSegmentPairs: first.candidates,
    broadPhaseFalsePositives: first.broadPhaseFalsePositives,
    exactSegmentContacts: first.contacts,
    exactTraceContacts: first.traceContacts,
    falseNegatives: first.falseNegatives,
    falsePositivesAfterGeometry: first.falsePositivesAfterGeometry,
    precisionBeforeGeometry: first.contacts / first.candidates,
    indexBytes: first.indexBytes,
    projectionBoundsBytes: first.projectionBoundsBytes,
    resultSha256: first.resultSha256,
    projections: first.projections,
  }
}
const summary = {
  flatbush: summarize(samples.flatbush),
  "angled-flatbush": summarize(samples["angled-flatbush"]),
}
const baseline = summary.flatbush,
  angled = summary["angled-flatbush"]
const comparison = {
  totalSpeedup: baseline.medianTotalMs / angled.medianTotalMs,
  geometrySpeedup: baseline.medianGeometryMs / angled.medianGeometryMs,
  candidateReductionPercent:
    100 * (1 - angled.candidateSegmentPairs / baseline.candidateSegmentPairs),
}
const output = {
  environment: {
    runtime: `Bun ${Bun.version}`,
    cpu: cpus()[0]?.model,
    platform: platform(),
    arch: arch(),
    measuredAt: new Date().toISOString(),
    flatbush: JSON.parse(
      readFileSync(
        new URL("../../node_modules/flatbush/package.json", import.meta.url),
        "utf8",
      ),
    ).version,
  },
  fixture: {
    sha256: fixtureSha256,
    traces: traces.length,
    segments: n,
    segmentsPerLayer: Object.fromEntries(
      [...layerIds].map(([layer, ids]) => [layer, ids.length]),
    ),
    skippedViaPairs,
    layerTransitionPairs,
  },
  configuration: {
    runs,
    warmup,
    clearanceMm: clearance,
    angles: [0, 45],
    nodeSize: 16,
  },
  preparationMs,
  bruteForce: {
    elapsedMs: bruteForceMs,
    candidateSegmentPairs: bruteForcePairs,
    segmentContacts: reference.length,
    traceContacts: referenceTracePairs.size,
    resultSha256: digest(reference),
  },
  summary,
  comparison,
  samples,
}
const outputPath = resolve(values.output!)
mkdirSync(dirname(outputPath), { recursive: true })
writeFileSync(outputPath, `${JSON.stringify(output, null, 2)}\n`)
console.table(
  methods.map((method) => ({
    method,
    "build ms": summary[method].medianBuildMs.toFixed(3),
    "search ms": summary[method].medianSearchMs.toFixed(3),
    "geometry ms": summary[method].medianGeometryMs.toFixed(3),
    "total ms": summary[method].medianTotalMs.toFixed(3),
    candidates: summary[method].candidateSegmentPairs,
    "broad-phase false positives": summary[method].broadPhaseFalsePositives,
  })),
)
console.log(
  `Candidate reduction: ${comparison.candidateReductionPercent.toFixed(1)}%; total speedup: ${comparison.totalSpeedup.toFixed(2)}x; geometry speedup: ${comparison.geometrySpeedup.toFixed(2)}x`,
)
console.log(
  `Both results equal brute force: ${reference.length} segment contacts, ${referenceTracePairs.size} trace pairs; zero missed or extra contacts.`,
)
console.log(`Raw samples and environment: ${outputPath}`)
