#!/usr/bin/env python3
"""Lean 4 proof hygiene: zero `sorry`, `admit`, `axiom` declarations and `native_decide`.

    python3 scripts/check-lean-hygiene.py           # exit 0 or 1
    python3 scripts/check-lean-hygiene.py --stats   # module, theorem and audit counts
    python3 scripts/check-lean-hygiene.py --json    # machine-readable report
    python3 scripts/check-lean-hygiene.py --self-test

Comments and string literals are blanked before matching, so prose that
mentions a forbidden word does not trip the check and a forbidden tactic cannot
hide from it. The kernel-level counterpart is `#audit_proof` in
`verify/lean/SmithersVerify/Audit.lean`, which fails `lake build` if a theorem
depends on a non-standard axiom.
"""

from __future__ import annotations

import argparse
import json
import pathlib
import re
import sys
from typing import Dict, List

ROOT = pathlib.Path(__file__).resolve().parent.parent
LEAN_DIR = ROOT / "verify" / "lean"
FORBIDDEN = (
    ("sorry", re.compile(r"\bsorry\b")),
    ("admit", re.compile(r"\badmit\b")),
    ("axiom", re.compile(r"^\s*(?:private\s+|protected\s+)?axiom\b", re.M)),
    ("native_decide", re.compile(r"\bnative_decide\b")),
    ("unsafe", re.compile(r"^\s*unsafe\s+(?:def|theorem)\b", re.M)),
)


def strip_lean(src: str) -> str:
    """Blank nested block comments, line comments and string literals; keep newlines."""
    out: List[str] = []
    depth = 0
    i = 0
    n = len(src)
    while i < n:
        two = src[i : i + 2]
        if two == "/-":
            depth += 1
            out.append("  ")
            i += 2
        elif depth and two == "-/":
            depth -= 1
            out.append("  ")
            i += 2
        elif depth:
            out.append("\n" if src[i] == "\n" else " ")
            i += 1
        elif two == "--":
            while i < n and src[i] != "\n":
                out.append(" ")
                i += 1
        elif src[i] == '"':
            out.append('"')
            i += 1
            while i < n and src[i] != '"':
                if src[i] == "\\":
                    out.append(" ")
                    i += 1
                out.append("\n" if i < n and src[i] == "\n" else " ")
                i += 1
            out.append('"')
            i += 1
        else:
            out.append(src[i])
            i += 1
    return "".join(out)


def analyse(src: str) -> Dict[str, object]:
    code = strip_lean(src)
    violations = []
    for name, rx in FORBIDDEN:
        for m in rx.finditer(code):
            violations.append(f"{name} at line {code.count(chr(10), 0, m.start()) + 1}")
    return {
        "violations": violations,
        "theorems": len(re.findall(r"^\s*(?:theorem|lemma)\s+\w", code, re.M)),
        "audits": len(re.findall(r"^#audit_proof\s+\S", code, re.M)),
        "guards": len(re.findall(r"^#guard\s", code, re.M)),
    }


def report() -> Dict[str, object]:
    files = []
    for path in sorted(LEAN_DIR.rglob("*.lean")):
        if ".lake" in path.parts:
            continue
        info = analyse(path.read_text())
        info["path"] = path.relative_to(ROOT).as_posix()
        files.append(info)
    return {
        "files": files,
        "modules": len(files),
        "theorems": sum(f["theorems"] for f in files),
        "audited_theorems": sum(f["audits"] for f in files),
        "guards": sum(f["guards"] for f in files),
        "violations": sum(len(f["violations"]) for f in files),
    }


def self_test() -> int:
    cases = (
        ("theorem t : True := by sorry\n", 1),
        ("theorem t : True := by\n  admit\n", 1),
        ("axiom bad : False\n", 1),
        ("theorem t : 1 = 1 := by native_decide\n", 1),
        ("-- sorry, this comment is fine\n/- admit /- nested sorry -/ axiom -/\ntheorem t : True := trivial\n", 0),
        ('def s : String := "sorry axiom native_decide"\n', 0),
        ("theorem a : True := trivial\ntheorem b : True := trivial\n", 0),
    )
    failed = 0
    for src, want in cases:
        got = len(analyse(src)["violations"])
        if got != want:
            failed += 1
            print(f"FAIL expected {want} violation(s), got {got}: {src!r}")
    assert analyse(cases[-1][0])["theorems"] == 2
    print(f"lean hygiene self-test: {len(cases) - failed}/{len(cases)} cases passed")
    return 1 if failed else 0


def main() -> int:
    parser = argparse.ArgumentParser(description="Lean 4 proof hygiene check")
    parser.add_argument("--stats", action="store_true")
    parser.add_argument("--json", action="store_true")
    parser.add_argument("--self-test", action="store_true")
    args = parser.parse_args()
    if args.self_test:
        return self_test()
    data = report()
    if args.json:
        print(json.dumps(data, indent=2))
        return 0 if data["violations"] == 0 else 1
    for f in data["files"]:
        for v in f["violations"]:
            print(f"ERROR {f['path']}: {v}", file=sys.stderr)
    summary = f"{data['modules']} Lean modules, {data['theorems']} theorems, {data['audited_theorems']} axiom-audited, {data['guards']} build-time guards, {data['violations']} violations"
    if data["violations"]:
        print(f"lean hygiene FAILED: {summary}", file=sys.stderr)
        return 1
    print(f"lean hygiene passed: {summary}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
