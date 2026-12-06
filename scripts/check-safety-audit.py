#!/usr/bin/env python3
"""Enforce complete, up-to-date safety audit coverage in SAFETY.md.

Run from the repository root:

    python3 scripts/check-safety-audit.py              # exit 0 or 1
    python3 scripts/check-safety-audit.py --stats      # coverage and proof-tier summary
    python3 scripts/check-safety-audit.py --dump-json  # machine-readable scan output
    python3 scripts/check-safety-audit.py --summary    # the generated summary block
    python3 scripts/check-safety-audit.py --self-test  # embedded regression tests

What this linter enforces
-------------------------
1. Every executable source file outside the test files is lexically scanned
   (comments and string contents are blanked first): the three production
   packages, the lint script, the benchmark, the fuzzers, the Smithers Cloud
   workflows, the Uphill metric scripts and the Python verification tooling.
2. Every safety-relevant operation is extracted and grouped by
   `(file, top-level scope)` with an exact sorted operation-count signature
   such as `guard:2, loop:1, math-call:2, numeric:1`.
   * Production packages (`packages/`): value-semantics operations too
     (arithmetic, `Math.*` calls, numeric guards, rounding-sensitive `/`, `%`
     and `toFixed`, string coercion in template literals, branches, loops), so
     adding or removing a single one fails CI. Every export is audited, even
     with an empty signature (`pure`).
   * Tooling: boundary operations only (imports, file reads and writes,
     process spawns, exits, environment and argv reads, output, clocks,
     randomness, network, dynamic code, throws, parsing).
3. Every scanned `(file, scope)` must appear in `SAFETY.md` between
   `<!-- SAFETY_AUDIT_REGISTRY_START -->` and `<!-- SAFETY_AUDIT_REGISTRY_END -->`
   with:
     - an exactly matching operation signature,
     - no stale and no duplicate entries,
     - a `[ARG]` safety argument of at least 25 characters,
     - `[TEST]` evidence for every production scope,
     - proof tiers in the order `[FV]`, `[FUZZ]`, `[TEST]`, `[ARG]`,
     - links that exist on disk, `[FV]` links under `verify/`, `[FUZZ]` links
       under `fuzz/` or `test/`,
     - every code-quoted name after `[FV]` resolving to a Lean theorem in a
       linked file or to an SMT proof file in `verify/smt/proofs/`.
4. The summary block between `<!-- SAFETY_AUDIT_SUMMARY_START -->` and
   `<!-- SAFETY_AUDIT_SUMMARY_END -->` must equal the block this script
   generates, so no count in SAFETY.md can be stale or invented.
5. No tracked text file contains a credential-shaped string.
"""

from __future__ import annotations

import argparse
import collections
import json
import pathlib
import re
import sys
import tempfile
import unittest
from typing import Dict, List, Tuple

REPO_ROOT = pathlib.Path(__file__).resolve().parent.parent

REGISTRY_START = "<!-- SAFETY_AUDIT_REGISTRY_START -->"
REGISTRY_END = "<!-- SAFETY_AUDIT_REGISTRY_END -->"
SUMMARY_START = "<!-- SAFETY_AUDIT_SUMMARY_START -->"
SUMMARY_END = "<!-- SAFETY_AUDIT_SUMMARY_END -->"

PRODUCTION_GLOBS = ("packages/*/index.mjs",)
TOOLING_GLOBS = (
    "scripts/*.mjs",
    "bench/*.mjs",
    "fuzz/*.mjs",
    ".smithers/workflows/*.ts",
    ".agents/uphill/metrics/*.mjs",
    "scripts/*.py",
    "verify/smt/*.py",
)
MODULE_SCOPE = "<module>"
PURE = "pure"
MIN_ARGUMENT_CHARS = 25
TIERS = ("[FV]", "[FUZZ]", "[TEST]", "[ARG]")

