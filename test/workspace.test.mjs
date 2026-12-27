// Run with node --test test/workspace.test.mjs. This suite deliberately lives
// outside the four baseline replay targets: it consumes the whole workspace.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { decodeDouble, makeRng, modelTenths, toFixed1Exact } from "../fuzz/reference.mjs";

const root = new URL("../", import.meta.url);
function node(...args) {
  const result = spawnSync(process.execPath, args, { cwd: root, encoding: "utf8", timeout: 30000 });
  assert.ifError(result.error);
  assert.equal(result.signal, null);
  return result;
}

function json(...args) {
  const result = node(...args);
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}

// Exercise a consumer with only the public module and stock Node.js.
function consume(module, expression) {
  const script = 'import * as api from "./packages/' + module + '/index.mjs";' +
    'process.stdout.write(JSON.stringify(' + expression + '));';
  return json("--input-type=module", "--eval", script);
}

test("math consumer reduces frame dimensions to an aspect ratio", () => {
  assert.deepEqual(consume("math", `(() => {
    const divisor = api.gcd(3840, 2160);
    return [3840 / divisor, 2160 / divisor];
  })()`), [16, 9]);
});

test("math consumer saturates a running balance after debits and credits", () => {
  assert.deepEqual(consume("math", `(() => {
    let balance = 20;
    return [30, -70, 110, -7].map((delta) => balance = api.clamp(api.add(balance, delta), 0, 100));
  })()`), [50, 0, 100, 93]);
});

test("math consumer applies a per-item discount before multiplying quantities", () => {
  assert.equal(consume("math", "api.mul(api.sub(1999, 250), 3)"), 5247);
});

test("format consumer produces a compact transfer report", () => {
  assert.equal(consume("format", `[
    api.formatBytes(1536), api.formatDuration(1250), api.formatPercent(1536 / 2048)
  ].join(" | ")`), "1.5 KB | 1.3s | 75.0%");
});

test("format consumer retains distinct unit thresholds at the same magnitude", () => {
  assert.deepEqual(consume("format", "[api.formatBytes(1000), api.formatDuration(1000)]"), ["1000 B", "1.0s"]);
});

test("format consumer preserves a signed trend after serializing a report", () => {
  assert.deepEqual(consume("format", "[-0.0001, 0.0625, 1.5].map(api.formatPercent)"), ["-0.0%", "6.3%", "150.0%"]);
});

test("CLI consumer composes a named job with its elapsed summary", () => {
  assert.equal(consume("cli", "api.banner('build ' + api.summarize(775, 475))"), "smithers-ci-example: build total=1.3s");
});

test("CLI consumer reads job times supplied on the command line", () => {
  const entry = 'import { summarize } from "./packages/cli/index.mjs";' +
    'process.stdout.write(summarize(...process.argv.slice(1).map(Number)));';
  const result = node("--input-type=module", "--eval", entry, "--", "-250", "1249");
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, "total=999ms");
});

test("CLI consumer emits multiline UTF-8 labels unchanged on stdout", () => {
  const entry = 'import { banner } from "./packages/cli/index.mjs";process.stdout.write(banner(process.argv[1]));';
  const result = node("--input-type=module", "--eval", entry, "--", "東京\n🚀");
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, "smithers-ci-example: 東京\n🚀");
});

test("reference: decodeDouble distinguishes the two zero encodings", () => {
  assert.deepEqual(decodeDouble(0), { negative: false, mant: 0n, exp: -1074 });
  assert.deepEqual(decodeDouble(-0), { negative: true, mant: 0n, exp: -1074 });
});

test("reference: decoding includes the hidden bit only for normal numbers", () => {
  assert.equal(decodeDouble(Number.MIN_VALUE).mant, 1n);
  assert.deepEqual(decodeDouble(2 ** -1022), { negative: false, mant: 1n << 52n, exp: -1074 });
});

test("reference: exact formatter carries across the decimal separator", () => {
  assert.equal(toFixed1Exact(9.96875), "10.0");
  assert.equal(toFixed1Exact(-0.015625), "-0.0");
});

test("reference: quotient model distinguishes nearby decimal half ties", () => {
  assert.equal(modelTenths(1050n, 1000n), 11n);
  assert.equal(modelTenths(1150n, 1000n), 11n);
  assert.equal(modelTenths(1250n, 1000n), 13n);
});

test("reference: zero-bit draws consume no random words", () => {
  const a = makeRng(0);
  const b = makeRng(0);
  assert.equal(a.bits(0), 0n);
  assert.equal(a.u32(), b.u32());
});

const seed = Number(process.env.FUZZ_SEED ?? 1511506142) >>> 0;

