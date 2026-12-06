import { add, clamp, gcd, mul, sub } from "../packages/math/index.mjs";
import { formatBytes, formatDuration, formatPercent } from "../packages/format/index.mjs";
import { banner, summarize } from "../packages/cli/index.mjs";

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

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

function runBench(name, description, { warmup, iterations, opsPerBatch }, fn) {
  let sink = 0;
  for (let i = 0; i < warmup; i++) {
    sink ^= fn(i) & 0xff;
  }

  const samples = [];
  let sumMs = 0;
  for (let i = 0; i < iterations; i++) {
    const t0 = process.hrtime.bigint();
    sink ^= fn(i) & 0xff;
    const elapsedMs = Number(process.hrtime.bigint() - t0) / 1e6;
    samples.push(elapsedMs);
    sumMs += elapsedMs;
  }

  if (sink === Number.NEGATIVE_INFINITY) {
    throw new Error("unreachable");
  }

  samples.sort((a, b) => a - b);
  const meanMs = sumMs / samples.length;
  const opsPerSec = meanMs > 0 ? (opsPerBatch * 1000) / meanMs : 0;

  return {
    name,
    description,
    warmup,
    iterations,
    opsPerBatch,
    minMs: Number(samples[0].toFixed(4)),
    p50Ms: Number(percentile(samples, 50).toFixed(4)),
    p95Ms: Number(percentile(samples, 95).toFixed(4)),
    p99Ms: Number(percentile(samples, 99).toFixed(4)),
    meanMs: Number(meanMs.toFixed(4)),
    opsPerSec: Math.round(opsPerSec)
  };
}

function formatTable(report) {
  const lines = [
    `smithers-ci-example Benchmarks (${report.mode} mode | ${report.runtime} | ${report.platform}/${report.arch})`,
    "",
    `${"Benchmark".padEnd(28)} ${"p50 (ms)".padStart(10)} ${"p95 (ms)".padStart(10)} ${"p99 (ms)".padStart(10)} ${"ops/sec".padStart(14)}`,
    `${"-".repeat(28)} ${"-".repeat(10)} ${"-".repeat(10)} ${"-".repeat(10)} ${"-".repeat(14)}`
  ];
  for (const r of report.results) {
    lines.push(
      `${r.name.padEnd(28)} ${r.p50Ms.toFixed(3).padStart(10)} ${r.p95Ms.toFixed(3).padStart(10)} ${r.p99Ms.toFixed(3).padStart(10)} ${r.opsPerSec.toLocaleString("en-US").padStart(14)}`
    );
  }
  return lines.join("\n");
}

const argv = process.argv.slice(2);
const smoke = argv.includes("--smoke");
const asJson = argv.includes("--json");
const warmup = parseIntFlag(argv, "--warmup", smoke ? 3 : 10);
const iterations = parseIntFlag(argv, "--iterations", smoke ? 15 : 60);
const batchSize = parseIntFlag(argv, "--batch", smoke ? 2000 : 10000);

const results = [
  runBench(
    "math_ops_batch",
    "add, sub, mul, clamp, and Euclidean gcd",
    { warmup, iterations, opsPerBatch: batchSize * 5 },
    (seed) => {
      let acc = 0;
      const base = (seed + 1) * 17;
      for (let i = 1; i <= batchSize; i++) {
        const a = add(base, i);
        const b = sub(a, i >>> 1);
        const m = mul(i & 0xff, (b & 0xff) + 1);
        acc += clamp(m, 0, 10000) + gcd(a * 6, b * 9);
      }
      return acc;
    }
  ),
  runBench(
    "format_ops_batch",
    "formatDuration, formatBytes, and formatPercent across sub-unit and scaled regimes",
    { warmup, iterations, opsPerBatch: batchSize * 3 },
    (seed) => {
      let len = 0;
      const offset = seed * 13;
      for (let i = 0; i < batchSize; i++) {
        const ms = (i + offset) % 5000;
        const bytes = (i + offset) % 8192;
        const ratio = ((i + offset) % 1001) / 1000;
        len += formatDuration(ms).length + formatBytes(bytes).length + formatPercent(ratio).length;
      }
      return len;
    }
  ),
  runBench(
    "cli_ops_batch",
    "cli summarize (math.add + format.formatDuration) and banner",
    { warmup, iterations, opsPerBatch: batchSize * 2 },
    (seed) => {
      let len = 0;
      const offset = seed * 31;
      for (let i = 0; i < batchSize; i++) {
        const s = summarize(i + offset, (i * 3) % 1500);
        const b = banner(`target-${i & 0x3f}`);
        len += s.length + b.length;
      }
      return len;
    }
  )
];

const report = {
  suite: "smithers-ci-example",
  mode: smoke ? "smoke" : "standard",
  runtime: `node ${process.versions.node}`,
  platform: process.platform,
  arch: process.arch,
  generatedAt: new Date().toISOString(),
  results
};

if (asJson) {
  console.log(JSON.stringify(report, null, 2));
} else {
  console.log(formatTable(report));
}