JS_BOUNDARY_OPS: Tuple[Tuple[str, str], ...] = (
    ("import", r"^\s*import\b(?!\s*\()"),
    ("dynamic-code", r"\beval\s*\(|\bnew\s+Function\s*\(|\bimport\s*\("),
    ("fs-read", r"\b(?:readFileSync|readdirSync|existsSync|statSync)\s*\("),
    ("fs-write", r"\b(?:writeFileSync|appendFileSync|mkdirSync|rmSync|unlinkSync|mkdtempSync|copyFileSync|renameSync)\s*\("),
    ("spawn", r"\b(?:spawnSync|spawn|execFileSync|execSync|execFile)\s*\("),
    ("exit", r"\bprocess\.exit\s*\("),
    ("env", r"\bprocess\.env\b"),
    ("argv", r"\bprocess\.argv\b"),
    ("output", r"\bconsole\.(?:log|error|warn|info)\s*\(|\bprocess\.std(?:out|err)\.write\s*\("),
    ("clock", r"\bprocess\.hrtime\b|\bDate\.now\b|\bnew\s+Date\b|\bperformance\.now\b"),
    ("random", r"\bMath\.random\b"),
    ("net", r"\bfetch\s*\(|\bXMLHttpRequest\b|\bWebSocket\b"),
    ("throw", r"\bthrow\b"),
    ("parse", r"\bJSON\.parse\s*\("),
    ("shell-step", r"\brun\s*:"),
)
JS_VALUE_OPS: Tuple[Tuple[str, str], ...] = (
    ("arith", r"\s[+\-*]\s"),
    ("numeric", r"\.toFixed\s*\(|\s/\s|\s%\s"),
    ("math-call", r"\bMath\.\w+\s*\("),
    ("guard", r"\bNumber\.is(?:Finite|NaN|SafeInteger|Integer)\s*\("),
    ("coerce", r"\$\{"),
    ("branch", r"\bif\s*\("),
    ("loop", r"\b(?:while|for)\s*\("),
)
PY_OPS: Tuple[Tuple[str, str], ...] = (
    ("spawn", r"\bsubprocess\.\w+\s*\("),
    ("fs-read", r"\.read_text\s*\(|\bopen\s*\("),
    ("fs-write", r"\.write_text\s*\(|\.write\s*\(|\bshutil\.\w+\s*\(|\.unlink\s*\(|\.mkdir\s*\("),
    ("tempfile", r"\btempfile\.\w+\s*\("),
    ("exit", r"\bsys\.exit\s*\("),
    ("argv", r"\bargparse\.ArgumentParser\s*\(|\bsys\.argv\b"),
    ("output", r"\bprint\s*\("),
    ("net", r"\burllib\b|\bsocket\b|\brequests\b|\bhttp\.client\b"),
    ("dynamic-code", r"\beval\s*\(|\bexec\s*\(|\b__import__\s*\("),
    ("parse", r"\bjson\.loads\s*\("),
)

SECRET_PATTERNS: Tuple[Tuple[str, str], ...] = (
    ("GitHub token", r"\bgh[pousr]_[A-Za-z0-9]{30,}"),
    ("AWS access key", r"\bAKIA[0-9A-Z]{16}\b"),
    ("private key block", r"-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----"),
    ("API secret key", r"\bsk-[A-Za-z0-9_\-]{24,}"),
    ("Slack token", r"\bxox[baprs]-[A-Za-z0-9\-]{10,}"),
    ("npm token", r"\bnpm_[A-Za-z0-9]{36}\b"),
)
SECRET_SCAN_SKIP_DIRS = {".git", ".jj", "node_modules", ".lake", ".uphill", ".flows", "__pycache__"}


# ---------------------------------------------------------------------------
# Lexers: blank comments and string contents, keep line structure
# ---------------------------------------------------------------------------


