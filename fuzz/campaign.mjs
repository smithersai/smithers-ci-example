// Seeded differential, metamorphic, havoc and adversarial fuzz campaign for
// packages/math, packages/format and packages/cli.
//
//   node fuzz/campaign.mjs                      20,000 vectors per target
//   node fuzz/campaign.mjs --smoke              2,000 vectors per target
//   node fuzz/campaign.mjs --iterations 500000  long campaign
//   node fuzz/campaign.mjs --seed 12345 --target havoc_doubles --json
//
// Every failure prints the target, vector index, seed and inputs needed to
// reproduce it, and the process exits 1.

import { add, clamp, gcd, mul, sub } from "../packages/math/index.mjs";
import { formatBytes, formatDuration, formatPercent } from "../packages/format/index.mjs";
import { banner, summarize } from "../packages/cli/index.mjs";
import {
  MAX_SAFE,
  extendedGcd,
  makeRng,
  modelTenths,
  refClamp,
  refFormatBytes,
  refFormatDuration,
  refFormatPercent,
  refGcd,
  refSummarize,
  toFixed1Exact
} from "./reference.mjs";

class FuzzFailure extends Error {}

function fail(message, inputs) {
  const shown = JSON.stringify(inputs, (_k, v) => (typeof v === "bigint" ? `${v}n` : Object.is(v, -0) ? "-0" : typeof v === "number" && !Number.isFinite(v) ? String(v) : v));
  throw new FuzzFailure(`${message} | inputs ${shown}`);
}

const HALF = 1n << 52n; // 2^52: sums and differences of operands this small are safe integers
const SQRT_SAFE = 94906265n; // floor(sqrt(2^53 - 1)): products of operands this small are safe integers
const same = (x, y) => Object.is(x, y);