test("reference property: multiblock draws concatenate the expected high bits", () => {
  const actual = makeRng(seed);
  const source = makeRng(seed);
  for (let width = 1; width <= 129; width++) {
    const words = Math.ceil(width / 32);
    let n = 0n;
    for (let i = 0; i < words; i++) n = (n << 32n) | BigInt(source.u32());
    assert.equal(actual.bits(width), n >> BigInt(words * 32 - width));
  }
});

test("reference property: decoded finite values reconstruct the original double", () => {
  const rng = makeRng(seed);
  for (let i = 0; i < 2000; i++) {
    const value = rng.doubleBits();
    if (!Number.isFinite(value)) continue;
    const { negative, mant, exp } = decodeDouble(value);
    const magnitude = Number(mant) * 2 ** exp;
    assert.equal(negative ? -magnitude : magnitude, value);
  }
});

test("reference property: exact tenths match the runtime throughout the fixed-point domain", () => {
  const rng = makeRng(seed);
  for (let i = 0; i < 2000; i++) {
    const value = rng.doubleBits();
    if (Math.abs(value) < 1e21) assert.equal(toFixed1Exact(value), value.toFixed(1));
  }
});

test("reference property: signed generators respect asymmetric bit-width boundaries", () => {
  const rng = makeRng(seed);
  for (let i = 0; i < 1000; i++) {
    const cap = rng.bits(i % 65);
    const value = rng.signed(cap);
    assert.ok(-cap <= value && value <= cap);
  }
});

test("campaign rejects invalid vector counts before any target executes", () => {
  const result = node("fuzz/campaign.mjs", "--iterations=0", "--json");
  assert.equal(result.status, 2);
  assert.match(result.stderr, /positive integer/);
  assert.equal(result.stdout, "");
});

test("campaign lists valid choices on unknown target selection", () => {
  const result = node("fuzz/campaign.mjs", "--target", "absent");
  assert.equal(result.status, 2);
  assert.match(result.stderr, /unknown target absent.*gcd_metamorphic/);
});

test("campaign target selection preserves an unsigned seed and exact vector budget", () => {
  const report = json("fuzz/campaign.mjs", "--seed=-1", "--iterations", "9", "--target=cli_composition", "--json");
  assert.equal(report.seed, 4294967295);
  assert.equal(report.totalVectors, 9);
  assert.deepEqual(report.targets.map(({ name, vectors, failure }) => [name, vectors, failure]), [["cli_composition", 9, null]]);
});

test("campaign full report accounts for every completed target once", () => {
  const report = json("fuzz/campaign.mjs", "--iterations=7", "--json");
  assert.equal(report.failures, 0);
  assert.equal(new Set(report.targets.map((t) => t.name)).size, report.targets.length);
  assert.equal(report.totalVectors, 7 * report.targets.length);
  assert.ok(report.targets.some((t) => t.name === "math_bigint_differential"));
  assert.ok(report.targets.some((t) => t.name === "format_model_differential"));
});

test("benchmark refuses to time an unknown cold probe", () => {
  const result = node("bench/run.mjs", "--cold-probe=absent");
  assert.equal(result.status, 2);
  assert.match(result.stderr, /unknown workload absent/);
  assert.equal(result.stdout, "");
});

test("benchmark injected fault aborts before reporting timing data", () => {
  const result = node("bench/run.mjs", "--batch=4", "--inject-parity-fault", "--json");
  assert.equal(result.status, 1);
  assert.match(result.stderr, /PARITY GATE FAILED: 1 of/);
  assert.match(result.stderr, /first mismatch: clamp/);
  assert.equal(result.stdout, "");
});

test("benchmark cold probe computes the first known math batch checksum", () => {
  // seed 0, i=1 gives a=b=18, product 19 and gcd(108,162)=54.
  const result = json("bench/run.mjs", "--batch=1", "--cold-probe", "math_ops_batch");
  assert.equal(result.checksum, 73);
  assert.ok(result.ms >= 0);
});

test("benchmark report reconciles operation, sample and parity counts", () => {
  const report = json("bench/run.mjs", "--json", "--smoke", "--batch=8", "--warmup=1", "--iterations=3", "--cold-runs=1");
  assert.equal(report.mode, "smoke");
  assert.equal(report.parity.mismatches, 0);
  assert.equal(report.parity.tolerance, 0);
  assert.equal(report.parity.vectors, 4 * report.results.reduce((n, r) => n + r.opsPerBatch, 0));
  assert.deepEqual(report.determinism, { samples: 5 * report.results.length, mismatches: 0 });
  for (const result of report.results) {
    assert.equal(result.coldRuns, 1);
    assert.equal(result.p50Ms, result.medianMs);
    assert.ok(0 <= result.minMs && result.minMs <= result.medianMs);
    assert.ok(result.medianMs <= result.p95Ms && result.p95Ms <= result.p99Ms);
    assert.ok(result.iqrMs >= 0 && result.stddevMs >= 0);
  }
});