def strip_js(src: str) -> str:
    """Blank comments and string contents. Template `${` ... `}` holes stay as code."""
    out: List[str] = []
    stack: List[str] = []  # "tpl" inside a template string, "hole" inside ${ }
    i = 0
    n = len(src)
    while i < n:
        c = src[i]
        nxt = src[i + 1] if i + 1 < n else ""
        in_template = bool(stack) and stack[-1] == "tpl"
        if in_template:
            if c == "\\":
                out.append("  ")
                i += 2
            elif c == "`":
                stack.pop()
                out.append("`")
                i += 1
            elif c == "$" and nxt == "{":
                stack.append("hole")
                out.append("${")
                i += 2
            else:
                out.append("\n" if c == "\n" else " ")
                i += 1
            continue
        if c == "/" and nxt == "/":
            while i < n and src[i] != "\n":
                out.append(" ")
                i += 1
        elif c == "/" and nxt == "*":
            while i < n and not (src[i] == "*" and i + 1 < n and src[i + 1] == "/"):
                out.append("\n" if src[i] == "\n" else " ")
                i += 1
            out.append("  ")
            i += 2
        elif c in "\"'":
            out.append(c)
            i += 1
            while i < n and src[i] != c and src[i] != "\n":
                if src[i] == "\\":
                    out.append(" ")
                    i += 1
                out.append(" ")
                i += 1
            out.append(c)
            i += 1
        elif c == "`":
            stack.append("tpl")
            out.append("`")
            i += 1
        elif c == "{" and stack:
            stack.append("brace")
            out.append(c)
            i += 1
        elif c == "}" and stack:
            stack.pop()
            out.append(c)
            i += 1
        else:
            out.append(c)
            i += 1
    return "".join(out)


def strip_py(src: str) -> str:
    out: List[str] = []
    i = 0
    n = len(src)
    while i < n:
        c = src[i]
        if c == "#":
            while i < n and src[i] != "\n":
                out.append(" ")
                i += 1
        elif c in "\"'":
            quote = src[i : i + 3] if src[i : i + 3] in ('"""', "'''") else c
            out.append(c)
            i += len(quote)
            while i < n and src[i : i + len(quote)] != quote:
                if src[i] == "\\":
                    out.append(" ")
                    i += 1
                out.append("\n" if i < n and src[i] == "\n" else " ")
                i += 1
            out.append(c)
            i += len(quote)
        else:
            out.append(c)
            i += 1
    return "".join(out)


# ---------------------------------------------------------------------------
# Scanner
# ---------------------------------------------------------------------------

JS_DECL = re.compile(
    r"^(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:function\*?|const|let|var|class)\s+(\w+)"
    r"|^export\s+(default)\b"
)
PY_DECL = re.compile(r"^(?:def|class)\s+(\w+)")


def scan_js(src: str, production: bool) -> Dict[str, collections.Counter]:
    code = strip_js(src)
    ops = JS_BOUNDARY_OPS + (JS_VALUE_OPS if production else ())
    compiled = [(name, re.compile(rx)) for name, rx in ops]
    scopes: Dict[str, collections.Counter] = {}
    current = MODULE_SCOPE
    depth = 0
    for line in code.split("\n"):
        if depth == 0:
            m = JS_DECL.match(line)
            current = (m.group(1) or m.group(2)) if m else MODULE_SCOPE
            # In tooling, a one-line `const x = ...;` is module-level state, not a scope.
            opens = sum(line.count(o) for o in "({[") - sum(line.count(c) for c in ")}]")
            if m and not production and opens <= 0 and not re.search(r"\bfunction\b|\bclass\b|=>", line):
                current = MODULE_SCOPE
            if m and production and line.startswith("export"):
                scopes.setdefault(current, collections.Counter())
        counter = scopes.setdefault(current, collections.Counter())
        for name, rx in compiled:
            hits = len(rx.findall(line))
            if hits:
                counter[name] += hits
        depth += sum(line.count(o) for o in "({[") - sum(line.count(c) for c in ")}]")
        depth = max(depth, 0)
    return scopes


def scan_py(src: str) -> Dict[str, collections.Counter]:
    code = strip_py(src)
    compiled = [(name, re.compile(rx)) for name, rx in PY_OPS]
    scopes: Dict[str, collections.Counter] = {}
    current = MODULE_SCOPE
    for line in code.split("\n"):
        if line and not line[0].isspace():
            m = PY_DECL.match(line)
            if m:
                current = m.group(1)
            elif not line.startswith((")", "]", "}")):
                current = MODULE_SCOPE
        counter = scopes.setdefault(current, collections.Counter())
        for name, rx in compiled:
            hits = len(rx.findall(line))
            if hits:
                counter[name] += hits
    return scopes


def signature(counter: collections.Counter) -> str:
    if not counter:
        return PURE
    return ", ".join(f"{name}:{count}" for name, count in sorted(counter.items()))


