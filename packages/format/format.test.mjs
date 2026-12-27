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

test("duration uses the signed threshold even for large negative values", () => {
  assert.equal(formatDuration(-60000), "-60000ms");
  assert.equal(formatDuration(-0), "0ms");
});

test("fractional milliseconds do not round into the seconds branch", () => {
  assert.equal(formatDuration(999.999), "999.999ms");
  assert.equal(formatDuration(0.125), "0.125ms");
});

test("duration decimal carry adds a whole digit and retains the trailing zero", () => {
  assert.equal(formatDuration(9949), "9.9s");
  assert.equal(formatDuration(9951), "10.0s");
});

test("duration never promotes seconds to minutes or hours", () => {
  assert.equal(formatDuration(3600000), "3600.0s");
});

test("duration chooses its suffix before formatting non-finite numbers", () => {
  assert.equal(formatDuration(-Infinity), "-Infinityms");
  assert.equal(formatDuration(Infinity), "Infinitys");
  assert.equal(formatDuration(NaN), "NaNs");
});

test("duration preserves the maximum safe millisecond quotient", () => {
  assert.equal(formatDuration(Number.MAX_SAFE_INTEGER), "9007199254741.0s");
});

test("bytes keep fractions and negative sizes in base units", () => {
  assert.equal(formatBytes(1023.75), "1023.75 B");
  assert.equal(formatBytes(-2048), "-2048 B");
});

test("bytes round a carry below a whole binary kilobyte", () => {
  assert.equal(formatBytes(1996), "1.9 KB");
  assert.equal(formatBytes(1997), "2.0 KB");
});

test("bytes keep binary kilobytes beyond the megabyte boundary", () => {
  assert.equal(formatBytes(1024 ** 2), "1024.0 KB");
  assert.equal(formatBytes(1024 ** 3), "1048576.0 KB");
});

test("bytes avoid integer truncation in the largest safe block", () => {
  assert.equal(formatBytes(Number.MAX_SAFE_INTEGER), "8796093022208.0 KB");
});

test("bytes choose base or scaled suffixes for non-finite inputs", () => {
  assert.equal(formatBytes(-Infinity), "-Infinity B");
  assert.equal(formatBytes(Infinity), "Infinity KB");
  assert.equal(formatBytes(NaN), "NaN KB");
});

test("percentages are not clamped to progress bounds", () => {
  assert.equal(formatPercent(-0.25), "-25.0%");
  assert.equal(formatPercent(1.25), "125.0%");
});

test("percentage rounds exact half-tenths away from zero", () => {
  assert.equal(formatPercent(0.0625), "6.3%");
  assert.equal(formatPercent(-0.0625), "-6.3%");
});

test("percentage distinguishes negative underflow from negative zero", () => {
  assert.equal(formatPercent(-Number.MIN_VALUE), "-0.0%");
  assert.equal(formatPercent(-0), "0.0%");
});

test("percentage carries the last fractional digit across 100", () => {
  assert.equal(formatPercent(0.9994), "99.9%");
  assert.equal(formatPercent(0.9996), "100.0%");
});

test("percentage uses exponential notation at the fixed-point cutoff", () => {
  assert.equal(formatPercent(1e19), "1e+21%");
});

test("percentage scale overflow keeps the sign and suffix", () => {
  assert.equal(formatPercent(-Number.MAX_VALUE), "-Infinity%");
  assert.equal(formatPercent(NaN), "NaN%");
});
