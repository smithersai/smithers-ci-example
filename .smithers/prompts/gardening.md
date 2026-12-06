# Daily Gardening Prompt - `smithersai/smithers-ci-example`

Run a thorough, maintainer-grade daily gardening pass on `smithersai/smithers-ci-example`. Act as an owner of the repository: verify every claim against live code and tests, land small high-signal improvements cleanly on `main` via isolated `jj` clones/workspaces (never invoke `git` directly), and clearly flag blockers that need human judgment.

## 1. Dead Code, Stray Artifacts & Loose Ends
- Keep the three intentional replay benchmark sweep loops intact across `packages/math`, `packages/format`, and `packages/cli` while removing any genuinely dead helpers or stale temporary files.
- Keep `.github/workflows/ci.yml` hardened with `persist-credentials: false` on `actions/checkout` so `smithers-ci inventory` reports `0 security findings` and `untrustedSafe: true`.

## 2. Unblocked Open Issues & Pull Requests
- Review any open PRs or issues; close resolved items with exact commit SHAs.
- Track upstream `smithers-ci` release parity (currently pinned to `smithers-ci@1.0.0-rc.23` / `@smthrs/cli@1.0.0-rc.23` in `.github/workflows/smithers-ci.yml`).
- Watch the pre-existing `Smithers CI` GitHub Actions `apply --check` drift on Ubuntu Node 24 shallow checkouts and re-apply cleanly once fixed in `smithers-ci@1.0.0-rc.24`.

## 3. Strict Docs, README & Factory Parity
- Verify `README.md` commands, layout, and measured replay notes match `package.json`, `packages/`, and `.smithers/` (no em dashes in public prose).
- Verify `.smithers/home.json` and `.smithers/factory.json` stay valid (`apiVersion: 1`, `contributes.triggers`).

## 4. Tests, Fuzzing, Benchmarks & Invariants
- Run all 4 baseline CI checks: `npm run test:math`, `npm run test:format`, `npm run test:cli`, and `npm run lint`.
- Run seeded fuzz & formal algebraic invariants (`npm run test:fuzz`) and benchmark smoke (`npm run bench -- --smoke`).
- Add algebraic/boundary unit tests for `packages/math`, `packages/format`, and `packages/cli` whenever behavior changes.

## 5. Graduated Deterministic Smithers Cloud Crons
The following recurring checks have already graduated into deterministic Smithers Cloud workflows in `.smithers/workflows/` (registered in `.smithers/factory.json`):
- **`gardening`** (`15 8 * * *` America/Los_Angeles + manual): Daily gardening verification (prompt check, unit/invariant tests for `math`, `format`, `cli`, and `scripts/lint.mjs`).
- **`deps-rebuild`** (`5 5 * * *` America/Los_Angeles + manual): Re-runs `smithers-ci apply --check` against the pinned `smithers-ci` version, checks npm registry for newer `smithers-ci` releases, and runs all unit/invariant tests and lint.

## 6. Report & Flag Blockers
End every gardening run with:
1. Exact pushed commit SHAs and test/lint results.
2. Any drift between `.smithers/WORKSPACE.smithers` and the latest `smithers-ci` release.
3. Major blockers clearly flagged for Will.