def scan_repo(root: pathlib.Path) -> Dict[Tuple[str, str], str]:
    """(file, scope) -> signature for every audited scope."""
    result: Dict[Tuple[str, str], str] = {}
    for production, globs in ((True, PRODUCTION_GLOBS), (False, TOOLING_GLOBS)):
        for pattern in globs:
            for path in sorted(root.glob(pattern)):
                rel = path.relative_to(root).as_posix()
                if rel.endswith(".test.mjs"):
                    continue
                src = path.read_text()
                scopes = scan_py(src) if rel.endswith(".py") else scan_js(src, production)
                for scope, counter in scopes.items():
                    if counter or (production and scope != MODULE_SCOPE):
                        result[(rel, scope)] = signature(counter)
    return result


def scanned_files(root: pathlib.Path) -> List[str]:
    files: List[str] = []
    for globs in (PRODUCTION_GLOBS, TOOLING_GLOBS):
        for pattern in globs:
            files += [p.relative_to(root).as_posix() for p in sorted(root.glob(pattern)) if not p.name.endswith(".test.mjs")]
    return files


# ---------------------------------------------------------------------------
# Registry
# ---------------------------------------------------------------------------

ROW = re.compile(r"^\|\s*`([^`]+)`\s*\|\s*`([^`]+)`\s*\|\s*`([^`]+)`\s*\|\s*(.*?)\s*\|\s*$")
LINK = re.compile(r"\]\(([^)#\s]+)(?:#[^)]*)?\)")
CODE_SPAN = re.compile(r"`([^`]+)`")


def block(text: str, start: str, end: str) -> str:
    if start not in text or end not in text:
        raise ValueError(f"SAFETY.md: markers {start} / {end} not found")
    return text.split(start, 1)[1].split(end, 1)[0]


def parse_registry(text: str) -> Tuple[List[Tuple[str, str, str, str]], List[str]]:
    rows: List[Tuple[str, str, str, str]] = []
    errors: List[str] = []
    for line in block(text, REGISTRY_START, REGISTRY_END).splitlines():
        line = line.strip()
        if not line.startswith("|") or line.startswith("| File") or set(line) <= set("|-: "):
            continue
        m = ROW.match(line)
        if not m:
            errors.append(f"SAFETY.md: malformed registry row: {line[:80]}")
            continue
        rows.append((m.group(1), m.group(2), m.group(3), m.group(4)))
    return rows, errors


def tier_segments(cell: str) -> Dict[str, str]:
    """Split a registry cell into the text following each tier tag."""
    positions = [(cell.find(t), t) for t in TIERS if t in cell]
    positions.sort()
    segments: Dict[str, str] = {}
    for idx, (pos, tag) in enumerate(positions):
        end = positions[idx + 1][0] if idx + 1 < len(positions) else len(cell)
        segments[tag] = cell[pos + len(tag) : end].strip(" *.;")
    return segments


def lean_theorems(path: pathlib.Path) -> set:
    return set(re.findall(r"^theorem\s+(\w+)", path.read_text(), re.M))


def check_row(root: pathlib.Path, file: str, scope: str, cell: str) -> List[str]:
    where = f"SAFETY.md [{file} :: {scope}]"
    errors: List[str] = []
    segments = tier_segments(cell)
    order = [t for t in sorted(TIERS, key=lambda t: cell.find(t)) if t in cell]
    if order != [t for t in TIERS if t in cell]:
        errors.append(f"{where}: proof tiers out of order, expected [FV] [FUZZ] [TEST] [ARG]")
    argument = re.sub(r"\[[^\]]*\]\([^)]*\)", "", segments.get("[ARG]", "")).strip()
    if "[ARG]" not in segments:
        errors.append(f"{where}: missing mandatory [ARG] safety argument")
    elif len(argument) < MIN_ARGUMENT_CHARS or re.search(r"\b(?:TODO|TBD|FIXME)\b", argument):
        errors.append(f"{where}: [ARG] must be a substantive argument of at least {MIN_ARGUMENT_CHARS} characters")
    if file.startswith("packages/") and "[TEST]" not in segments:
        errors.append(f"{where}: production scope needs [TEST] evidence")
    for tag, segment in segments.items():
        links = LINK.findall(segment)
        if tag != "[ARG]" and not links:
            errors.append(f"{where}: {tag} names no proof artifact")
        for link in links:
            if link.startswith(("http://", "https://")):
                continue
            if not (root / link).exists():
                errors.append(f"{where}: {tag} links to missing path {link}")
            elif tag == "[FV]" and not link.startswith("verify/"):
                errors.append(f"{where}: [FV] link {link} is not under verify/")
            elif tag == "[FUZZ]" and not link.startswith(("fuzz/", "test/")):
                errors.append(f"{where}: [FUZZ] link {link} is not under fuzz/ or test/")
    if "[FV]" in segments:
        known: set = set()
        for link in LINK.findall(segments["[FV]"]):
            path = root / link
            if path.is_file() and path.suffix == ".lean":
                known |= lean_theorems(path)
        proofs = root / "verify" / "smt" / "proofs"
        text_only = re.sub(r"\[[^\]]*\]\([^)]*\)", "", segments["[FV]"])
        for name in CODE_SPAN.findall(text_only):
            if name not in known and not (proofs / f"{name}.smt2").exists():
                errors.append(f"{where}: [FV] cites `{name}`, which is neither a theorem in a linked Lean file nor an SMT proof")
    return errors


