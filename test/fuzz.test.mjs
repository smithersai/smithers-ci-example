import test from "node:test";
import assert from "node:assert/strict";
import { add, clamp, gcd, mul, sub } from "../packages/math/index.mjs";
import { formatBytes, formatDuration, formatPercent } from "../packages/format/index.mjs";
import { banner, summarize } from "../packages/cli/index.mjs";

/**
 * Deterministic xorshift32 PRNG for reproducible property/fuzz testing.
 * Override seed with `FUZZ_SEED=<uint32>` to explore alternate trajectories.
 */
function makeRng(seed) {
  let state = (seed >>> 0) || 0x9e3779b9;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 0x100000000;
  };
}

function randInt(rng, lo, hi) {
  return lo + Math.floor(rng() * (hi - lo + 1));
}

function parseDurationMs(formatted) {
  if (formatted.endsWith("ms")) {
    return Number(formatted.slice(0, -2));
  }
  if (formatted.endsWith("s")) {
    return Number(formatted.slice(0, -1)) * 1000;
  }
  assert.fail(`Unexpected duration format: ${formatted}`);
}

function parseBytes(formatted) {
  if (formatted.endsWith(" KB")) {
    return Number(formatted.slice(0, -3)) * 1024;
  }
  if (formatted.endsWith(" B")) {
    return Number(formatted.slice(0, -2));
  }
  assert.fail(`Unexpected bytes format: ${formatted}`);
}

function parsePercent(formatted) {
  assert.ok(formatted.endsWith("%"), `Expected trailing %: ${formatted}`);
  return Number(formatted.slice(0, -1)) / 100;
}

const SEED = Number.parseInt(process.env.FUZZ_SEED ?? "1511506142", 10) >>> 0;

test("fuzz: math ring, lattice, and Euclidean GCD formal invariants (1,200 seeded cases)", () => {
  const rng = makeRng(SEED ^ 0x11111111);

  for (let i = 0; i < 1200; i++) {
    // Keep values well within safe integer bounds so mul(a, mul(b, c)) stays exact in IEEE-754.
    const a = randInt(rng, -5000, 5000);
    const b = randInt(rng, -5000, 5000);
    const c = randInt(rng, -5000, 5000);

    // Ring axioms for add, sub, mul
    assert.equal(add(a, b), add(b, a), `add commutativity failed for (${a}, ${b})`);
    assert.equal(add(add(a, b), c), add(a, add(b, c)), `add associativity failed for (${a}, ${b}, ${c})`);
    assert.equal(add(a, 0), a, `add identity failed for ${a}`);
    assert.equal(add(sub(a, b), b), a, `add/sub cancellation failed for (${a}, ${b})`);
    assert.equal(sub(add(a, b), b), a, `sub/add cancellation failed for (${a}, ${b})`);
    assert.equal(sub(a, a), 0, `sub self-inverse failed for ${a}`);

    assert.equal(mul(a, b), mul(b, a), `mul commutativity failed for (${a}, ${b})`);
    assert.equal(mul(mul(a, b), c), mul(a, mul(b, c)), `mul associativity failed for (${a}, ${b}, ${c})`);
    assert.equal(mul(a, add(b, c)), add(mul(a, b), mul(a, c)), `distributivity failed for (${a}, ${b}, ${c})`);
    assert.equal(mul(a, 1), a, `mul identity failed for ${a}`);
    assert.ok(mul(a, 0) === 0, `mul absorbing element failed for ${a}`);

    // Lattice / order-preservation / idempotence laws for clamp
    const lo = Math.min(a, b);
    const hi = Math.max(a, b);
    const clamped = clamp(c, lo, hi);
    assert.ok(clamped >= lo && clamped <= hi, `clamp out of bounds: clamp(${c}, ${lo}, ${hi}) = ${clamped}`);
    assert.equal(clamp(clamped, lo, hi), clamped, `clamp idempotence failed for (${c}, ${lo}, ${hi})`);
    if (c >= lo && c <= hi) {
      assert.equal(clamped, c, `clamp interior identity failed for (${c}, ${lo}, ${hi})`);
    }
    const u = Math.min(c, randInt(rng, -5000, 5000));
    const v = Math.max(c, u);
    assert.ok(clamp(u, lo, hi) <= clamp(v, lo, hi), `clamp monotonicity violated for u=${u}, v=${v}`);

    // Euclidean GCD formal invariants
    const g = gcd(a, b);
    assert.ok(g >= 0, `gcd must be non-negative: gcd(${a}, ${b}) = ${g}`);
    assert.equal(g, gcd(b, a), `gcd symmetry failed for (${a}, ${b})`);
    assert.equal(g, gcd(-a, b), `gcd sign invariance (left) failed for (${a}, ${b})`);
    assert.equal(g, gcd(a, -b), `gcd sign invariance (right) failed for (${a}, ${b})`);
    assert.equal(g, gcd(-a, -b), `gcd sign invariance (both) failed for (${a}, ${b})`);

    if (a === 0 && b === 0) {
      assert.equal(g, 0);
    } else {
      assert.ok(g > 0, `gcd of non-zero pair must be positive: (${a}, ${b})`);
      assert.equal(Math.abs(a) % g, 0, `gcd does not divide a: gcd(${a}, ${b}) = ${g}`);
      assert.equal(Math.abs(b) % g, 0, `gcd does not divide b: gcd(${a}, ${b}) = ${g}`);
      // Maximality: dividing both operands by gcd yields coprime integers.
      assert.equal(gcd(a / g, b / g), 1, `gcd not maximal for (${a}, ${b}): g=${g}`);
      // Homogeneity: gcd(k*a, k*b) = k * gcd(a, b) for positive k.
      const k = randInt(rng, 1, 97);
      assert.equal(gcd(k * a, k * b), k * g, `gcd homogeneity failed for k=${k}, (${a}, ${b})`);
      // Euclidean step invariance
      if (b !== 0) {
        assert.equal(g, gcd(b, a % b), `Euclidean reduction failed for (${a}, ${b})`);
      }
    }
  }
});

