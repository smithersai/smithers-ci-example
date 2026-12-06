# Architecture

`smithers-ci-example` is a minimal, zero-dependency multi-package Node.js ESM repository designed to demonstrate kernel-recorded incremental CI caching with **[Smithers CI](https://ci.smithers.sh)** while maintaining complete verification coverage across unit sweeps, property/fuzz invariants, and microbenchmarks.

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

Notice that `.github/workflows/ci.yml` contains **no hand-maintained dependency lists or file globs**. When `Smithers CI` executes the four generated targets in `.smithers/WORKSPACE.smithers`, the `smthrs-observe` kernel recorder tracks the exact files opened by each Node.js process inside a per-job bubblewrap jail:

| Target | Command | Observed File Reads | Reuse Behavior |
| --- | --- | --- | --- |
| `ci.yml-ci-1` | `node --test packages/math/math.test.mjs` | `packages/math/*` | Reused when only `format`, `cli`, or docs change |
| `ci.yml-ci-2` | `node --test packages/format/format.test.mjs` | `packages/format/*` | Reused when only `math`, `cli`, or docs change |
| `ci.yml-ci-3` | `node --test packages/cli/cli.test.mjs` | `packages/cli/*`, `packages/math/index.mjs`, `packages/format/index.mjs` | Automatically reruns on `math`, `format`, or `cli` edits |
| `ci.yml-ci-4` | `node scripts/lint.mjs` | All `packages/**/*.mjs` | Reused on docs/README/bench/test-only edits |

## Generated CI Parity Flow

```text
  .github/workflows/ci.yml
            |
            v  (smithers-ci@1.0.0-rc.23 apply)
  +---------+-----------------------------------+
  |                                             |
  v                                             v
  .smithers/WORKSPACE.smithers     .github/workflows/smithers-ci.yml
  (4 observed S.Shell.Test steps)  (runs apply --check + smthrs ci '//...')
```

On every push and pull request, `.github/workflows/smithers-ci.yml` verifies `smithers-ci apply --check` before executing `smthrs ci '//...'` with isolated read-only PR cache tokens and read-write default-branch caching.

## Verification Layers

1. **Deterministic Replay Sweeps (`packages/*/*.test.mjs`):** Heavy deterministic loops over `math`, `format`, and `cli` that make cold-vs-warm replay speedups measurable during `smithers-ci replay --commits 4`.
2. **Seeded Fuzzing & Formal Algebraic Invariants (`test/fuzz.test.mjs`):** Over 2,500 seeded property and adversarial cases checking ring/lattice/Euclidean laws on `math` (commutativity, associativity, distributivity, cancellation, clamp bounds/idempotence/monotonicity, GCD divisibility/homogeneity/coprimality), grammar/roundtrip/idempotence/monotonicity on `format`, and composition/adversarial input safety on `cli`.
3. **Reproducible Throughput Benchmarks (`bench/run.mjs`):** Nanosecond-timed benchmarks with explicit warmup, p50/p95/p99 latency reporting, ops/sec throughput, and `--smoke` / `--json` modes.
4. **Static Lint & Factory Hygiene (`scripts/lint.mjs`, `.smithers/workflows/`):** Enforces clean `packages/**/*.mjs` sources and runs scheduled Smithers Cloud `gardening` and `deps-rebuild` workflows.