def tier_counts(rows: List[Tuple[str, str, str, str]]) -> Dict[str, int]:
    return {tag: sum(1 for _f, _s, _sig, cell in rows if tag in cell) for tag in TIERS}


def render_summary(scan: Dict[Tuple[str, str], str], files: List[str], rows: List[Tuple[str, str, str, str]]) -> str:
    total_ops = 0
    for sig in scan.values():
        if sig != PURE:
            total_ops += sum(int(part.rsplit(":", 1)[1]) for part in sig.split(", "))
    production = sum(1 for (f, _s) in scan if f.startswith("packages/"))
    tiers = tier_counts(rows)
    n = len(scan)
    lines = [
        "| Metric | Audited and enforced count |",
        "| --- | ---: |",
        f"| Source files scanned | {len(files)} |",
        f"| Audited `(file, scope)` entries | {n} |",
        f"| Production scopes in `packages/` | {production} |",
        f"| Tracked safety-relevant operations | {total_ops} |",
        f"| Scopes backed by Tier 1 formal verification `[FV]` | {tiers['[FV]']} / {n} |",
        f"| Scopes backed by Tier 2 fuzzing `[FUZZ]` | {tiers['[FUZZ]']} / {n} |",
        f"| Scopes backed by Tier 3 deterministic tests `[TEST]` | {tiers['[TEST]']} / {n} |",
        f"| Scopes backed by Tier 4 safety argument `[ARG]` | {tiers['[ARG]']} / {n} |",
    ]
    return "\n".join(lines)


def scan_secrets(root: pathlib.Path) -> List[str]:
    errors: List[str] = []
    compiled = [(name, re.compile(rx)) for name, rx in SECRET_PATTERNS]
    for path in sorted(root.rglob("*")):
        if not path.is_file() or any(part in SECRET_SCAN_SKIP_DIRS for part in path.relative_to(root).parts):
            continue
        try:
            text = path.read_text()
        except (UnicodeDecodeError, OSError):
            continue
        for name, rx in compiled:
            if rx.search(text):
                errors.append(f"{path.relative_to(root).as_posix()}: contains a {name}-shaped string")
    return errors


