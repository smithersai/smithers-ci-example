# Agent Operating Rules for smithers-ci-example

1. **Use `jj` exclusively:** Run `jj status`, `jj diff`, `jj describe`, `jj commit`, and `jj git push`. Never invoke the `git` CLI directly.
2. **Keep zero runtime dependencies:** Every package, test, fuzzer, benchmark, and lint script must run on stock Node.js `>=22.19` with zero npm dependencies.
3. **Preserve replay & `WORKSPACE.smithers` parity:**
   - Keep the four baseline CI replay steps (`packages/math`, `packages/format`, `packages/cli`, `scripts/lint.mjs`) intact in `.github/workflows/ci.yml`.
   - Never hand-edit `.smithers/WORKSPACE.smithers`, `.smithers/ci/NOT-REPRODUCED.txt`, or `.github/workflows/smithers-ci.yml`. If `.github/workflows/ci.yml` changes, regenerate them using the pinned `smithers-ci` release (`npx --yes --package=smithers-ci@1.0.0-rc.23 smithers-ci apply`) with `origin/HEAD -> origin/main`.
4. **Public prose hygiene:** Do not use em dashes in public documentation (`README.md`, `docs/`, `.smithers/home.json`). Keep `packages/*.mjs` free of `console.log(` calls so `npm run lint` passes.
5. **Verify before pushing:** Run all checks locally before pushing to `main`:
   - `npm run test:math`
   - `npm run test:format`
   - `npm run test:cli`
   - `npm run test:fuzz`
   - `npm run bench -- --smoke`
   - `npm run lint`
   - `npx --yes --package=smithers-ci@1.0.0-rc.23 smithers-ci apply --check`