const targets = {
  // Production double arithmetic against BigInt on the exactness windows proved in Lean.
  math_bigint_differential(rng) {
    const a = rng.signed(HALF - 1n);
    const b = rng.signed(HALF - 1n);
    if (BigInt(add(Number(a), Number(b))) !== a + b) fail("add differs from BigInt", { a, b });
    if (BigInt(sub(Number(a), Number(b))) !== a - b) fail("sub differs from BigInt", { a, b });
    const p = rng.signed(SQRT_SAFE);
    const q = rng.signed(SQRT_SAFE);
    if (BigInt(mul(Number(p), Number(q))) !== p * q) fail("mul differs from BigInt", { p, q });
    const v = rng.signed(MAX_SAFE);
    const lo = rng.signed(MAX_SAFE);
    const hi = rng.signed(MAX_SAFE);
    if (BigInt(clamp(Number(v), Number(lo), Number(hi))) !== refClamp(v, lo, hi)) fail("clamp differs from BigInt", { v, lo, hi });
    // Half the gcd vectors share a planted common factor so non-trivial results are common.
    let x = rng.signed(MAX_SAFE);
    let y = rng.signed(MAX_SAFE);
    if (rng.int(0, 1) === 1) {
      const g = rng.magnitude(26);
      x = g * rng.signed((1n << 26n) - 1n);
      y = g * rng.signed((1n << 26n) - 1n);
    }
    if (BigInt(gcd(Number(x), Number(y))) !== refGcd(x, y)) fail("gcd differs from binary GCD", { x, y });
  },

  // formatDuration / formatBytes against the BigInt port of the Lean model, the
  // exact toFixed oracle, and the drift bounds proved in Lean.
  format_model_differential(rng) {
    let ms;
    switch (rng.int(0, 5)) {
      case 0: ms = BigInt(rng.int(0, 2000)); break;
      case 1: ms = rng.magnitude(43) * 100n + 50n; break; // decimal ties: binary rounding decides
      case 2: ms = MAX_SAFE - rng.magnitude(12); break;
      case 3: ms = -rng.magnitude(53); break;
      case 4: ms = 1000n + rng.magnitude(20); break;
      default: ms = rng.magnitude(53);
    }
    if (ms > MAX_SAFE) ms = MAX_SAFE;
    if (ms < -MAX_SAFE) ms = -MAX_SAFE;
    const d = formatDuration(Number(ms));
    if (d !== refFormatDuration(ms)) fail(`formatDuration differs from model: ${d}`, { ms });
    if (ms >= 1000n) {
      if (d !== `${toFixed1Exact(Number(ms) / 1000)}s`) fail(`formatDuration differs from exact toFixed: ${d}`, { ms });
      const tenths = modelTenths(ms, 1000n);
      const drift = 100n * tenths - ms;
      if (drift > 50n || drift < -50n || tenths < 10n) fail("duration drift bound violated", { ms, tenths });
    }
    let n;
    switch (rng.int(0, 4)) {
      case 0: n = BigInt(rng.int(0, 4096)); break;
      case 1: n = rng.magnitude(43) * 1024n + 512n; break; // exact ties at the half-tenth
      case 2: n = MAX_SAFE - rng.magnitude(12); break;
      case 3: n = -rng.magnitude(53); break;
      default: n = rng.magnitude(53);
    }
    if (n > MAX_SAFE) n = MAX_SAFE;
    if (n < -MAX_SAFE) n = -MAX_SAFE;
    const by = formatBytes(Number(n));
    if (by !== refFormatBytes(n)) fail(`formatBytes differs from closed form: ${by}`, { n });
    if (n >= 1024n) {
      if (by !== `${toFixed1Exact(Number(n) / 1024)} KB`) fail(`formatBytes differs from exact toFixed: ${by}`, { n });
      if (modelTenths(n, 1024n) !== (10n * n + 512n) / 1024n) fail("bytes model differs from closed form", { n });
    }
  },

  // formatPercent against exact decoding of the double `ratio * 100`.
  percent_exact_differential(rng) {
    let ratio;
    switch (rng.int(0, 4)) {
      case 0: ratio = rng.int(0, 1000) / 1000; break;
      case 1: ratio = rng.int(0, 100000) / 100000; break;
      case 2: ratio = (rng.u32() / 0x100000000) * 20 - 10; break;
      case 3: ratio = Number(rng.signed(1n << 60n)) / 1024; break;
      default: ratio = rng.doubleBits();
    }
    const got = formatPercent(ratio);
    const want = refFormatPercent(ratio);
    if (got !== want) fail(`formatPercent ${got} differs from exact ${want}`, { ratio });
    if (ratio >= 0 && ratio <= 1 && !/^\d+\.\d%$/.test(got)) fail(`formatPercent grammar: ${got}`, { ratio });
  },

  // Random 64-bit patterns: the Float64 laws proved by the SMT suite, plus
  // termination, type and no-throw checks on every export.
  havoc_doubles(rng) {
    const a = rng.doubleBits();
    const b = rng.doubleBits();
    const c = rng.int(0, 3) === 0 ? rng.pick([0, -0, NaN, Infinity, -Infinity, a, b]) : rng.doubleBits();
    const anyNaN = Number.isNaN(a) || Number.isNaN(b) || Number.isNaN(c);
    const r = clamp(c, a, b);
    if (Number.isNaN(r) !== anyNaN) fail("clamp NaN propagation", { c, a, b });
    if (!anyNaN) {
      if (!(same(r, a) || same(r, b) || same(r, c))) fail("clamp fabricated a value", { c, a, b });
      if (!same(clamp(r, a, b), r)) fail("clamp is not idempotent", { c, a, b });
      if (a <= b && !(a <= r && r <= b)) fail("clamp left its bounds", { c, a, b });
      if (a <= c && c <= b && r !== c) fail("clamp changed an interior value", { c, a, b });
      if (a > b && !same(r, a)) fail("clamp with inverted bounds must return lo", { c, a, b });
    }
    if (!same(add(a, b), add(b, a))) fail("add is not commutative", { a, b });
    if (!same(mul(a, b), mul(b, a))) fail("mul is not commutative", { a, b });
    if (!same(sub(a, b), add(a, -b))) fail("sub is not add of the negation", { a, b });
    if (!Number.isNaN(a) && !same(mul(a, 1), a)) fail("mul by one changed the value", { a });
    const g = gcd(a, b); // must return: non-finite operands used to loop forever
    if (Number.isFinite(a) && Number.isFinite(b)) {
      if (!(g >= 0) || !Number.isFinite(g)) fail("gcd of finite doubles must be finite and non-negative", { a, b });
      if (!same(g, gcd(b, a)) || !same(g, gcd(-a, b))) fail("gcd symmetry on doubles", { a, b });
    } else if (!Number.isNaN(g)) {
      fail("gcd of a non-finite operand must be NaN", { a, b });
    }
    for (const out of [formatDuration(a), formatBytes(a), formatPercent(a), summarize(a, b)]) {
      if (typeof out !== "string" || out.length === 0) fail("formatter did not return a non-empty string", { a, b });
    }
    if (!summarize(a, b).startsWith("total=")) fail("summarize prefix", { a, b });
  },

  // Non-number operands: every export either returns or throws a TypeError
  // (BigInt mixing, Symbol coercion). Nothing hangs and nothing else is thrown.
  adversarial_types(rng) {
    const pool = [null, undefined, "", "12", " 7 ", "abc", "1e3", true, false, {}, [], [5], [1, 2], 0, -0, 1, 1000, NaN, Infinity, 7n, -3n, Symbol.for("s"), { valueOf: () => 42 }, new Date(0)];
    const x = rng.pick(pool);
    const y = rng.pick(pool);
    const z = rng.pick(pool);
    const calls = [
      () => add(x, y), () => sub(x, y), () => mul(x, y), () => clamp(x, y, z), () => gcd(x, y),
      () => formatDuration(x), () => formatBytes(x), () => formatPercent(x), () => summarize(x, y), () => banner(x)
    ];
    for (let i = 0; i < calls.length; i++) {
      try {
        calls[i]();
      } catch (error) {
        if (!(error instanceof TypeError)) fail(`call ${i} threw ${error?.constructor?.name}: ${error?.message}`, { x: String(x), y: String(y), z: String(z) });
      }
    }
    // banner keeps arbitrary text intact, including control characters and lone surrogates.
    let label = "";
    const len = rng.int(0, 48);
    for (let k = 0; k < len; k++) label += String.fromCharCode(rng.int(0, 5) === 0 ? rng.int(0xd800, 0xdfff) : rng.int(0, 0x2fff));
    const rendered = banner(label);
    if (!rendered.startsWith("smithers-ci-example: ") || rendered.slice(21) !== label) fail("banner did not preserve its label", { label });
  },

  // cli composition against the BigInt reference.
  cli_composition(rng) {
    const a = rng.signed(HALF - 1n);
    const b = rng.signed(HALF - 1n);
    const out = summarize(Number(a), Number(b));
    if (out !== refSummarize(a, b)) fail(`summarize differs from reference: ${out}`, { a, b });
    if (out !== summarize(Number(b), Number(a))) fail("summarize is not symmetric", { a, b });
    if (out !== `total=${formatDuration(add(Number(a), Number(b)))}`) fail("summarize is not the composition", { a, b });
  },

  // Metamorphic gcd relations and a Bezout certificate checked in BigInt.
  gcd_metamorphic(rng) {
    const a = rng.signed((1n << 40n) - 1n);
    const b = rng.signed((1n << 40n) - 1n);
    const k = BigInt(rng.int(1, 4096));
    const g = gcd(Number(a), Number(b));
    const gb = BigInt(g);
    if (g !== gcd(Number(b), Number(a))) fail("gcd symmetry", { a, b });
    if (g !== gcd(Number(a + k * b), Number(b))) fail("gcd(a + k*b, b) != gcd(a, b)", { a, b, k });
    if (BigInt(gcd(Number(k * a), Number(k * b))) !== k * gb) fail("gcd homogeneity", { a, b, k });
    const [eg, s, t] = extendedGcd(a, b);
    if (eg !== gb || s * a + t * b !== gb) fail("gcd has no Bezout certificate", { a, b });
    if (gb !== 0n) {
      if (a % gb !== 0n || b % gb !== 0n) fail("gcd does not divide its operands", { a, b });
      if (gcd(Number(a / gb), Number(b / gb)) !== 1) fail("gcd is not the greatest divisor", { a, b });
    } else if (a !== 0n || b !== 0n) {
      fail("gcd is zero for a non-zero pair", { a, b });
    }
  }
};