def audit(root: pathlib.Path) -> Tuple[List[str], Dict[str, object]]:
    errors: List[str] = []
    scan = scan_repo(root)
    files = scanned_files(root)
    safety = root / "SAFETY.md"
    if not safety.exists():
        return ["SAFETY.md is missing"], {}
    text = safety.read_text()
    try:
        rows, row_errors = parse_registry(text)
        summary = block(text, SUMMARY_START, SUMMARY_END).strip()
    except ValueError as exc:
        return [str(exc)], {}
    errors += row_errors

    seen: Dict[Tuple[str, str], str] = {}
    for file, scope, sig, cell in rows:
        key = (file, scope)
        if key in seen:
            errors.append(f"SAFETY.md [{file} :: {scope}]: duplicate registry entry")
            continue
        seen[key] = sig
        if key not in scan:
            errors.append(f"SAFETY.md [{file} :: {scope}]: stale entry, no such audited scope in the source")
            continue
        if scan[key] != sig:
            errors.append(f"SAFETY.md [{file} :: {scope}]: operation drift, registry says `{sig}` but the source has `{scan[key]}`")
        errors += check_row(root, file, scope, cell)
    for (file, scope), sig in sorted(scan.items()):
        if (file, scope) not in seen:
            errors.append(f"{file} :: {scope}: unaudited scope with operations `{sig}`; add it to SAFETY.md")

    expected_summary = render_summary(scan, files, rows)
    if summary != expected_summary:
        errors.append("SAFETY.md: summary block is out of date; replace it with the output of --summary")
    errors += scan_secrets(root)

    stats = {
        "files_scanned": len(files),
        "audit_entries": len(scan),
        "registry_rows": len(rows),
        "tiers": tier_counts(rows),
        "drift": len(errors),
    }
    return errors, stats


# ---------------------------------------------------------------------------
# Self-test
# ---------------------------------------------------------------------------


class SelfTest(unittest.TestCase):
    ARG = "[ARG] The function is total on numbers and has no side effects at all."

    def make(self, source: str, rows: List[str], extra: Dict[str, str] | None = None) -> pathlib.Path:
        tmp = pathlib.Path(tempfile.mkdtemp())
        (tmp / "packages" / "m").mkdir(parents=True)
        (tmp / "packages" / "m" / "index.mjs").write_text(source)
        (tmp / "packages" / "m" / "m.test.mjs").write_text("// test\n")
        for rel, content in (extra or {}).items():
            (tmp / rel).parent.mkdir(parents=True, exist_ok=True)
            (tmp / rel).write_text(content)
        table = "\n".join(["| File | Scope | Operations | Proof |", "| --- | --- | --- | --- |", *rows])
        draft = f"{SUMMARY_START}\n{SUMMARY_END}\n{REGISTRY_START}\n{table}\n{REGISTRY_END}\n"
        (tmp / "SAFETY.md").write_text(draft)
        parsed, _ = parse_registry(draft)
        summary = render_summary(scan_repo(tmp), scanned_files(tmp), parsed)
        (tmp / "SAFETY.md").write_text(draft.replace(f"{SUMMARY_START}\n", f"{SUMMARY_START}\n{summary}\n"))
        return tmp

    def row(self, scope: str, sig: str, proof: str | None = None) -> str:
        proof = proof or f"[TEST] [m.test.mjs](packages/m/m.test.mjs) {self.ARG}"
        return f"| `packages/m/index.mjs` | `{scope}` | `{sig}` | {proof} |"

    SRC = "export const add = (a, b) => a + b;\n"

    def test_clean_registry_passes(self) -> None:
        errors, stats = audit(self.make(self.SRC, [self.row("add", "arith:1")]))
        self.assertEqual(errors, [])
        self.assertEqual(stats["audit_entries"], 1)

    def test_new_operation_in_existing_scope_fails(self) -> None:
        root = self.make("export const add = (a, b) => a + b + 1;\n", [self.row("add", "arith:1")])
        self.assertTrue(any("operation drift" in e for e in audit(root)[0]))

    def test_new_scope_fails(self) -> None:
        root = self.make(self.SRC + "export const now = () => Date.now();\n", [self.row("add", "arith:1")])
        self.assertTrue(any("unaudited scope" in e and "clock:1" in e for e in audit(root)[0]))

    def test_pure_export_must_be_registered(self) -> None:
        root = self.make(self.SRC + "export const id = (a) => a;\n", [self.row("add", "arith:1")])
        self.assertTrue(any("id: unaudited scope" in e and PURE in e for e in audit(root)[0]))

    def test_stale_and_duplicate_entries_fail(self) -> None:
        root = self.make(self.SRC, [self.row("add", "arith:1"), self.row("add", "arith:1"), self.row("gone", "arith:1")])
        errors = audit(root)[0]
        self.assertTrue(any("duplicate" in e for e in errors))
        self.assertTrue(any("stale" in e for e in errors))

    def test_missing_argument_test_and_path_fail(self) -> None:
        for proof, needle in (
            ("[TEST] [m.test.mjs](packages/m/m.test.mjs) [ARG] ok.", "substantive"),
            ("[TEST] [m.test.mjs](packages/m/m.test.mjs)", "missing mandatory [ARG]"),
            (self.ARG, "needs [TEST]"),
            (f"[TEST] [x](packages/m/nope.test.mjs) {self.ARG}", "missing path"),
            (f"[FV] [x](packages/m/m.test.mjs) [TEST] [m](packages/m/m.test.mjs) {self.ARG}", "not under verify/"),
            (f"{self.ARG} [TEST] [m](packages/m/m.test.mjs)", "out of order"),
        ):
            root = self.make(self.SRC, [self.row("add", "arith:1", proof)])
            self.assertTrue(any(needle in e for e in audit(root)[0]), needle)

    def test_formal_citation_must_resolve(self) -> None:
        lean = {"verify/lean/M.lean": "theorem add_comm (a b : Int) : a + b = b + a := by omega\n"}
        good = f"[FV] [M.lean](verify/lean/M.lean) `add_comm` [TEST] [m](packages/m/m.test.mjs) {self.ARG}"
        bad = good.replace("`add_comm`", "`add_assoc`")
        self.assertEqual(audit(self.make(self.SRC, [self.row("add", "arith:1", good)], lean))[0], [])
        self.assertTrue(any("add_assoc" in e for e in audit(self.make(self.SRC, [self.row("add", "arith:1", bad)], lean))[0]))

    def test_stale_summary_fails(self) -> None:
        root = self.make(self.SRC, [self.row("add", "arith:1")])
        text = (root / "SAFETY.md").read_text().replace("| Audited `(file, scope)` entries | 1 |", "| Audited `(file, scope)` entries | 9 |")
        (root / "SAFETY.md").write_text(text)
        self.assertTrue(any("summary block" in e for e in audit(root)[0]))

    def test_comments_and_strings_are_not_operations(self) -> None:
        src = 'export const f = (a) => {\n  // Date.now() + eval(x)\n  const s = "process.exit(1) + Math.random()";\n  return `${a}`;\n};\n'
        self.assertEqual(scan_repo(self.make(src, []))[("packages/m/index.mjs", "f")], "coerce:1")

    def test_secret_shaped_string_fails(self) -> None:
        token = "ghp_" + "A" * 36
        root = self.make(self.SRC, [self.row("add", "arith:1")], {"notes.txt": f"token {token}\n"})
        self.assertTrue(any("GitHub token" in e for e in audit(root)[0]))


