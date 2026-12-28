import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

test("replay checks the checkout before running the pinned generator", t => {
  const cwd = mkdtempSync(join(tmpdir(), "example replay-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const script = fileURLToPath(new URL("../scripts/check-replay.sh", import.meta.url));
  writeFileSync(join(cwd, "npx"), '#!/bin/sh\necho "$@"\nexit 17\n', { mode: 0o700 });
  const run = () => spawnSync("/bin/bash", [script], { cwd, env: { PATH: cwd }, encoding: "utf8" });
  assert.match(run().stderr, /repository root/);
  for (const file of [".github/workflows/ci.yml", "packages/math/math.test.mjs"]) {
    mkdirSync(join(cwd, file, ".."), { recursive: true });
    writeFileSync(join(cwd, file), "");
  }
  const archive = run();
  assert.equal(archive.status, 1);
  assert.match(archive.stderr, /commit history/);
  assert.equal(archive.stdout, "");
  for (const linked of [true, false]) {
    const metadata = join(cwd, ".git");
    if (linked) writeFileSync(metadata, "gitdir: ../worktrees/example");
    else mkdirSync(metadata);
    const checkout = run();
    assert.equal(checkout.status, 17);
    assert.equal(checkout.stdout.trim(), "--yes --package=smithers-ci@1.0.0-rc.23 smithers-ci apply --check");
    rmSync(metadata, { recursive: true });
  }
});
