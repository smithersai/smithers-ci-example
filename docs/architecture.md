# Architecture

`smithers-ci-example` is a minimal, zero-dependency multi-package Node.js ESM repository designed to demonstrate kernel-recorded incremental CI caching with **[Smithers CI](https://ci.smithers.sh)** while maintaining complete verification coverage across Lean 4 proofs, an SMT-LIB2 suite, unit sweeps, fuzzing, a safety audit, and gated benchmarks.

## Package Dependency Graph

```text
  packages/math/index.mjs        packages/format/index.mjs
   (add, sub, mul, clamp, gcd)    (formatDuration, formatBytes, formatPercent)
               \                     /
                \                   /
                 v                 v
                packages/cli/index.mjs
                 (summarize, banner)
                         |
                         v
       scripts/lint.mjs (scans all packages/**/*.mjs)
```

Notice that `.github/workflows/ci.yml` contains **no hand-maintained dependency lists or file globs**. When `Smithers CI` executes the generated targets in `.smithers/WORKSPACE.smithers`, the `smthrs-observe` kernel recorder tracks the exact files opened by each Node.js process inside a per-job bubblewrap jail:

| Target | Command | Observed File Reads | Reuse Behavior |
| --- | --- | --- | --- |
| `ci.yml-ci-1` | `node --test packages/math/math.test.mjs` | `packages/math/*` | Reused when only `format`, `cli`, or docs change |
| `ci.yml-ci-2` | `node --test packages/format/format.test.mjs` | `packages/format/*` | Reused when only `math`, `cli`, or docs change |
| `ci.yml-ci-3` | `node --test packages/cli/cli.test.mjs` | `packages/cli/*`, `packages/math/index.mjs`, `packages/format/index.mjs` | Automatically reruns on `math`, `format`, or `cli` edits |
| `ci.yml-ci-4` | `node scripts/lint.mjs` | All `packages/**/*.mjs` | Reused on docs/README/bench/test-only edits |
| `fuzz.yml-campaign-1` | `node --test test/fuzz.test.mjs` | `test/fuzz.test.mjs`, the three `index.mjs` files | Reruns on any package or property-suite edit |
| `fuzz.yml-campaign-2` | `node fuzz/campaign.mjs` | `fuzz/campaign.mjs`, `fuzz/reference.mjs`, the three `index.mjs` files | Reruns on any package or fuzzer edit |

These read sets are modelled in Lean ([`Replay.lean`](../verify/lean/SmithersVerify/Replay.lean)). The model proves each reuse decision in this table and that reuse is sound, and `verify/smt/run_smt_suite.py` fails when the real `import` statements differ from the model.

## Generated CI Parity Flow

```text
  .github/workflows/*.yml
            |
            v  (smithers-ci@1.0.0-rc.23 apply)
  +---------+-----------------------------------+
  |                                             |
  v                                             v
  .smithers/WORKSPACE.smithers     .github/workflows/smithers-ci.yml
  (6 observed S.Shell.Test steps)  (runs apply --check + smthrs ci '//...')
```

The generator reads every workflow. It turns the four `ci.yml` steps and the two `fuzz.yml` steps into targets and leaves out the `verify.yml` job (it installs Z3 with apt-get) and the `uphill.yml` job (it uses an action and may write to the pull request); `.smithers/ci/NOT-REPRODUCED.txt` records both. On every push and pull request, `.github/workflows/smithers-ci.yml` verifies `smithers-ci apply --check` before executing `smthrs ci '//...'` with isolated read-only PR cache tokens and read-write default-branch caching.

## Verification Layers

```text
  production JavaScript (packages/*/index.mjs)
     |            |               |                 |
     | pinned by  | modelled by   | run against     | scanned by
     v            v               v                 v
  model_pins   Lean 4 models   BigInt references  check-safety-audit.py
  .json        + SMT theorems  + Lean oracle      (SAFETY.md registry)
     |            |               |                 |
     +------------+-------+-------+-----------------+
                          v
          verify.yml, fuzz.yml, uphill.yml (fail closed)
```

1. **Lean 4 kernel proofs (`verify/lean`):** integer models of `math`, an exact IEEE-754 division and `toFixed(1)` model of `format`, the `cli` composition, and the replay reuse graph. Core Lean only, `lake build --wfail`, with `#audit_proof` rejecting any non-standard axiom.
2. **SMT-LIB2 suite (`verify/smt`):** one file per theorem with the negated claim asserted, a vacuity check per hypothesis set, and tightness witnesses. `model_pins.json` hashes every modelled source span, so an edit to a production function fails the suite until the model is reviewed.
3. **Differential oracles (`fuzz/`):** the Lean definitions run as a compiled oracle against production (`lean_differential.mjs`), and independent BigInt references back the fuzz campaign and the benchmark parity gate.
4. **Deterministic Replay Sweeps (`packages/*/*.test.mjs`):** heavy deterministic loops over `math`, `format`, and `cli` that make cold-vs-warm replay speedups measurable during `smithers-ci replay --commits 4`.
5. **Seeded property suite and fuzz campaign (`test/fuzz.test.mjs`, `fuzz/campaign.mjs`):** ring, lattice, and Euclidean laws; exact-rounding differentials; havoc over random 64-bit patterns; adversarial operand types.
6. **Safety audit (`SAFETY.md`, `scripts/check-safety-audit.py`):** an operation-count signature for every scope of every executable source file, each with proof tiers and a safety argument, checked for zero drift.
7. **Gated benchmarks (`bench/run.mjs`):** parity with the BigInt reference at tolerance 0 before timing, interleaved warm rounds, cold-process probes, and a checksum determinism gate.
8. **Uphill metrics (`.agents/uphill`):** scores and targets for the layers above on every push.
9. **Static Lint & Factory Hygiene (`scripts/lint.mjs`, `.smithers/workflows/`):** enforces clean `packages/**/*.mjs` sources and runs scheduled Smithers Cloud `gardening` and `deps-rebuild` workflows.
