# Agent Operating Rules for smithers-ci-example

1. **Use `jj` exclusively:** Run `jj status`, `jj diff`, `jj describe`, `jj commit`, and `jj git push`. Never invoke the `git` CLI directly.
2. **Keep zero npm dependencies:** Every package, test, fuzzer, benchmark, and lint script must run on stock Node.js `>=22.19` with zero npm dependencies. The verification tooling additionally uses only the Python 3 standard library, `z3`, and core Lean 4.35.0 (no Mathlib, no Batteries).
3. **Preserve replay & `WORKSPACE.smithers` parity:**
   - Keep the four baseline CI replay steps (`packages/math`, `packages/format`, `packages/cli`, `scripts/lint.mjs`) intact in `.github/workflows/ci.yml`.
   - Never hand-edit `.smithers/WORKSPACE.smithers`, `.smithers/ci/NOT-REPRODUCED.txt`, or `.github/workflows/smithers-ci.yml`. The generator reads every file in `.github/workflows/`, so if any workflow changes, regenerate them using the pinned `smithers-ci` release (`npx --yes --package=smithers-ci@1.0.0-rc.23 smithers-ci apply`) with `origin/HEAD -> origin/main`, then run `python3 verify/smt/run_smt_suite.py --update-pins`.
   - Keep the import graph in `verify/lean/SmithersVerify/Replay.lean` equal to the real `import` statements; the SMT suite compares them.
4. **Public prose hygiene:** Do not use em dashes in public documentation (`README.md`, `SAFETY.md`, `docs/`, `.smithers/home.json`). Keep `packages/*.mjs` free of `console.log(` calls so `npm run lint` passes.
5. **Keep proofs and the audit current:**
   - Never commit `sorry`, `admit`, `axiom`, or `native_decide` in `verify/lean`. `lake build --wfail` must pass.
   - Editing a production export changes its source pin. Re-read the Lean model and the SMT theorems that cite it, fix them if the behaviour changed, then run `python3 verify/smt/run_smt_suite.py --write` and `--update-pins`.
   - Editing any scanned source file can change its operation signature. Update the row in `SAFETY.md` and paste the output of `python3 scripts/check-safety-audit.py --summary`.
   - Quote only measured numbers in `README.md` and `SAFETY.md`.
6. **Verify before pushing:** Run all checks before pushing to `main`:
   - `npm run test:math`
   - `npm run test:format`
   - `npm run test:cli`
   - `npm run test:fuzz`
   - `npm run fuzz`
   - `npm run bench -- --smoke`
   - `npm run lint`
   - `npm run verify:smt` and `python3 verify/smt/run_smt_suite.py --self-test`
   - `npm run verify:lean` and `npm run fuzz:lean`
   - `npm run audit:safety`
   - `npx --yes --package=smithers-ci@1.0.0-rc.23 smithers-ci apply --check`

   `npm run check` runs every gate except the last one.
