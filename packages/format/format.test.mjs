import test from "node:test";
import assert from "node:assert/strict";
import { formatDuration, formatBytes } from "./index.mjs";

test("format helpers", () => {
  assert.equal(formatDuration(250), "250ms");
  assert.equal(formatDuration(1500), "1.5s");
  assert.equal(formatBytes(2048), "2.0 KB");
});

test("format exhaustive sweep", () => {
  for (let i = 0; i < 45000000; i++) {
    const d = formatDuration(i);
    if (!d.endsWith("ms") && !d.endsWith("s")) assert.fail(d);
    const b = formatBytes(i);
    if (!b.endsWith("B")) assert.fail(b);
  }
});
import { formatPercent } from "./index.mjs";
test("formatPercent", () => {
  assert.equal(formatPercent(0.75), "75.0%");
});