function parseFlag(argv, name) {
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === name) return argv[i + 1];
    if (argv[i].startsWith(`${name}=`)) return argv[i].slice(name.length + 1);
  }
  return undefined;
}

const argv = process.argv.slice(2);
const smoke = argv.includes("--smoke");
const asJson = argv.includes("--json");
const iterations = Number.parseInt(parseFlag(argv, "--iterations") ?? (smoke ? "2000" : "20000"), 10);
const seed = Number.parseInt(parseFlag(argv, "--seed") ?? process.env.FUZZ_SEED ?? "1511506142", 10) >>> 0;
const only = parseFlag(argv, "--target");

if (!Number.isInteger(iterations) || iterations <= 0) {
  console.error("fuzz: --iterations must be a positive integer");
  process.exit(2);
}
if (only !== undefined && !(only in targets)) {
  console.error(`fuzz: unknown target ${only}; known: ${Object.keys(targets).join(", ")}`);
  process.exit(2);
}

const report = { suite: "smithers-ci-example fuzz campaign", seed, iterationsPerTarget: iterations, runtime: `node ${process.versions.node}`, targets: [], totalVectors: 0, failures: 0 };
let index = 0;
for (const [name, body] of Object.entries(targets)) {
  index += 1;
  if (only !== undefined && only !== name) continue;
  const rng = makeRng((seed ^ Math.imul(index, 0x9e3779b1)) >>> 0);
  const started = process.hrtime.bigint();
  let vectors = 0;
  let failure = null;
  try {
    for (; vectors < iterations; vectors++) body(rng);
  } catch (error) {
    if (!(error instanceof FuzzFailure)) throw error;
    failure = `${name} vector ${vectors} seed ${seed}: ${error.message}`;
    report.failures += 1;
  }
  const ms = Number(process.hrtime.bigint() - started) / 1e6;
  report.targets.push({ name, vectors, ms: Number(ms.toFixed(1)), failure });
  report.totalVectors += vectors;
}

if (asJson) {
  console.log(JSON.stringify(report, null, 2));
} else {
  console.log(`fuzz campaign: seed ${seed}, ${iterations} vectors per target, ${report.runtime}`);
  for (const t of report.targets) {
    console.log(`${t.failure ? "FAIL" : "ok  "} ${t.name.padEnd(28)} ${String(t.vectors).padStart(9)} vectors ${t.ms.toFixed(1).padStart(10)} ms`);
    if (t.failure) console.log(`     ${t.failure}`);
  }
  console.log(`fuzz campaign: ${report.totalVectors} vectors, ${report.targets.length} targets, ${report.failures} failures`);
}
process.exit(report.failures === 0 ? 0 : 1);
