// Uphill metrics: colocated tests, fuzz coverage of every export, benchmark parity gate.
import { appendFileSync, existsSync, readdirSync, readFileSync } from "node:fs";

const out = process.env.UPHILL_METRICS;
if (!out) {
  console.error("UPHILL_METRICS is not set");
  process.exit(1);
}
const lines = [];
const q = (s) => JSON.stringify(s);

const campaign = readFileSync("fuzz/campaign.mjs", "utf8");
const campaignBody = campaign.slice(campaign.indexOf("const targets = {"));
for (const pkg of readdirSync("packages").sort()) {
  const file = `packages/${pkg}/index.mjs`;
  lines.push(existsSync(`packages/${pkg}/${pkg}.test.mjs`) ? `package-has-tests ${file} pass` : `package-has-tests ${file} fail`);
  const names = [...readFileSync(file, "utf8").matchAll(new RegExp("^export const (\\w+)", "gm"))].map((m) => m[1]);
  const missing = names.filter((name) => !new RegExp(`\\b${name}\\(`).test(campaignBody));
  lines.push(missing.length === 0 ? `export-fuzzed ${file} pass` : `export-fuzzed ${file} fail note ${q(`not fuzzed: ${missing.join(", ")}`)}`);
}

const targets = [...campaignBody.matchAll(new RegExp("^  (\\w+)\\(rng\\) \\{$", "gm"))].length;
lines.push(`fuzz-targets ${targets}`);

const bench = readFileSync("bench/run.mjs", "utf8");
const workloads = [...bench.matchAll(new RegExp("^    name: \"(\\w+)\",$", "gm"))].length;
const parities = [...bench.matchAll(new RegExp("^    parity\\(seed, batch, check\\) \\{$", "gm"))].length;
const gated = workloads > 0 && workloads === parities && bench.includes("tolerance: 0");
lines.push(gated ? "bench-parity-gate bench/run.mjs pass" : `bench-parity-gate bench/run.mjs fail note ${q(`${workloads} workloads, ${parities} parity functions`)}`);

appendFileSync(out, `${lines.join("\n")}\n`);
