// Lean <-> JavaScript differential fuzzer.
//
// Generates seeded queries, answers them with the production JavaScript
// modules, and compares each answer with the Lean reference oracle built from
// verify/lean (`lake build` produces .lake/build/bin/smithers-lean-ref).
//
//   node fuzz/lean_differential.mjs [--iterations N] [--seed S] [--oracle PATH]
//
// A missing oracle binary is an error: this gate never passes without Lean.

import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { add, clamp, gcd, mul, sub } from "../packages/math/index.mjs";
import { formatBytes, formatDuration, formatPercent } from "../packages/format/index.mjs";
import { summarize } from "../packages/cli/index.mjs";
import { MAX_SAFE, makeRng } from "./reference.mjs";

function parseFlag(argv, name) {
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === name) return argv[i + 1];
    if (argv[i].startsWith(`${name}=`)) return argv[i].slice(name.length + 1);
  }
  return undefined;
}

const argv = process.argv.slice(2);
const iterations = Number.parseInt(parseFlag(argv, "--iterations") ?? "20000", 10);
const seed = Number.parseInt(parseFlag(argv, "--seed") ?? process.env.FUZZ_SEED ?? "1511506142", 10) >>> 0;
const oracle = parseFlag(argv, "--oracle") ?? process.env.LEAN_ORACLE ?? "verify/lean/.lake/build/bin/smithers-lean-ref";

if (!Number.isInteger(iterations) || iterations <= 0) {
  console.error("lean differential: --iterations must be a positive integer");
  process.exit(2);
}
if (!existsSync(oracle)) {
  console.error(`lean differential: oracle binary not found at ${oracle}; run \`lake build\` in verify/lean first`);
  process.exit(1);
}

const HALF = (1n << 52n) - 1n;
const SQRT_SAFE = 94906265n;
const rng = makeRng(seed ^ 0x4c45414e);
const n = (x) => Number(x);

// Each generator returns [query line, production answer].
const generators = {
  add: () => { const a = rng.signed(HALF), b = rng.signed(HALF); return [`add ${a} ${b}`, String(add(n(a), n(b)))]; },
  sub: () => { const a = rng.signed(HALF), b = rng.signed(HALF); return [`sub ${a} ${b}`, String(sub(n(a), n(b)))]; },
  mul: () => { const a = rng.signed(SQRT_SAFE), b = rng.signed(SQRT_SAFE); return [`mul ${a} ${b}`, String(mul(n(a), n(b)))]; },
  clamp: () => { const v = rng.signed(MAX_SAFE), lo = rng.signed(MAX_SAFE), hi = rng.signed(MAX_SAFE); return [`clamp ${v} ${lo} ${hi}`, String(clamp(n(v), n(lo), n(hi)))]; },
  gcd: () => {
    let a = rng.signed(MAX_SAFE), b = rng.signed(MAX_SAFE);
    if (rng.int(0, 1) === 1) { const g = rng.magnitude(26); a = g * rng.signed((1n << 26n) - 1n); b = g * rng.signed((1n << 26n) - 1n); }
    return [`gcd ${a} ${b}`, String(gcd(n(a), n(b)))];
  },
  dur: () => {
    let ms;
    switch (rng.int(0, 4)) {
      case 0: ms = BigInt(rng.int(0, 2000)); break;
      case 1: ms = rng.magnitude(43) * 100n + 50n; break;
      case 2: ms = MAX_SAFE - rng.magnitude(12); break;
      case 3: ms = -rng.magnitude(53); break;
      default: ms = rng.magnitude(53);
    }
    if (ms > MAX_SAFE) ms = MAX_SAFE;
    if (ms < -MAX_SAFE) ms = -MAX_SAFE;
    return [`dur ${ms}`, formatDuration(n(ms))];
  },
  bytes: () => {
    let b;
    switch (rng.int(0, 3)) {
      case 0: b = BigInt(rng.int(0, 4096)); break;
      case 1: b = rng.magnitude(43) * 1024n + 512n; break;
      case 2: b = -rng.magnitude(53); break;
      default: b = rng.magnitude(53);
    }
    if (b > MAX_SAFE) b = MAX_SAFE;
    if (b < -MAX_SAFE) b = -MAX_SAFE;
    return [`bytes ${b}`, formatBytes(n(b))];
  },
  sum: () => { const a = rng.signed(HALF), b = rng.signed(HALF); return [`sum ${a} ${b}`, summarize(n(a), n(b))]; }
};

const names = Object.keys(generators);
const queries = [];
const expected = [];
const perOp = Object.fromEntries(names.map((name) => [name, 0]));
for (let i = 0; i < iterations; i++) {
  const name = names[i % names.length];
  const [query, answer] = generators[name]();
  queries.push(query);
  expected.push(answer);
  perOp[name] += 1;
}

// Cover every ratio in the Lean percentage model without shrinking the random campaign.
names.push("percent1024");
perOp.percent1024 = 0;
for (let numerator = -1024; numerator <= 1024; numerator++) {
  queries.push(`percent1024 ${numerator}`);
  expected.push(formatPercent(numerator / 1024));
  perOp.percent1024 += 1;
}

const run = spawnSync(oracle, [], { input: `${queries.join("\n")}\n`, encoding: "utf8", maxBuffer: 1 << 30 });
if (run.status !== 0) {
  console.error(`lean differential: oracle exited with ${run.status}: ${run.stderr}`);
  process.exit(1);
}
const answers = run.stdout.split("\n");
if (answers[answers.length - 1] === "") answers.pop();
if (answers.length !== queries.length) {
  console.error(`lean differential: oracle answered ${answers.length} of ${queries.length} queries`);
  process.exit(1);
}

let mismatches = 0;
for (let i = 0; i < queries.length; i++) {
  if (answers[i] !== expected[i]) {
    mismatches += 1;
    if (mismatches <= 10) console.error(`MISMATCH query "${queries[i]}": javascript "${expected[i]}" lean "${answers[i]}" (seed ${seed}, index ${i})`);
  }
}

console.log(`lean differential: seed ${seed}, ${queries.length} vectors (${names.map((name) => `${name} ${perOp[name]}`).join(", ")}), ${mismatches} mismatches`);
process.exit(mismatches === 0 ? 0 : 1);
