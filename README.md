# smithers-ci-example

Live, zero-dependency multi-package example repository demonstrating **[Smithers CI](https://ci.smithers.sh)** for kernel-recorded incremental CI caching with zero stale passes.

## Quickstart

Requires Node.js `>=22.19` (zero external runtime or dev dependencies).

```sh
# Run the 4 baseline replay test & lint targets
npm run test:math
npm run test:format
npm run test:cli
npm run lint

# Run 2,500+ seeded fuzz & algebraic formal invariant checks
npm run test:fuzz

# Run microbenchmarks (warmup + p50/p95/p99 + ops/sec)
npm run bench -- --smoke
npm run bench
```

## Repository layout

- `packages/math`: arithmetic & GCD helpers (`add`, `sub`, `mul`, `clamp`, `gcd`) + deterministic property sweep tests
- `packages/format`: duration, byte, and percentage formatters (`formatDuration`, `formatBytes`, `formatPercent`) + exhaustive tests
- `packages/cli`: imports **both** `packages/math` and `packages/format` (`summarize`, `banner`)
- `test/fuzz.test.mjs`: 2,500+ seeded property/fuzz and formal algebraic invariant checks across `math`, `format`, and `cli`
- `bench/run.mjs`: reproducible microbenchmark runner (warmup, p50/p95/p99, ops/sec, `--smoke`, `--json`)
- `scripts/lint.mjs`: scans all `packages/**/*.mjs` files
- `.github/workflows/ci.yml`: standard GitHub Actions workflow (no custom globs, no build system migration)
- `.github/workflows/smithers-ci.yml` + `.smithers/WORKSPACE.smithers`: generated directly by `smithers-ci apply`

## Verification, Fuzzing & Benchmarks

- **Algebraic & Formal Invariant Fuzzing (`npm run test:fuzz`):** Runs 2,500+ deterministic seeded cases (`FUZZ_SEED` override supported) checking ring axioms (commutativity, associativity, distributivity, additive inverse), `clamp` lattice bounds/idempotence/monotonicity, Euclidean `gcd` divisibility/homogeneity/coprimality, `format` grammar/parse-roundtrip/re-format idempotence/monotonicity, and `cli` composition and adversarial input handling.
- **Benchmarks (`npm run bench`):** Measures `math`, `format`, and `cli` batched throughput after warmup, reporting min/p50/p95/p99 latency and ops/sec. Use `npm run bench -- --smoke` for fast CI verification or `npm run bench -- --json` for machine-readable output.

## Replay with Smithers CI

This example uses Smithers CI `1.0.0-rc.23`. Run these commands from the repository root with Node.js 22.19 or newer. Replay requires a Linux host with working bubblewrap.

```sh
npx --yes --package=smithers-ci@1.0.0-rc.23 smithers-ci apply --check
npx --yes --package=smithers-ci@1.0.0-rc.23 smithers-ci replay --commits 4
```

After editing the original CI workflow, regenerate the example with `npx --yes --package=smithers-ci@1.0.0-rc.23 smithers-ci apply`.

## Measured replay (`smthrs-observe` + bubblewrap jail)

Historical output for the four commits below, measured on Linux x86_64:

```text
1.3× faster

baseline  ████████████████████████  53.3s
normal    ██████████████████▎       40.6s  1.3×

4 commits · 0 mismatches

what the steps read was recorded by smthrs-observe
the steps used 51.9s of CPU time as the baseline and 44.3s in normal mode (1.2× less)

commit   files  baseline    normal
5f985ee      2  pass 13.9s  pass 12.0s   # math edited → format reused
ffd70cf      2  pass 13.5s  pass 17.3s   # format edited → math reused
5d35416      1  pass 12.9s  pass  2.9s   # README only → 4/4 steps reused (4.4× faster)
776ec9b      2  pass 12.9s  pass  8.4s   # cli edited → math & format reused
```

Notice that `packages/cli` automatically reruns whenever `packages/math` or `packages/format` changes, discovered purely from kernel-recorded file reads (`smthrs-observe`) with zero hand-maintained dependency lists.

## Documentation

- [Architecture & Dependency Graph](docs/architecture.md)
- [Agent Operating Rules](AGENTS.md)
- [MIT License](LICENSE)
- Full Smithers CI docs and benchmarks live at **[ci.smithers.sh](https://ci.smithers.sh)**.
