// Reproducible microbenchmarks for packages/math, packages/format and packages/cli
// with a zero-tolerance correctness gate.
//
//   node bench/run.mjs            standard run
//   node bench/run.mjs --smoke    fast CI run
//   node bench/run.mjs --json     machine-readable report
//   flags: --warmup N --iterations N --batch N --cold-runs N
//
// Method
//   1. Parity gate. Before any timing, every operation of every workload is
//      compared with an independent BigInt reference (fuzz/reference.mjs). One
//      mismatch aborts the run with exit status 1.
//   2. Cold probes. Each workload is timed once in a fresh Node.js process
//      (no JIT warmup), several times, interleaved with the warm rounds.
//   3. Warm samples. After warmup, the workloads are sampled in interleaved
//      rounds with a rotating order, so drift in machine load spreads evenly.
//   4. Determinism gate. Every warm sample and every cold probe must reproduce
//      the checksum recorded during the parity gate. One deviation aborts.
//   5. Statistics. min, median, p95, p99, IQR, mean and standard deviation.

import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { add, clamp, gcd, mul, sub } from "../packages/math/index.mjs";
import { formatBytes, formatDuration, formatPercent } from "../packages/format/index.mjs";
import { banner, summarize } from "../packages/cli/index.mjs";
import { refClamp, refFormatBytes, refFormatDuration, refFormatPercent, refGcd, refSummarize } from "../fuzz/reference.mjs";

function parseIntFlag(argv, name, fallback) {
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === name) {
      const parsed = Number.parseInt(argv[i + 1] ?? "", 10);
      if (Number.isFinite(parsed) && parsed > 0) return parsed;
    } else if (arg.startsWith(`${name}=`)) {
      const parsed = Number.parseInt(arg.slice(name.length + 1), 10);
      if (Number.isFinite(parsed) && parsed > 0) return parsed;
    }
  }
  return fallback;
}

function parseStringFlag(argv, name) {
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === name) return argv[i + 1];
    if (argv[i].startsWith(`${name}=`)) return argv[i].slice(name.length + 1);
  }
  return undefined;
}

