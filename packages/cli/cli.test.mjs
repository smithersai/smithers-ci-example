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
