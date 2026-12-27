import test from "node:test";
import assert from "node:assert/strict";
import { add, sub, mul, clamp, gcd } from "./index.mjs";

test("math basic arithmetic", () => {
  assert.equal(add(2, 3), 5);
  assert.equal(sub(10, 4), 6);
  assert.equal(mul(4, 5), 20);
  assert.equal(clamp(15, 0, 10), 10);
});

test("math edge cases and algebraic invariants", () => {
  assert.equal(clamp(-5, 0, 10), 0);
  assert.equal(clamp(0, 0, 10), 0);
  assert.equal(clamp(10, 0, 10), 10);
  assert.equal(clamp(5, 0, 10), 5);

  assert.equal(gcd(0, 0), 0);
  assert.equal(gcd(0, 12), 12);
  assert.equal(gcd(12, 0), 12);
  assert.equal(gcd(-18, 24), 6);
  assert.equal(gcd(18, -24), 6);
  assert.equal(gcd(-18, -24), 6);

  for (const [a, b] of [
    [13, 17],
    [48, 180],
    [1071, 462],
    [100, 25]
  ]) {
    const g = gcd(a, b);
    assert.equal(g, gcd(b, a));
    assert.equal(a % g, 0);
    assert.equal(b % g, 0);
    assert.equal(add(sub(a, b), b), a);
    assert.equal(mul(a, b), mul(b, a));
  }
});

test("math gcd terminates on non-finite operands (regression: NaN and Infinity looped forever)", () => {
  for (const [a, b] of [
    [Number.NaN, 1],
    [1, Number.NaN],
    [Number.NaN, Number.NaN],
    [Number.POSITIVE_INFINITY, 5],
    [5, Number.POSITIVE_INFINITY],
    [Number.NEGATIVE_INFINITY, 5],
    [Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY],
    [undefined, 5],
    [Number.NaN, 0],
    [Number.POSITIVE_INFINITY, 0]
  ]) {
    assert.ok(Number.isNaN(gcd(a, b)), `gcd(${a}, ${b}) must be NaN`);
  }
  // Finite doubles outside the safe-integer range still terminate with an exact result.
  assert.equal(gcd(2 ** 60, 2 ** 40), 2 ** 40);
  assert.equal(gcd(0.5, 0.25), 0.25);
  assert.equal(gcd(Number.MAX_VALUE, Number.MIN_VALUE), Number.MIN_VALUE);
});

test("math property sweep (gcd & associativity)", () => {
  let acc = 0;
  for (let i = 1; i <= 150000000; i++) {
    const g = gcd(i * 6, i * 9);
    if (g !== i * 3) assert.fail(`bad gcd for ${i}`);
    acc += clamp(add(i, 1) - i, 0, 10);
  }
  assert.equal(acc, 150000000);
});

test("add distinguishes a negative zero pair from exact cancellation", () => {
  assert.equal(add(-0, -0), -0);
  assert.equal(add(-Number.MIN_VALUE, Number.MIN_VALUE), 0);
});

test("add rounds halfway sums to the even significand", () => {
  const step = Number.EPSILON;
  assert.equal(add(1, step / 2), 1);
  assert.equal(add(1 + step, step / 2), 1 + 2 * step);
});

test("add overflows finite operands and rejects opposite infinities", () => {
  assert.equal(add(Number.MAX_VALUE, Number.MAX_VALUE), Infinity);
  assert.ok(Number.isNaN(add(Infinity, -Infinity)));
});

test("sub retains the spacing between adjacent large integers", () => {
  assert.equal(sub(2 ** 53, Number.MAX_SAFE_INTEGER), 1);
  assert.equal(sub(2 ** 53 + 2, 2 ** 53), 2);
});

test("sub preserves a directed zero difference", () => {
  assert.equal(sub(-0, 0), -0);
  assert.equal(sub(-0, -0), 0);
});

test("sub handles infinite operands without saturating", () => {
  assert.equal(sub(-Number.MAX_VALUE, Number.MAX_VALUE), -Infinity);
  assert.ok(Number.isNaN(sub(Infinity, Infinity)));
});

test("mul rounds subnormal ties to even with the product sign", () => {
  assert.equal(mul(-Number.MIN_VALUE, 0.5), -0);
  assert.equal(mul(3 * Number.MIN_VALUE, 0.5), 2 * Number.MIN_VALUE);
});

test("mul respects the exact square bound from the integer model", () => {
  assert.equal(BigInt(mul(-94906265, 94906265)), -(94906265n ** 2n));
  assert.ok(!Number.isSafeInteger(mul(94906266, 94906266)));
});

test("mul does not simplify an infinite factor times zero", () => {
  assert.ok(Number.isNaN(mul(-Infinity, -0)));
  assert.equal(mul(-Infinity, -2), Infinity);
});

test("clamp selects the lower bound even when the interval is inverted", () => {
  for (const x of [-Infinity, -2, 0, 3, Infinity]) assert.equal(clamp(x, 2, -1), 2);
});

test("clamp propagates NaN even when another bound appears decisive", () => {
  assert.ok(Number.isNaN(clamp(NaN, 1, 1)));
  assert.ok(Number.isNaN(clamp(Infinity, NaN, 3)));
  assert.ok(Number.isNaN(clamp(-Infinity, 3, NaN)));
});

test("clamp zero ties follow the signs of the active bounds", () => {
  assert.equal(clamp(-0, 0, 1), 0);
  assert.equal(clamp(0, -1, -0), -0);
  assert.equal(clamp(-0, -1, 1), -0);
});

test("clamp allows one-sided infinite bounds without rounding a subnormal", () => {
  assert.equal(clamp(Number.MIN_VALUE, 0, Infinity), Number.MIN_VALUE);
  assert.equal(clamp(-Number.MAX_VALUE, -Infinity, 0), -Number.MAX_VALUE);
});

test("gcd normalizes the sign of a zero result", () => {
  assert.equal(gcd(-0, -0), 0);
  assert.equal(gcd(-0, -2.5), 2.5);
});

test("gcd handles a long Euclidean chain near the safe-integer ceiling", () => {
  assert.equal(gcd(8944394323791464, 5527939700884757), 1);
});

test("gcd preserves shared subnormal factors through multiple remainders", () => {
  const unit = Number.MIN_VALUE;
  assert.equal(gcd(-42 * unit, 30 * unit), 6 * unit);
});

test("gcd retains a non-unit divisor across the 32-bit boundary", () => {
  const factor = 2 ** 32 + 1;
  assert.equal(gcd(factor * 35, factor * 22), factor);
});
