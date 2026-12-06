// Uphill metrics: safety audit drift, package purity, lint hygiene, zero dependencies.
import { spawnSync } from "node:child_process";
import { appendFileSync, readdirSync, readFileSync } from "node:fs";

const out = process.env.UPHILL_METRICS;
if (!out) {
  console.error("UPHILL_METRICS is not set");
  process.exit(1);
}
const lines = [];
const q = (s) => JSON.stringify(s);

const audit = spawnSync("python3", ["scripts/check-safety-audit.py"], { encoding: "utf8" });
const drift = (audit.stderr.match(/^ERROR /gm) ?? []).length;
lines.push(audit.status === 0 ? "safety-audit-drift SAFETY.md pass" : `safety-audit-drift SAFETY.md fail note ${q(`${drift} drift error(s)`)}`);

const impure = new RegExp("Math\\.random|Date\\.now|new Date|process\\.|performance\\.|from \"node:|fetch\\(");
for (const pkg of readdirSync("packages").sort()) {
  const file = `packages/${pkg}/index.mjs`;
  const hit = readFileSync(file, "utf8").match(impure);
  lines.push(hit ? `package-purity ${file} fail note ${q(`uses ${hit[0]}`)}` : `package-purity ${file} pass`);
  for (const name of readdirSync(`packages/${pkg}`).sort()) {
    if (!name.endsWith(".mjs")) continue;
    const path = `packages/${pkg}/${name}`;
    lines.push(readFileSync(path, "utf8").includes("console.log(") ? `package-no-console-log ${path} fail` : `package-no-console-log ${path} pass`);
  }
}

const manifest = JSON.parse(readFileSync("package.json", "utf8"));
const declared = ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"].filter((k) => Object.keys(manifest[k] ?? {}).length > 0);
lines.push(declared.length === 0 ? "zero-dependencies package.json pass" : `zero-dependencies package.json fail note ${q(declared.join(", "))}`);

appendFileSync(out, `${lines.join("\n")}\n`);
