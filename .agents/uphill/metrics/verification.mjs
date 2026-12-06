// Uphill metrics: Lean proof hygiene and counts, SMT proof and pin counts, SMT drift.
import { spawnSync } from "node:child_process";
import { appendFileSync, readdirSync, readFileSync } from "node:fs";

const out = process.env.UPHILL_METRICS;
if (!out) {
  console.error("UPHILL_METRICS is not set");
  process.exit(1);
}
const lines = [];
const q = (s) => JSON.stringify(s);

const hygiene = spawnSync("python3", ["scripts/check-lean-hygiene.py", "--json"], { encoding: "utf8" });
const report = JSON.parse(hygiene.stdout);
for (const file of report.files) {
  lines.push(file.violations.length === 0 ? `lean-no-sorry ${file.path} pass` : `lean-no-sorry ${file.path} fail note ${q(file.violations[0])}`);
}
lines.push(`lean-theorems ${report.theorems}`);

const proofs = readdirSync("verify/smt/proofs").filter((name) => name.endsWith(".smt2"));
lines.push(`smt-proofs ${proofs.length}`);
lines.push(`smt-source-pins ${Object.keys(JSON.parse(readFileSync("verify/smt/model_pins.json", "utf8"))).length}`);

const drift = spawnSync("python3", ["verify/smt/run_smt_suite.py", "--no-solve"], { encoding: "utf8" });
const errors = (drift.stderr.match(/^ERROR /gm) ?? []).length;
lines.push(drift.status === 0 ? "smt-drift verify/smt/model_pins.json pass" : `smt-drift verify/smt/model_pins.json fail note ${q(`${errors} error(s)`)}`);

appendFileSync(out, `${lines.join("\n")}\n`);
