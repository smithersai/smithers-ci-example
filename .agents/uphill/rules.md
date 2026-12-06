# Rules

Uphill writes these rules from each metric's `description`. Write code that meets them. `uphill` scores each metric against its target, and `uphill --compare HEAD --compact` lists what a change made worse.

## Safety Audit

Zero-drift safety audit of every executable source file, package purity, and lint hygiene.

- Keep SAFETY.md in exact agreement with the scanned sources; register every new scope and operation with proof tiers.
- Never read the clock, randomness, the environment, or the file system in packages/*/index.mjs.
- Keep packages/**/*.mjs free of console.log( calls so npm run lint passes.
- Keep package.json free of dependencies, devDependencies, peerDependencies, and optionalDependencies.

## Formal Verification

Lean 4 kernel proofs and the fail-closed SMT-LIB2 suite with source pins.

- Never commit sorry, admit, axiom, or native_decide in verify/lean/**/*.lean; close every proof in the kernel.
- Add Lean 4 theorems in verify/lean/ for every new production function and replay invariant. At least 100.
- Add SMT-LIB2 theorems to verify/smt/run_smt_suite.py for new Float64 and integer invariants. At least 30.
- Pin every modelled production export, Lean definition, and generated CI file in verify/smt/model_pins.json. At least 30.
- Keep verify/smt/proofs/ and model_pins.json identical to the generator output; rerun --write and --update-pins after review.

## Tests, Fuzzing & Benchmarks

Deterministic tests, the seeded fuzz campaign, the Lean differential fuzzer, and the benchmark parity gate.

- Keep a colocated *.test.mjs file next to every packages/*/index.mjs.
- Exercise every export of packages/*/index.mjs in fuzz/campaign.mjs.
- Add differential, metamorphic, or havoc targets to fuzz/campaign.mjs for new behaviour. At least 10.
- Give every workload in bench/run.mjs a parity function checked with tolerance 0 before timing.

## Replay Parity & Documentation

Baseline CI replay steps, generated Smithers CI files, and public prose hygiene.

- Keep the four baseline replay steps intact in .github/workflows/ci.yml and matching package.json scripts.
- Never hand-edit .smithers/WORKSPACE.smithers, .smithers/ci/NOT-REPRODUCED.txt, or .github/workflows/smithers-ci.yml; regenerate with the pinned smithers-ci release.
- Do not use em dashes in README.md, SAFETY.md, docs/, or .smithers/home.json.
- Fix broken relative links in root Markdown files and docs/**/*.md.