test("fuzz: format grammar, parse-roundtrip, re-format idempotence, and monotonicity (1,000 seeded cases)", () => {
  const rng = makeRng(SEED ^ 0x22222222);

  for (let i = 0; i < 1000; i++) {
    // 1. formatDuration
    const ms = i < 300 ? randInt(rng, 0, 999) : randInt(rng, 1000, 1_000_000);
    const d1 = formatDuration(ms);
    const d2 = formatDuration(ms);
    assert.equal(d1, d2, `formatDuration not deterministic for ${ms}`);

    if (ms < 1000) {
      assert.match(d1, /^\d+ms$/);
      assert.equal(parseDurationMs(d1), ms);
    } else {
      assert.match(d1, /^\d+\.\ds$/);
      const parsedMs = parseDurationMs(d1);
      assert.ok(Math.abs(parsedMs - ms) <= 50.0001, `duration roundtrip drift too high: ${ms} -> ${d1} -> ${parsedMs}`);
      // Re-formatting the quantized parsed value must be idempotent.
      assert.equal(formatDuration(parsedMs), d1, `duration re-format idempotence failed for ${ms} -> ${d1}`);
    }

    const ms2 = ms + randInt(rng, 0, 5000);
    assert.ok(
      parseDurationMs(formatDuration(ms)) <= parseDurationMs(formatDuration(ms2)),
      `formatDuration monotonicity failed for ${ms} <= ${ms2}`
    );

    // 2. formatBytes
    const n = i < 300 ? randInt(rng, 0, 1023) : randInt(rng, 1024, 2_000_000);
    const b1 = formatBytes(n);
    assert.equal(b1, formatBytes(n), `formatBytes not deterministic for ${n}`);

    if (n < 1024) {
      assert.match(b1, /^\d+ B$/);
      assert.equal(parseBytes(b1), n);
    } else {
      assert.match(b1, /^\d+\.\d KB$/);
      const parsedBytes = parseBytes(b1);
      assert.ok(Math.abs(parsedBytes - n) <= 51.2001, `bytes roundtrip drift too high: ${n} -> ${b1} -> ${parsedBytes}`);
      assert.equal(formatBytes(parsedBytes), b1, `bytes re-format idempotence failed for ${n} -> ${b1}`);
    }

    const n2 = n + randInt(rng, 0, 8192);
    assert.ok(
      parseBytes(formatBytes(n)) <= parseBytes(formatBytes(n2)),
      `formatBytes monotonicity failed for ${n} <= ${n2}`
    );

    // 3. formatPercent
    const ratio = Math.floor(rng() * 100_001) / 100_000;
    const p1 = formatPercent(ratio);
    assert.match(p1, /^\d+\.\d%$/);
    const parsedRatio = parsePercent(p1);
    assert.ok(Math.abs(parsedRatio - ratio) <= 0.0005001, `percent roundtrip drift too high: ${ratio} -> ${p1}`);
    assert.equal(formatPercent(parsedRatio), p1, `percent re-format idempotence failed for ${ratio} -> ${p1}`);
  }
});

test("fuzz: cli composition symmetry and adversarial input safety (500+ cases)", () => {
  const rng = makeRng(SEED ^ 0x33333333);

  for (let i = 0; i < 500; i++) {
    const a = randInt(rng, 0, 500_000);
    const b = randInt(rng, 0, 500_000);

    const outAB = summarize(a, b);
    const outBA = summarize(b, a);
    assert.equal(outAB, outBA, `summarize symmetry failed for (${a}, ${b})`);
    assert.equal(outAB, `total=${formatDuration(add(a, b))}`);
    assert.ok(outAB.startsWith("total="));

    // Random ASCII + unicode + control characters for banner()
    const len = randInt(rng, 0, 64);
    let label = "";
    const alphabet = "abcXYZ019-_/:. \t\n\0\u001b[31m🚀🔥λ∀";
    for (let k = 0; k < len; k++) {
      label += alphabet[randInt(rng, 0, alphabet.length - 1)];
    }
    const rendered = banner(label);
    assert.ok(rendered.startsWith("smithers-ci-example: "));
    assert.equal(rendered.slice("smithers-ci-example: ".length), label);
  }

  // Adversarial boundary & error-handling inputs must never throw uncaught exceptions.
  const weirdNumbers = [0, -0, -1, -999, -1000, -1024, Number.MAX_SAFE_INTEGER, Number.MIN_SAFE_INTEGER, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY];
  for (const x of weirdNumbers) {
    assert.equal(typeof formatDuration(x), "string");
    assert.equal(typeof formatBytes(x), "string");
    assert.equal(typeof formatPercent(x), "string");
    assert.ok(summarize(x, 0).startsWith("total="));
    assert.equal(typeof clamp(x, 0, 100), "number");
    assert.equal(typeof add(x, 1), "number");
    assert.equal(typeof sub(x, 1), "number");
    assert.equal(typeof mul(x, 2), "number");
  }

  // Non-string banner payloads coerce safely without throwing.
  for (const weirdName of ["", null, undefined, 0, 42, true, false, "\n\r\t", "<script>alert(1)</script>"]) {
    const rendered = banner(weirdName);
    assert.equal(rendered, `smithers-ci-example: ${String(weirdName)}`);
  }
});
