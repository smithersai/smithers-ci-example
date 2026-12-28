#!/usr/bin/env bash
# Catch an exported tree or the wrong working directory before invoking npx.
set -eu
if [[ ! -f .github/workflows/ci.yml || ! -f packages/math/math.test.mjs ]]; then
  echo 'Run from the smithers-ci-example repository root.' >&2
  exit 1
fi
# In a linked worktree, .git is a file.
if [[ ! -d .git && ! -f .git ]]; then
  echo 'Replay needs a checkout with commit history. Use a clone instead of a source archive.' >&2
  exit 1
fi
exec npx --yes --package=smithers-ci@1.0.0-rc.23 smithers-ci apply --check
