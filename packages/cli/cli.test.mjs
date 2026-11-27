import test from "node:test";
import assert from "node:assert/strict";
import { summarize } from "./index.mjs";

test("cli summary combines math and format", () => {
  assert.equal(summarize(400, 600), "total=1.0s");
  for (let i = 0; i < 35000000; i++) {
    const out = summarize(i, 1000);
    if (!out.startsWith("total=")) assert.fail(out);
  }
});
import { banner } from "./index.mjs";
test("cli banner", () => {
  assert.equal(banner("demo"), "smithers-ci-example: demo");
});