def main() -> int:
    parser = argparse.ArgumentParser(description="Zero-drift safety audit linter for SAFETY.md")
    parser.add_argument("--stats", action="store_true")
    parser.add_argument("--dump-json", action="store_true")
    parser.add_argument("--summary", action="store_true")
    parser.add_argument("--self-test", action="store_true")
    args = parser.parse_args()

    if args.self_test:
        suite = unittest.defaultTestLoader.loadTestsFromTestCase(SelfTest)
        result = unittest.TextTestRunner(verbosity=1).run(suite)
        return 0 if result.wasSuccessful() else 1
    if args.dump_json:
        scan = scan_repo(REPO_ROOT)
        print(json.dumps([{"file": f, "scope": s, "signature": sig} for (f, s), sig in sorted(scan.items())], indent=2))
        return 0
    if args.summary:
        rows, _ = parse_registry((REPO_ROOT / "SAFETY.md").read_text())
        print(render_summary(scan_repo(REPO_ROOT), scanned_files(REPO_ROOT), rows))
        return 0

    errors, stats = audit(REPO_ROOT)
    if args.stats:
        print(json.dumps(stats, indent=2))
    for error in errors:
        print(f"ERROR {error}", file=sys.stderr)
    if errors:
        print(f"safety audit FAILED: {len(errors)} drift error(s)", file=sys.stderr)
        return 1
    tiers = stats["tiers"]
    print(
        f"safety audit passed: {stats['audit_entries']} audited scopes in {stats['files_scanned']} files, 0 drift "
        f"([FV] {tiers['[FV]']}, [FUZZ] {tiers['[FUZZ]']}, [TEST] {tiers['[TEST]']}, [ARG] {tiers['[ARG]']})"
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
