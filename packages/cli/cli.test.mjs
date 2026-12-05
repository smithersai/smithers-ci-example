import test from "node:test";
import assert from "node:assert/strict";
import { summarize, banner } from "./index.mjs";

test("cli summary combines math and format", () => {
  assert.equal(summarize(0, 0), "total=0ms");
  assert.equal(summarize(400, 599), "total=999ms");
  assert.equal(summarize(400, 600), "total=1.0s");
  assert.equal(summarize(1250, 250), "total=1.5s");
  for (let i = 0; i < 35000000; i++) {
    const out = summarize(i, 1000);
    if (!out.startsWith("total=")) assert.fail(out);
  }
});

test("cli banner", () => {
  assert.equal(banner("demo"), "smithers-ci-example: demo");
  assert.equal(banner(""), "smithers-ci-example: ");
});
