import test from "node:test";
import assert from "node:assert/strict";
import { add, mul, clamp, gcd } from "./index.mjs";

test("math basic arithmetic", () => {
  assert.equal(add(2, 3), 5);
  assert.equal(mul(4, 5), 20);
  assert.equal(clamp(15, 0, 10), 10);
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
import { sub } from "./index.mjs";
test("math subtraction", () => {
  assert.equal(sub(10, 4), 6);
});