// Linear-interpolation quantile (R type 7) of an ascending array.
function quantile(sorted, q) {
  if (sorted.length === 0) return 0;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

function summarizeSamples(samples) {
  const sorted = [...samples].sort((a, b) => a - b);
  const mean = sorted.reduce((s, x) => s + x, 0) / sorted.length;
  const variance = sorted.length > 1 ? sorted.reduce((s, x) => s + (x - mean) ** 2, 0) / (sorted.length - 1) : 0;
  const round = (x) => Number(x.toFixed(4));
  return {
    minMs: round(sorted[0]),
    medianMs: round(quantile(sorted, 0.5)),
    p95Ms: round(quantile(sorted, 0.95)),
    p99Ms: round(quantile(sorted, 0.99)),
    iqrMs: round(quantile(sorted, 0.75) - quantile(sorted, 0.25)),
    meanMs: round(mean),
    stddevMs: round(Math.sqrt(variance))
  };
}

// A fixed corpus keeps input generation and the reference outside the
// measurement. Cycle through every entry, varying the start across rounds.
function corpus(name, description, inputs, actual, reference) {
  return {
    name, description, opsPerIteration: 1,
    run(seed, batch) {
      let checksum = 0;
      for (let i = 0; i < batch; i++) {
        const value = actual(inputs[(i + seed) % inputs.length]);
        const code = typeof value === "string" ? value.length + value.charCodeAt(0) : value;
        checksum = (Math.imul(checksum, 31) + code) | 0;
      }
      return checksum;
    },
    parity(seed, batch, check) {
      for (let i = 0; i < batch; i++) {
        const input = inputs[(i + seed) % inputs.length];
        check(actual(input), reference(input), () => name + "(" + String(input) + ")");
      }
    }
  };
}

const gcdReference = ([a, b]) => Number(refGcd(BigInt(a), BigInt(b)));
const durationReference = (value) => refFormatDuration(BigInt(value));
const summaryReference = ([a, b]) => refSummarize(BigInt(a), BigInt(b));

// Each workload has a timed body `run(seed, batch)` returning a checksum, and
// `parity(seed, batch, check)` that replays the same inputs and hands every
// production result to `check(got, want, describe)` with its reference value.
const WORKLOADS = [
  {
    name: "math_ops_batch",
    description: "add, sub, mul, clamp, and Euclidean gcd",
    opsPerIteration: 5,
    run(seed, batch) {
      let acc = 0;
      const base = (seed + 1) * 17;
      for (let i = 1; i <= batch; i++) {
        const a = add(base, i);
        const b = sub(a, i >>> 1);
        const m = mul(i & 0xff, (b & 0xff) + 1);
        acc += clamp(m, 0, 10000) + gcd(a * 6, b * 9);
      }
      return acc;
    },
    parity(seed, batch, check) {
      const base = BigInt((seed + 1) * 17);
      for (let i = 1; i <= batch; i++) {
        const a = add(Number(base), i);
        const ra = base + BigInt(i);
        check(BigInt(a), ra, () => `add(${base}, ${i})`);
        const b = sub(a, i >>> 1);
        const rb = ra - BigInt(i >>> 1);
        check(BigInt(b), rb, () => `sub(${a}, ${i >>> 1})`);
        const m = mul(i & 0xff, (b & 0xff) + 1);
        const rm = BigInt(i & 0xff) * ((rb & 0xffn) + 1n);
        check(BigInt(m), rm, () => `mul(${i & 0xff}, ${(b & 0xff) + 1})`);
        check(BigInt(clamp(m, 0, 10000)), refClamp(rm, 0n, 10000n), () => `clamp(${m}, 0, 10000)`);
        check(BigInt(gcd(a * 6, b * 9)), refGcd(ra * 6n, rb * 9n), () => `gcd(${a * 6}, ${b * 9})`);
      }
    }
  },
  {
    name: "format_ops_batch",
    description: "formatDuration, formatBytes, and formatPercent across sub-unit and scaled regimes",
    opsPerIteration: 3,
    run(seed, batch) {
      let len = 0;
      const offset = seed * 13;
      for (let i = 0; i < batch; i++) {
        const ms = (i + offset) % 5000;
        const bytes = (i + offset) % 8192;
        const ratio = ((i + offset) % 1001) / 1000;
        len += formatDuration(ms).length + formatBytes(bytes).length + formatPercent(ratio).length;
      }
      return len;
    },
    parity(seed, batch, check) {
      const offset = seed * 13;
      for (let i = 0; i < batch; i++) {
        const ms = (i + offset) % 5000;
        const bytes = (i + offset) % 8192;
        const ratio = ((i + offset) % 1001) / 1000;
        check(formatDuration(ms), refFormatDuration(BigInt(ms)), () => `formatDuration(${ms})`);
        check(formatBytes(bytes), refFormatBytes(BigInt(bytes)), () => `formatBytes(${bytes})`);
        check(formatPercent(ratio), refFormatPercent(ratio), () => `formatPercent(${ratio})`);
      }
    }
  },
  {
    name: "cli_ops_batch",
    description: "cli summarize (math.add + format.formatDuration) and banner",
    opsPerIteration: 2,
    run(seed, batch) {
      let len = 0;
      const offset = seed * 31;
      for (let i = 0; i < batch; i++) {
        const s = summarize(i + offset, (i * 3) % 1500);
        const b = banner(`target-${i & 0x3f}`);
        len += s.length + b.length;
      }
      return len;
    },
    parity(seed, batch, check) {
      const offset = seed * 31;
      for (let i = 0; i < batch; i++) {
        check(summarize(i + offset, (i * 3) % 1500), refSummarize(BigInt(i + offset), BigInt((i * 3) % 1500)), () => `summarize(${i + offset}, ${(i * 3) % 1500})`);
        check(banner(`target-${i & 0x3f}`), "smithers-ci-example: " + "target-" + String(i & 0x3f), () => `banner(target-${i & 0x3f})`);
      }
    }
  },
  corpus("math_gcd_long", "Euclidean reduction of consecutive Fibonacci numbers",
    [[832040, 514229], [1836311903, 1134903170], [8944394323791464, 5527939700884757]],
    ([a, b]) => gcd(a, b), gcdReference),
  corpus("math_gcd_exact", "Divisible signed inputs including a zero dividend",
    [[0, -15], [-900000, 300], [2 ** 48, 2 ** 32], [8192, -1]],
    ([a, b]) => gcd(a, b), gcdReference),
  corpus("math_clamp", "Alternating saturation, interior and inverted intervals",
    [[-200, -50, 50], [200, -50, 50], [7, -50, 50], [4, 50, -50]],
    ([x, lo, hi]) => clamp(x, lo, hi),
    ([x, lo, hi]) => Number(refClamp(BigInt(x), BigInt(lo), BigInt(hi)))),
  corpus("math_residual", "Recover a small integer after near-cancellation",
    [[Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER - 2], [2 ** 45, 2 ** 45 + 3], [-4000000001, -4000000000]],
    ([x, y]) => sub(x, y), ([x, y]) => Number(BigInt(x) - BigInt(y))),
  corpus("duration_raw", "Raw signed millisecond conversion",
    [0, 999, -1000, -123456789], formatDuration, durationReference),
  corpus("duration_ties", "Half-tenth rounding on either side of the binary quotient",
    [1050, 1150, 1250, 1450, 2050, 9950], formatDuration, durationReference),
  corpus("byte_blocks", "Large exact byte quantities and fractional binary kilobytes",
    [1024, 1280, 1792, 2 ** 40, Number.MAX_SAFE_INTEGER],
    formatBytes, (n) => refFormatBytes(BigInt(n))),
  corpus("percent_signed", "Signed, fractional and over-100 percent readings",
    [-2, -0.000001, 0.0625, 0.9999, 1.75], formatPercent, refFormatPercent),
  corpus("cli_cancel", "Summaries around the unit switch after cancellation",
    [[1000000, -999001], [1000000, -999000], [1000000, -1000001]],
    ([a, b]) => summarize(a, b), summaryReference),
  corpus("cli_large", "Long-running jobs near the exact integer ceiling",
    [[2 ** 50, 2 ** 49], [Number.MAX_SAFE_INTEGER - 1000, 1000], [2 ** 40, 123]],
    ([a, b]) => summarize(a, b), summaryReference),
  corpus("cli_labels", "Banners with long and multilingual labels",
    ["release/東京", "🚀".repeat(64), "build-".repeat(256)],
    banner, (s) => "smithers-ci-example: " + s),
  {
    name: "workspace_report",
    description: "Compose a job banner, elapsed summary and size into one report",
    opsPerIteration: 3,
    run(seed, batch) {
      let total = 0;
      for (let i = 0; i < batch; i++) {
        const label = banner("job-" + (i + seed));
        const elapsed = summarize(300, i);
        const size = formatBytes(i * 1024 + seed);
        total += [label, elapsed, size].join(" | ").length;
      }
      return total;
    },
    parity(seed, batch, check) {
      for (let i = 0; i < batch; i++) {
        check(banner("job-" + (i + seed)), "smithers-ci-example: job-" + (i + seed), () => "job banner " + i);
        check(summarize(300, i), refSummarize(300n, BigInt(i)), () => "job elapsed " + i);
        check(formatBytes(i * 1024 + seed), refFormatBytes(BigInt(i) * 1024n + BigInt(seed)), () => "job size " + i);
      }
    }
  }
];

const argv = process.argv.slice(2);
const smoke = argv.includes("--smoke");
const asJson = argv.includes("--json");
const injectFault = argv.includes("--inject-parity-fault");
const warmup = parseIntFlag(argv, "--warmup", smoke ? 3 : 10);
const iterations = parseIntFlag(argv, "--iterations", smoke ? 15 : 60);
const batchSize = parseIntFlag(argv, "--batch", smoke ? 2000 : 10000);
const coldRuns = parseIntFlag(argv, "--cold-runs", smoke ? 2 : 5);
const SEEDS = 4;

// Child mode: time the first, un-warmed call of one workload and report it.
const coldProbe = parseStringFlag(argv, "--cold-probe");
if (coldProbe !== undefined) {
  const workload = WORKLOADS.find((w) => w.name === coldProbe);
  if (!workload) {
    console.error(`bench: unknown workload ${coldProbe}`);
    process.exit(2);
  }
  const t0 = process.hrtime.bigint();
  const checksum = workload.run(0, batchSize);
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  process.stdout.write(JSON.stringify({ ms, checksum }));
  process.exit(0);
}

// 1. Parity gate.
const parity = { vectors: 0, mismatches: 0, firstMismatch: null };
const expected = new Map();
for (const workload of WORKLOADS) {
  const checksums = [];
  for (let seed = 0; seed < SEEDS; seed++) {
    workload.parity(seed, batchSize, (got, want, describe) => {
      const observed = injectFault && parity.vectors === 3 ? `${got}!` : got;
      parity.vectors += 1;
      if (observed !== want) {
        parity.mismatches += 1;
        parity.firstMismatch ??= `${describe()}: production ${observed}, reference ${want}`;
      }
    });
    checksums.push(workload.run(seed, batchSize));
  }
  expected.set(workload.name, checksums);
}
if (parity.mismatches !== 0) {
  console.error(`bench: PARITY GATE FAILED: ${parity.mismatches} of ${parity.vectors} vectors differ from the reference`);
  console.error(`bench: first mismatch: ${parity.firstMismatch}`);
  process.exit(1);
}

// 2-4. Warmup, then interleaved warm rounds with cold probes spread across them.
const determinism = { samples: 0, mismatches: 0 };
function checkChecksum(workload, seed, checksum, kind) {
  determinism.samples += 1;
  if (checksum !== expected.get(workload.name)[seed]) {
    determinism.mismatches += 1;
    console.error(`bench: DETERMINISM GATE FAILED: ${workload.name} ${kind} sample returned ${checksum}, expected ${expected.get(workload.name)[seed]}`);
    process.exit(1);
  }
}

const self = fileURLToPath(import.meta.url);
function coldSample(workload) {
  const child = spawnSync(process.execPath, [self, "--cold-probe", workload.name, "--batch", String(batchSize)], { encoding: "utf8" });
  if (child.status !== 0) {
    console.error(`bench: cold probe for ${workload.name} exited with ${child.status}: ${child.stderr}`);
    process.exit(1);
  }
  const { ms, checksum } = JSON.parse(child.stdout);
  checkChecksum(workload, 0, checksum, "cold");
  return ms;
}

for (const workload of WORKLOADS) {
  for (let i = 0; i < warmup; i++) checkChecksum(workload, i % SEEDS, workload.run(i % SEEDS, batchSize), "warmup");
}

const warm = new Map(WORKLOADS.map((w) => [w.name, []]));
const cold = new Map(WORKLOADS.map((w) => [w.name, []]));
let coldDone = 0;
for (let round = 0; round < iterations; round++) {
  if (coldDone < coldRuns && round >= Math.floor((coldDone * iterations) / coldRuns)) {
    for (const workload of WORKLOADS) cold.get(workload.name).push(coldSample(workload));
    coldDone += 1;
  }
  for (let k = 0; k < WORKLOADS.length; k++) {
    const workload = WORKLOADS[(round + k) % WORKLOADS.length];
    const seed = round % SEEDS;
    const t0 = process.hrtime.bigint();
    const checksum = workload.run(seed, batchSize);
    const elapsedMs = Number(process.hrtime.bigint() - t0) / 1e6;
    checkChecksum(workload, seed, checksum, "warm");
    warm.get(workload.name).push(elapsedMs);
  }
}

// 5. Statistics.
const results = WORKLOADS.map((workload) => {
  const stats = summarizeSamples(warm.get(workload.name));
  const coldStats = summarizeSamples(cold.get(workload.name));
  const opsPerBatch = batchSize * workload.opsPerIteration;
  return {
    name: workload.name,
    description: workload.description,
    warmup,
    iterations,
    opsPerBatch,
    ...stats,
    p50Ms: stats.medianMs,
    coldRuns: cold.get(workload.name).length,
    coldMedianMs: coldStats.medianMs,
    coldMinMs: coldStats.minMs,
    opsPerSec: stats.medianMs > 0 ? Math.round((opsPerBatch * 1000) / stats.medianMs) : 0
  };
});

const report = {
  suite: "smithers-ci-example",
  mode: smoke ? "smoke" : "standard",
  runtime: `node ${process.versions.node}`,
  platform: process.platform,
  arch: process.arch,
  generatedAt: new Date().toISOString(),
  parity: { vectors: parity.vectors, mismatches: parity.mismatches, tolerance: 0 },
  determinism,
  results
};

if (asJson) {
  console.log(JSON.stringify(report, null, 2));
} else {
  const col = (text, width) => String(text).padStart(width);
  const lines = [
    `smithers-ci-example Benchmarks (${report.mode} mode | ${report.runtime} | ${report.platform}/${report.arch})`,
    `parity gate: ${parity.vectors} vectors against the BigInt reference, ${parity.mismatches} mismatches (tolerance 0)`,
    `determinism gate: ${determinism.samples} samples reproduced their checksum, ${determinism.mismatches} mismatches`,
    `${warmup} warmup + ${iterations} interleaved warm samples and ${coldRuns} cold-process probes per workload, batch ${batchSize}`,
    "",
    `${"Benchmark".padEnd(18)}${col("median ms", 11)}${col("p95 ms", 10)}${col("p99 ms", 10)}${col("IQR ms", 10)}${col("stddev ms", 11)}${col("cold ms", 10)}${col("ops/sec", 14)}`,
    `${"-".repeat(18)}${col("-".repeat(9), 11)}${col("-".repeat(8), 10)}${col("-".repeat(8), 10)}${col("-".repeat(8), 10)}${col("-".repeat(9), 11)}${col("-".repeat(8), 10)}${col("-".repeat(12), 14)}`
  ];
  for (const r of results) {
    lines.push(
      `${r.name.padEnd(18)}${col(r.medianMs.toFixed(3), 11)}${col(r.p95Ms.toFixed(3), 10)}${col(r.p99Ms.toFixed(3), 10)}${col(r.iqrMs.toFixed(3), 10)}${col(r.stddevMs.toFixed(3), 11)}${col(r.coldMedianMs.toFixed(3), 10)}${col(r.opsPerSec.toLocaleString("en-US"), 14)}`
    );
  }
  console.log(lines.join("\n"));
}
