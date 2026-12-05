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

test("math property sweep (gcd & associativity)", () => {
  let acc = 0;
  for (let i = 1; i <= 150000000; i++) {
    const g = gcd(i * 6, i * 9);
    if (g !== i * 3) assert.fail(`bad gcd for ${i}`);
    acc += clamp(add(i, 1) - i, 0, 10);
  }
  assert.equal(acc, 150000000);
});
