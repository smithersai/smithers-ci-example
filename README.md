# smithers-ci-example

Live, zero-dependency multi-package example repository demonstrating **[Smithers CI](https://ci.smithers.sh)** for kernel-recorded incremental CI caching with zero stale passes.

## Quickstart

Requires Node.js `>=22.19` (zero npm dependencies of any kind).

```sh
# Run the 4 baseline replay test & lint targets
npm run test:math
npm run test:format
npm run test:cli
npm run lint

# Seeded property suite and the fuzz campaign (differential, metamorphic, havoc, adversarial)
npm run test:fuzz
npm run fuzz
npm run fuzz -- --iterations 1000000 --seed 20261206

# Benchmarks behind a zero-tolerance parity gate
npm run bench -- --smoke
npm run bench
```

The formal verification gates need `python3`, `z3`, and Lean 4.35.0 (`lake`):

```sh
npm run verify:smt      # SMT-LIB2 suite, source pins, replay parity audit
npm run verify:lean     # Lean 4 kernel proofs, warnings are errors
npm run fuzz:lean       # Lean <-> JavaScript differential fuzz
npm run audit:safety    # SAFETY.md zero-drift linter
npm run check           # every gate, in order
```

## Repository layout

- `packages/math`: arithmetic & GCD helpers (`add`, `sub`, `mul`, `clamp`, `gcd`) + deterministic property sweep tests
- `packages/format`: duration, byte, and percentage formatters (`formatDuration`, `formatBytes`, `formatPercent`) + exhaustive tests
- `packages/cli`: imports **both** `packages/math` and `packages/format` (`summarize`, `banner`)
- `verify/lean`: Lean 4.35.0 models and proofs of the three packages and of the replay reuse graph, plus the `smithers-lean-ref` oracle
- `verify/smt`: fail-closed SMT-LIB2 suite (`run_smt_suite.py`, `proofs/`, `model_pins.json`)
- `fuzz/`: fuzz campaign, Lean differential fuzzer, and the BigInt reference implementations
- `test/fuzz.test.mjs`: 2,500+ seeded property checks across `math`, `format`, and `cli`
- `bench/run.mjs`: benchmark runner with parity and determinism gates
- `SAFETY.md` + `scripts/check-safety-audit.py`: safety audit registry and its zero-drift linter
- `scripts/lint.mjs`: scans all `packages/**/*.mjs` files
- `.agents/uphill/`: Uphill metrics, targets, and rules
- `.github/workflows/ci.yml`: standard GitHub Actions workflow (no custom globs, no build system migration)
- `.github/workflows/{verify,fuzz,uphill}.yml`: formal verification, fuzzing, and metrics workflows
- `.github/workflows/smithers-ci.yml` + `.smithers/WORKSPACE.smithers`: generated directly by `smithers-ci apply`

## Verification, Testing, Safety Audit & Benchmarks

Every number in this section was measured on 2026-12-06 in a 4-vCPU Linux x86_64 Cloudflare container with Node.js 26.5.0, Lean 4.35.0, and Z3 4.8.12. Rerun `npm run check` to reproduce the gates.

| Layer | Artifact | Measured result |
| --- | --- | --- |
| Lean 4 kernel proofs | [`verify/lean`](verify/lean) | 116 theorems in 7 modules, 0 `sorry`, 0 axioms declared, `lake build --wfail` clean; 56 headline theorems pass `#audit_proof` (standard axioms only); 20 build-time `#guard` checks |
| SMT-LIB2 (Z3) | [`verify/smt`](verify/smt) | 23 theorems `unsat`, 20 vacuity checks `sat`, 3 tightness witnesses `sat`; 11 theorems and 1 witness quantify over all of Float64 |
| Source pins | [`model_pins.json`](verify/smt/model_pins.json) | 25 pinned spans (10 JavaScript exports, 11 Lean declarations, 4 generated or baseline CI files); the 19-check self-test shows every guard fails closed |
| Lean <-> JavaScript differential | [`fuzz/lean_differential.mjs`](fuzz/lean_differential.mjs) | 20,000 seeded vectors plus every ratio n/1024 from -1 through 1 |
| Fuzz campaign | [`fuzz/campaign.mjs`](fuzz/campaign.mjs) | 7 targets, 7,000,000 vectors (seed 20261206), 0 failures; 140,000 vectors on every CI run |
| Unit and property tests | `packages/*/*.test.mjs`, [`test/fuzz.test.mjs`](test/fuzz.test.mjs) | 82 of 82 tests pass |
| Safety audit | [`SAFETY.md`](SAFETY.md) | 57 audited scopes in 17 files, 0 drift; 11 scopes with formal proofs, including the exact percentage grid, 57 with tests and a safety argument |
| Benchmark gates | [`bench/run.mjs`](bench/run.mjs) | 400,000 parity vectors, 0 mismatches at tolerance 0; 225 samples reproduced their checksum; an injected fault is rejected |
| Uphill | [`.agents/uphill`](.agents/uphill/uphill.yaml) | safety 100, verification 94, testing 97, replay 100 |

### What is proved

- **`gcd` is the greatest common divisor.** The Lean model of the production `while` loop equals `Nat.gcd` (`gcdLoop_eq_gcd`); divisibility, maximality, symmetry, sign invariance, and homogeneity follow. The loop variant and a bound on every intermediate value are proved in Lean and again in SMT.
- **`clamp` on every double.** Seven Float64 theorems cover NaN, infinities, subnormals, and signed zeros: the result is NaN exactly when an operand is NaN, otherwise it is bit-identical to one operand, inside ordered bounds, idempotent, and monotone. Inverted bounds return `lo`.
- **`formatDuration` never drifts more than 50 ms.** The Lean model reproduces the IEEE-754 division and `toFixed(1)` exactly. For every safe integer, `|100 * tenths - ms| <= 50` (`duration_drift`), the output is monotone, and it is at least `1.0s` from 1000 ms up. The proof margin is one bit.
- **`formatBytes` has a closed form.** Division by 1024 is exact, so the output is `floor((10n + 512) / 1024)` tenths of a kilobyte for every safe integer (`bytes_tenths_eq`).
- **Exactness windows.** Sums and differences of integers up to 2^52 and products of integers up to 94906265 stay inside the safe-integer range; the product bound is tight.
- **Replay reuse is sound.** The Lean replay model derives each target's read set from the import graph, proves the four reuse decisions of the measured replay below, and proves that a target that is not rerun would have produced the same result (`reuse_sound`). The SMT runner fails if the real imports, `ci.yml`, `package.json`, or the generated files disagree with the model.

Binary rounding is visible in the output and is part of the model: `formatDuration(1250)` is `"1.3s"`, but `formatDuration(1150)` is `"1.1s"`, because the double nearest to 1.15 lies below it.

### Bug found and fixed

`gcd` looped forever when an operand was `NaN` or infinite (`gcd(Infinity, 5)`, `gcd(NaN, 1)`, `gcd(undefined, 5)`): the remainder became `NaN`, and `NaN !== 0` never ends the loop. Non-finite operands now return `NaN`. A regression test and the `havoc_doubles` fuzz target cover it. See finding F1 in [`SAFETY.md`](SAFETY.md).

### Fuzz targets

| Target | Oracle |
| --- | --- |
| `math_bigint_differential` | BigInt arithmetic and a binary (Stein) GCD |
| `format_model_differential` | BigInt port of the Lean model, exact `toFixed` decoding, and the proved drift bounds |
| `percent_exact_differential` | exact decoding of the double `ratio * 100` |
| `havoc_doubles` | the Float64 laws from the SMT suite on random 64-bit patterns; termination of `gcd` |
| `adversarial_types` | every export returns or throws a `TypeError` on non-number operands; `banner` preserves arbitrary UTF-16 |
| `cli_composition` | BigInt reference for `summarize`, symmetry, composition |
| `gcd_metamorphic` | symmetry, `gcd(a + k*b, b)`, homogeneity, coprime quotients, a Bezout certificate |

### Benchmarks

`npm run bench` refuses to time anything until every operation of every workload matches the BigInt reference. Warm samples are taken in interleaved rounds with a rotating order; cold samples time the first call in a fresh Node.js process; every sample must reproduce the checksum recorded by the parity gate.

```text
smithers-ci-example Benchmarks (standard mode | node 26.5.0 | linux/x64)
parity gate: 400000 vectors against the BigInt reference, 0 mismatches (tolerance 0)
determinism gate: 225 samples reproduced their checksum, 0 mismatches
10 warmup + 60 interleaved warm samples and 5 cold-process probes per workload, batch 10000

Benchmark           median ms    p95 ms    p99 ms    IQR ms  stddev ms   cold ms       ops/sec
------------------  ---------  --------  --------  --------  ---------  --------  ------------
math_ops_batch          0.344     0.399     0.620     0.037      0.084     1.814   145,518,044
format_ops_batch        2.333     2.889     3.024     0.513      0.352     8.468    12,860,082
cli_ops_batch           0.865     1.137     1.270     0.272      0.167     6.690    23,118,715
```

## Replay with Smithers CI

This example uses Smithers CI `1.0.0-rc.23`. Run these commands from the repository root with Node.js 22.19 or newer. Replay requires a Linux host with working bubblewrap. Use a clone with commit history. A source archive lacks the repository metadata the generator needs. Run the preflight before replay. It checks the working directory and metadata, then runs the pinned generator in check mode. Expect `the generated files are up to date`.

```sh
bash scripts/check-replay.sh
npx --yes --package=smithers-ci@1.0.0-rc.23 smithers-ci replay --commits 4
```

After editing any file in `.github/workflows/`, regenerate the example with `npx --yes --package=smithers-ci@1.0.0-rc.23 smithers-ci apply`, then run `python3 verify/smt/run_smt_suite.py --update-pins`. Smithers CI reads every workflow: it now builds six targets (the four baseline steps and the two `fuzz.yml` steps) and leaves out the `verify.yml` and `uphill.yml` jobs, as `.smithers/ci/NOT-REPRODUCED.txt` records.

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
- [Safety Audit](SAFETY.md)
- [Agent Operating Rules](AGENTS.md)
- [MIT License](LICENSE)
- Full Smithers CI docs and benchmarks live at **[ci.smithers.sh](https://ci.smithers.sh)**.

## Tested behavior

The [CLI tests](packages/cli/cli.test.mjs) check that the summary adds fractional inputs before rounding and chooses the unit after cancellation. They also check that a negative total stays in milliseconds and that signed zero has no decimal suffix.

Run from the repository root.

```sh
node --test --test-concurrency=1 packages/cli/cli.test.mjs packages/format/format.test.mjs packages/math/math.test.mjs test/fuzz.test.mjs test/workspace.test.mjs
```

If you change a linked test, update this guide in the same change. [How Smithers checks changes](https://github.com/smithersai/action/blob/201f5da6e2334d60b13ad220f33c391a5403cbab/docs/impact.md)
