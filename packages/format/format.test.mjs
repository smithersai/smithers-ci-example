import test from "node:test";
import assert from "node:assert/strict";
import { formatDuration, formatBytes, formatPercent } from "./index.mjs";

test("format helpers", () => {
  assert.equal(formatDuration(250), "250ms");
  assert.equal(formatDuration(1500), "1.5s");
  assert.equal(formatBytes(2048), "2.0 KB");
  assert.equal(formatPercent(0.75), "75.0%");
});

test("format unit boundaries", () => {
  assert.equal(formatDuration(0), "0ms");
  assert.equal(formatDuration(999), "999ms");
  assert.equal(formatDuration(1000), "1.0s");
  assert.equal(formatDuration(1250), "1.3s");

  assert.equal(formatBytes(0), "0 B");
  assert.equal(formatBytes(1023), "1023 B");
  assert.equal(formatBytes(1024), "1.0 KB");
  assert.equal(formatBytes(1536), "1.5 KB");

  assert.equal(formatPercent(0), "0.0%");
  assert.equal(formatPercent(1), "100.0%");
  assert.equal(formatPercent(0.1234), "12.3%");
});

test("format exhaustive sweep", () => {
  for (let i = 0; i < 45000000; i++) {
    const d = formatDuration(i);
    if (!d.endsWith("ms") && !d.endsWith("s")) assert.fail(d);
    const b = formatBytes(i);
    if (!b.endsWith("B")) assert.fail(b);
  }
});

test("format bytes rounding boundary", () => {
  assert.equal(formatBytes(1279), "1.2 KB");
  assert.equal(formatBytes(1280), "1.3 KB");
});

test("duration rounding matches the Lean witnesses and adjacent milliseconds", () => {
  // The two binary64 quotients fall on opposite sides of a half-tenth.
  assert.equal(formatDuration(1049), "1.0s");
  assert.equal(formatDuration(1050), "1.1s");
  assert.equal(formatDuration(1150), "1.1s");
  assert.equal(formatDuration(1151), "1.2s");
});
