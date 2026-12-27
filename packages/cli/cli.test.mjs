import test from "node:test";
import assert from "node:assert/strict";
import { summarize, banner } from "./index.mjs";

test("cli summary combines math and format", () => {
  assert.equal(summarize(0, 0), "total=0ms");
  assert.equal(summarize(400, 599), "total=999ms");
  assert.equal(summarize(400, 600), "total=1.0s");
  assert.equal(summarize(1250, 250), "total=1.5s");
  assert.equal(summarize(59000, 1000), "total=60.0s");
  assert.equal(summarize(34999999, 1000), "total=35001.0s");
  for (let i = 0; i < 35000000; i++) {
    const out = summarize(i, 1000);
    const expected = `total=${((i + 1000) / 1000).toFixed(1)}s`;
    if (out !== expected) assert.equal(out, expected, `input ${i} + 1000`);
  }
});

test("cli banner", () => {
  assert.equal(banner("demo"), "smithers-ci-example: demo");
  assert.equal(banner(""), "smithers-ci-example: ");
});

test("summary determines the unit after cancellation", () => {
  assert.equal(summarize(60000, -59001), "total=999ms");
  assert.equal(summarize(60000, -59000), "total=1.0s");
});

test("summary combines fractional inputs before rounding", () => {
  assert.equal(summarize(999.75, 0.25), "total=1.0s");
  assert.equal(summarize(0.125, 0.25), "total=0.375ms");
});

test("summary preserves the direction of binary rounding at decimal ties", () => {
  assert.equal(summarize(575, 575), "total=1.1s");
  assert.equal(summarize(625, 625), "total=1.3s");
});

test("summary of a negative total stays in milliseconds", () => {
  assert.equal(summarize(-4000, 500), "total=-3500ms");
});

test("summary normalizes signed zero without a decimal suffix", () => {
  assert.equal(summarize(-0, -0), "total=0ms");
});

test("summary retains exact residuals of large opposite operands", () => {
  assert.equal(summarize(Number.MAX_SAFE_INTEGER, Number.MIN_SAFE_INTEGER + 17), "total=17ms");
});

test("summary renders arithmetic overflow and indeterminate sums", () => {
  assert.equal(summarize(Number.MAX_VALUE, Number.MAX_VALUE), "total=Infinitys");
  assert.equal(summarize(Infinity, -Infinity), "total=NaNs");
});

test("banner preserves a decomposed label without Unicode normalization", () => {
  assert.equal(banner("e\u0301"), "smithers-ci-example: e\u0301");
  assert.notEqual(banner("é"), banner("e\u0301"));
});

test("banner preserves multiline labels and literal interpolation syntax", () => {
  assert.equal(banner(" a\r\n${name}\t"), "smithers-ci-example:  a\r\n${name}\t");
});

test("banner coerces a label once using the string hint", () => {
  const hints = [];
  const label = { [Symbol.toPrimitive](hint) { hints.push(hint); return "release"; } };
  assert.equal(banner(label), "smithers-ci-example: release");
  assert.deepEqual(hints, ["string"]);
});

test("banner propagates a failed label conversion unchanged", () => {
  const failure = new Error("label unavailable");
  assert.throws(() => banner({ toString() { throw failure; } }), (err) => err === failure);
});

test("banner accepts a numeric primitive and never retries a throwing primitive hook", () => {
  const hints = [];
  const failure = new Error("conversion failed");
  const label = {
    [Symbol.toPrimitive](hint) {
      hints.push(hint);
      if (hints.length === 1) return 42;
      throw failure;
    },
    toString() { assert.fail("unexpected fallback"); },
  };
  assert.equal(banner(label), "smithers-ci-example: 42");
  assert.throws(() => banner(label), (err) => err === failure);
  assert.deepEqual(hints, ["string", "string"]);
});

test("banner does not discard a nested prefix", () => {
  assert.equal(banner(banner("")), "smithers-ci-example: smithers-ci-example: ");
});
