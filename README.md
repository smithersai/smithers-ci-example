# smithers-ci-example

Live, zero-dependency multi-package example repository demonstrating **[Smithers CI](https://ci.smithers.sh)** — kernel-recorded incremental CI caching with zero stale passes.

## Repository layout

- `packages/math` — arithmetic & GCD helpers + property sweep tests
- `packages/format` — duration & byte formatters + exhaustive tests
- `packages/cli` — imports **both** `packages/math` and `packages/format`
- `scripts/lint.mjs` — scans all package files
- `.github/workflows/ci.yml` — standard GitHub Actions workflow (no custom globs, no build system migration)
- `.github/workflows/smithers-ci.yml` + `.smithers/WORKSPACE.smithers` — generated directly by `smithers-ci apply`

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

Notice that `packages/cli` automatically reruns whenever `packages/math` or `packages/format` changes — discovered purely from kernel-recorded file reads (`smthrs-observe`), with zero hand-maintained dependency lists.

## Documentation

Full docs and benchmarks live at **[ci.smithers.sh](https://ci.smithers.sh)**.
