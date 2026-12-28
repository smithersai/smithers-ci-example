#!/usr/bin/env bash
# Run every quality gate in one command. Needs Node.js >= 22.19, python3, z3,
# and Lean 4.35.0 (`lake`) on PATH. Exits non-zero on the first failing gate.
set -euo pipefail
cd "$(dirname "$0")/.."

step() { printf '\n== %s ==\n' "$1"; }

step "unit tests";            node --test packages/math/math.test.mjs
                              node --test packages/format/format.test.mjs
                              node --test packages/cli/cli.test.mjs
step "seeded property suite"; node --test test/fuzz.test.mjs
step "replay preflight";      node --test test/replay-preflight.test.mjs
step "lint";                  node scripts/lint.mjs
step "lean hygiene";          python3 scripts/check-lean-hygiene.py
                              python3 scripts/check-lean-hygiene.py --self-test
step "lean build";            (cd verify/lean && lake build --wfail)
step "lean differential";     node fuzz/lean_differential.mjs --iterations "${LEAN_VECTORS:-20000}"
step "smt suite";             python3 verify/smt/run_smt_suite.py --check
step "smt fail-closed";       python3 verify/smt/run_smt_suite.py --self-test
step "safety audit";          python3 scripts/check-safety-audit.py --stats
                              python3 scripts/check-safety-audit.py --self-test
step "fuzz campaign";         node fuzz/campaign.mjs --iterations "${FUZZ_VECTORS:-20000}"
step "bench parity";          node bench/run.mjs ${BENCH_FLAGS:---smoke}
step "bench fail-closed"
if node bench/run.mjs --smoke --inject-parity-fault >/dev/null 2>&1; then
  echo "parity gate accepted an injected fault" >&2
  exit 1
fi
echo "parity gate rejected the injected fault"
printf '\nall gates passed\n'
