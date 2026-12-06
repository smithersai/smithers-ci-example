#!/usr/bin/env python3
"""
smithers-ci-example standalone SMT-LIB2 verification suite.

Generates one self-contained, human-readable `.smt2` file per theorem into
`verify/smt/proofs/`, solves each with Z3, pins the production source text the
theorems model, and audits replay parity between `.github/workflows/ci.yml`,
`package.json`, `.smithers/WORKSPACE.smithers` and the Lean replay model.

Every theorem file asserts its hypotheses and the NEGATION of its claim, so the
expected answer is `unsat`: no counterexample exists. Every theorem with
hypotheses also gets a vacuity file in `proofs/vacuity/` that asserts only the
hypotheses; its expected answer is `sat`, which proves the hypotheses are not
contradictory. Witness files in `proofs/witness/` are expected `sat` and show
that a bound is tight.

Replay any proof by hand:
    z3 verify/smt/proofs/clamp_f64_within_bounds.smt2

Fail-closed behaviour
---------------------
* Model drift guard: the source text of every modelled JavaScript export, Lean
  definition and generated CI file is hashed and compared with
  `verify/smt/model_pins.json`. A changed span fails the suite until a human
  re-reviews the model and runs `--update-pins`. A missing or stale pin fails.
* Proof drift guard: the committed `.smt2` files must be byte-identical to what
  this script generates. Missing, extra or edited files fail.
* Any solver answer other than the expected one (including `unknown` and
  timeouts) fails.

Usage:
    python3 verify/smt/run_smt_suite.py              # full check (also: --check)
    python3 verify/smt/run_smt_suite.py --no-solve   # pins, proof drift, replay audit only
    python3 verify/smt/run_smt_suite.py --write      # regenerate proofs/
    python3 verify/smt/run_smt_suite.py --update-pins
    python3 verify/smt/run_smt_suite.py --self-test  # prove the guards fail closed
    python3 verify/smt/run_smt_suite.py --stats

Dependencies: Python 3 standard library and `z3` on PATH.
"""

from __future__ import annotations

import argparse
import concurrent.futures
import dataclasses
import hashlib
import json
import re
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from typing import Dict, List, Optional, Sequence, Tuple

HERE = Path(__file__).resolve().parent
REPO = HERE.parent.parent
PROOFS = HERE / "proofs"
PINS_FILE = HERE / "model_pins.json"

MATH = "packages/math/index.mjs"
FORMAT = "packages/format/index.mjs"
CLI = "packages/cli/index.mjs"
LEAN_MATH = "verify/lean/SmithersVerify/Math.lean"
LEAN_FORMAT = "verify/lean/SmithersVerify/Format.lean"
LEAN_REPLAY = "verify/lean/SmithersVerify/Replay.lean"
CI_YML = ".github/workflows/ci.yml"
SMITHERS_CI_YML = ".github/workflows/smithers-ci.yml"
WORKSPACE = ".smithers/WORKSPACE.smithers"
NOT_REPRODUCED = ".smithers/ci/NOT-REPRODUCED.txt"
PACKAGE_JSON = "package.json"

WHOLE_FILE = "<file>"

# ---------------------------------------------------------------------------
# Source extraction and pins
# ---------------------------------------------------------------------------


@dataclasses.dataclass(frozen=True)
class SourceRef:
    path: str
    symbol: str

    @property
    def key(self) -> str:
        return f"{self.path}::{self.symbol}"


def read_source(rel: str, root: Path = REPO) -> str:
    return (root / rel).read_text()


def extract_js_export(text: str, name: str, path: str) -> str:
    """Full text of `export const <name> = ...;` found by bracket matching."""
    m = re.search(r"^export const " + re.escape(name) + r"\b", text, re.M)
    if not m:
        raise LookupError(f"{path}: export `{name}` not found (model is stale)")
    depth = 0
    i = m.start()
    quote: Optional[str] = None
    while i < len(text):
        c = text[i]
        if quote:
            if c == "\\":
                i += 1
            elif c == quote:
                quote = None
        elif c in "\"'`":
            quote = c
        elif c in "({[":
            depth += 1
        elif c in ")}]":
            depth -= 1
        elif c == ";" and depth == 0:
            return text[m.start() : i + 1]
        i += 1
    raise LookupError(f"{path}: export `{name}` has no terminating `;`")


def extract_lean_decl(text: str, name: str, path: str) -> str:
    """Text of a Lean `def`/`theorem` from its keyword to the next blank line."""
    m = re.search(r"^(?:def|theorem) " + re.escape(name) + r"\b", text, re.M)
    if not m:
        raise LookupError(f"{path}: Lean declaration `{name}` not found (model is stale)")
    end = text.find("\n\n", m.start())
    return text[m.start() : end if end != -1 else len(text)]


def extract(ref: SourceRef, root: Path = REPO) -> str:
    text = read_source(ref.path, root)
    if ref.symbol == WHOLE_FILE:
        return text
    if ref.path.endswith(".lean"):
        return extract_lean_decl(text, ref.symbol, ref.path)
    return extract_js_export(text, ref.symbol, ref.path)


def span_hash(ref: SourceRef, root: Path = REPO) -> str:
    body = extract(ref, root)
    normalized = "\n".join(line.rstrip() for line in body.strip().splitlines())
    return hashlib.sha256(normalized.encode()).hexdigest()[:16]


# ---------------------------------------------------------------------------
# Theorems
# ---------------------------------------------------------------------------


@dataclasses.dataclass(frozen=True)
class Theorem:
    name: str
    logic: str
    summary: str
    pins: Tuple[SourceRef, ...]
    decls: Tuple[str, ...]
    hyps: Tuple[str, ...]
    claim: str
    prelude: str = ""


@dataclasses.dataclass(frozen=True)
class Witness:
    name: str
    logic: str
    summary: str
    pins: Tuple[SourceRef, ...]
    decls: Tuple[str, ...]
    asserts: Tuple[str, ...]


# Float64 model of the ECMA-262 operations used by packages/math/index.mjs.
# Math.min / Math.max return NaN if any operand is NaN and order -0 below +0;
# SMT-LIB leaves fp.min / fp.max unspecified on zeros of opposite sign, so both
# are defined here from comparisons.
F64_PRELUDE = """\
(define-sort F64 () (_ FloatingPoint 11 53))
(define-fun js_min ((a F64) (b F64)) F64
  (ite (or (fp.isNaN a) (fp.isNaN b)) (_ NaN 11 53)
  (ite (fp.lt a b) a
  (ite (fp.lt b a) b
  (ite (fp.isNegative a) a b)))))
(define-fun js_max ((a F64) (b F64)) F64
  (ite (or (fp.isNaN a) (fp.isNaN b)) (_ NaN 11 53)
  (ite (fp.gt a b) a
  (ite (fp.gt b a) b
  (ite (fp.isNegative a) b a)))))
; export const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
(define-fun clamp ((v F64) (lo F64) (hi F64)) F64 (js_max lo (js_min hi v)))
"""

ONE = "((_ to_fp 11 53) RNE 1.0)"
PZERO = "(_ +zero 11 53)"


def f64(*names: str) -> Tuple[str, ...]:
    return tuple(f"(declare-const {n} F64)" for n in names)


def ints(*names: str) -> Tuple[str, ...]:
    return tuple(f"(declare-const {n} Int)" for n in names)


def no_nan(*names: str) -> Tuple[str, ...]:
    return tuple(f"(not (fp.isNaN {n}))" for n in names)


P_ADD = SourceRef(MATH, "add")
P_SUB = SourceRef(MATH, "sub")
P_MUL = SourceRef(MATH, "mul")
P_CLAMP = SourceRef(MATH, "clamp")
P_GCD = SourceRef(MATH, "gcd")
P_DURATION = SourceRef(FORMAT, "formatDuration")
P_BYTES = SourceRef(FORMAT, "formatBytes")
P_PERCENT = SourceRef(FORMAT, "formatPercent")
P_SUMMARIZE = SourceRef(CLI, "summarize")
P_BANNER = SourceRef(CLI, "banner")
L_CLAMP = SourceRef(LEAN_MATH, "clamp")
L_GCDLOOP = SourceRef(LEAN_MATH, "gcdLoop")
L_MUL_SAFE = SourceRef(LEAN_MATH, "mul_safe")
L_RNE = SourceRef(LEAN_FORMAT, "rne")
L_FDIV = SourceRef(LEAN_FORMAT, "fdiv")
L_TOFIXED = SourceRef(LEAN_FORMAT, "toFixed1")
L_DRIFT = SourceRef(LEAN_FORMAT, "duration_drift")
L_DRIFT_KEY = SourceRef(LEAN_FORMAT, "drift_key")
L_BYTES_EQ = SourceRef(LEAN_FORMAT, "bytes_tenths_eq")
L_IMPORTS = SourceRef(LEAN_REPLAY, "imports")
L_ENTRY = SourceRef(LEAN_REPLAY, "entry")

MAX_SAFE = 9007199254740991
SQRT_SAFE = 94906265

DRIFT = "(and (<= (* 100 {n}) (+ {a} 50)) (<= {a} (+ (* 100 {n}) 50)))"

THEOREMS: List[Theorem] = [
    # ---- clamp over all of Float64 -------------------------------------
    Theorem(
        "clamp_f64_within_bounds", "QF_FP",
        "With ordered, non-NaN bounds, clamp(v, lo, hi) lies in [lo, hi] for every non-NaN double v.",
        (P_CLAMP,), f64("v", "lo", "hi"), no_nan("v", "lo", "hi") + ("(fp.leq lo hi)",),
        "(and (fp.leq lo (clamp v lo hi)) (fp.leq (clamp v lo hi) hi))", F64_PRELUDE),
    Theorem(
        "clamp_f64_idempotent", "QF_FP",
        "clamp is idempotent bit-for-bit on every triple of doubles, NaN, infinities and signed zeros included.",
        (P_CLAMP,), f64("v", "lo", "hi"), (),
        "(= (clamp (clamp v lo hi) lo hi) (clamp v lo hi))", F64_PRELUDE),
    Theorem(
        "clamp_f64_monotone", "QF_FP",
        "clamp is monotone in v for every pair of non-NaN bounds, ordered or inverted.",
        (P_CLAMP,), f64("u", "v", "lo", "hi"), no_nan("u", "v", "lo", "hi") + ("(fp.leq u v)",),
        "(fp.leq (clamp u lo hi) (clamp v lo hi))", F64_PRELUDE),
    Theorem(
        "clamp_f64_interior_identity", "QF_FP",
        "A value already inside [lo, hi] is returned numerically unchanged.",
        (P_CLAMP,), f64("v", "lo", "hi"), ("(fp.leq lo v)", "(fp.leq v hi)"),
        "(fp.eq (clamp v lo hi) v)", F64_PRELUDE),
    Theorem(
        "clamp_f64_nan_iff_operand_nan", "QF_FP",
        "clamp returns NaN exactly when one of its three operands is NaN: it never invents or swallows NaN.",
        (P_CLAMP,), f64("v", "lo", "hi"), (),
        "(= (fp.isNaN (clamp v lo hi)) (or (fp.isNaN v) (fp.isNaN lo) (fp.isNaN hi)))", F64_PRELUDE),
    Theorem(
        "clamp_f64_inverted_bounds_return_lo", "QF_FP",
        "With inverted bounds (lo > hi) the production expression returns lo bit-for-bit for every non-NaN v.",
        (P_CLAMP, L_CLAMP), f64("v", "lo", "hi"), no_nan("v") + ("(fp.gt lo hi)",),
        "(= (clamp v lo hi) lo)", F64_PRELUDE),
    Theorem(
        "clamp_f64_selects_operand", "QF_FP",
        "Without NaN, the result is bit-identical to one of the three operands: clamp never fabricates a value.",
        (P_CLAMP,), f64("v", "lo", "hi"), no_nan("v", "lo", "hi"),
        "(or (= (clamp v lo hi) v) (= (clamp v lo hi) lo) (= (clamp v lo hi) hi))", F64_PRELUDE),
    # ---- add / sub / mul over all of Float64 ---------------------------
    Theorem(
        "sub_f64_is_add_of_negation", "QF_FP",
        "a - b and a + (-b) are bit-identical for every pair of doubles.",
        (P_SUB, P_ADD), f64("a", "b"), (),
        "(= (fp.sub RNE a b) (fp.add RNE a (fp.neg b)))", F64_PRELUDE),
    Theorem(
        "sub_f64_self_is_positive_zero", "QF_FP",
        "sub(a, a) is +0 for every finite double.",
        (P_SUB,), f64("a"), no_nan("a") + ("(not (fp.isInfinite a))",),
        f"(= (fp.sub RNE a a) {PZERO})", F64_PRELUDE),
    Theorem(
        "add_f64_zero_identity", "QF_FP",
        "add(a, 0) is numerically a for every non-NaN double.",
        (P_ADD,), f64("a"), no_nan("a"),
        f"(fp.eq (fp.add RNE a {PZERO}) a)", F64_PRELUDE),
    Theorem(
        "mul_f64_one_identity", "QF_FP",
        "mul(a, 1) is bit-identical to a for every non-NaN double.",
        (P_MUL,), f64("a"), no_nan("a"),
        f"(= (fp.mul RNE a {ONE}) a)", F64_PRELUDE),
    # ---- integer model: exactness windows and the Euclidean loop -------
    Theorem(
        "mul_int_safe_product_bound", "QF_NIA",
        "Integers of magnitude at most 94906265 = floor(sqrt(2^53 - 1)) have a product inside the safe-integer range, so double multiplication is exact there.",
        (P_MUL, L_MUL_SAFE), ints("a", "b"),
        (f"(<= (- {SQRT_SAFE}) a)", f"(<= a {SQRT_SAFE})", f"(<= (- {SQRT_SAFE}) b)", f"(<= b {SQRT_SAFE})"),
        f"(and (<= (- {MAX_SAFE}) (* a b)) (<= (* a b) {MAX_SAFE}))"),
    Theorem(
        "gcd_loop_variant_decreases", "QF_NIA",
        "One iteration of `y = x % y` strictly decreases the non-negative loop variable, so the loop terminates.",
        (P_GCD, L_GCDLOOP), ints("x", "y"), ("(>= x 0)", "(> y 0)"),
        "(and (<= 0 (mod x y)) (< (mod x y) y))"),
    Theorem(
        "gcd_loop_state_bounded", "QF_NIA",
        "One iteration never grows the state: max(y, x % y) <= max(x, y). Safe-integer inputs keep every intermediate value safe.",
        (P_GCD, L_GCDLOOP), ints("x", "y"), ("(>= x 0)", "(> y 0)"),
        "(<= (ite (>= y (mod x y)) y (mod x y)) (ite (>= x y) x y))"),
    Theorem(
        "gcd_step_preserves_common_divisors", "QF_NIA",
        "If d divides x and y, it divides the remainder r = x - q*y the loop keeps (explicit cofactor k1 - q*k2).",
        (P_GCD, L_GCDLOOP), ints("d", "k1", "k2", "q", "r", "x", "y"),
        ("(= x (* d k1))", "(= y (* d k2))", "(= x (+ (* q y) r))"),
        "(= r (* d (- k1 (* q k2))))"),
    Theorem(
        "gcd_step_reflects_common_divisors", "QF_NIA",
        "If d divides y and the remainder r, it divides x = q*y + r (explicit cofactor q*k2 + k3): the step loses no common divisor.",
        (P_GCD, L_GCDLOOP), ints("d", "k2", "k3", "q", "r", "x", "y"),
        ("(= y (* d k2))", "(= r (* d k3))", "(= x (+ (* q y) r))"),
        "(= x (* d (+ (* q k2) k3)))"),
    # ---- format: consequences of the Lean drift bound and closed form ---
    Theorem(
        "format_duration_drift_key", "QF_NIA",
        "Arithmetic core of the Lean drift theorem: with P = 2^shift >= 512, a significand m within half a unit of a*P/1000 and n = floor((20m + P) / 2P), the printed tenths satisfy |100n - a| <= 50.",
        (P_DURATION, L_DRIFT_KEY, L_RNE, L_FDIV, L_TOFIXED), ints("P", "a", "n", "m"),
        ("(>= P 512)", "(>= a 0)", "(>= n 0)", "(>= m 0)",
         "(<= (* 1000 m) (+ (* a P) 500))", "(<= (* a P) (+ (* 1000 m) 500))",
         "(<= (* 2 P n) (+ (* 20 m) P))", "(< (+ (* 20 m) P) (+ (* 2 P n) (* 2 P)))"),
        DRIFT.format(n="n", a="a")),
    Theorem(
        "format_duration_drift_implies_monotone", "QF_LIA",
        "Any two outputs that satisfy the drift bound are ordered like their inputs: formatDuration is monotone above one second.",
        (P_DURATION, L_DRIFT), ints("a", "b", "n", "k"),
        ("(>= a 0)", "(<= a b)", DRIFT.format(n="n", a="a"), DRIFT.format(n="k", a="b"), "(not (= a b))"),
        "(<= n k)"),
    Theorem(
        "format_duration_unit_switch_continuous", "QF_LIA",
        "From 1000 ms up the drift bound forces at least 10 tenths: the switch from milliseconds to seconds never prints 0.9s.",
        (P_DURATION, L_DRIFT), ints("a", "n"),
        ("(>= a 1000)", DRIFT.format(n="n", a="a")),
        "(>= n 10)"),
    Theorem(
        "format_bytes_closed_form_drift", "QF_LIA",
        "The closed form n = floor((10a + 512) / 1024) proved in Lean is within half a tenth of a kilobyte: |1024n - 10a| <= 512.",
        (P_BYTES, L_BYTES_EQ), ints("a", "n"),
        ("(>= a 0)", "(= n (div (+ (* 10 a) 512) 1024))"),
        "(and (<= (- (* 1024 n) (* 10 a)) 512) (< (- (* 10 a) (* 1024 n)) 512))"),
    Theorem(
        "format_bytes_closed_form_monotone", "QF_LIA",
        "The closed form is monotone: more bytes never print fewer kilobytes.",
        (P_BYTES, L_BYTES_EQ), ints("a", "b"),
        ("(>= a 0)", "(<= a b)"),
        "(<= (div (+ (* 10 a) 512) 1024) (div (+ (* 10 b) 512) 1024))"),
    Theorem(
        "format_bytes_unit_switch_continuous", "QF_LIA",
        "From 1024 bytes up the closed form is at least 10 tenths: the switch from B to KB never prints 0.9 KB.",
        (P_BYTES, L_BYTES_EQ), ints("a",),
        ("(>= a 1024)",),
        "(>= (div (+ (* 10 a) 512) 1024) 10)"),
    Theorem(
        "summarize_total_within_safe_range", "QF_LIA",
        "cli.summarize adds two operands of magnitude at most 2^52 without leaving the safe-integer range, so the sum handed to formatDuration is exact.",
        (P_SUMMARIZE, P_ADD), ints("a", "b"),
        ("(<= (- 4503599627370495) a)", "(<= a 4503599627370495)", "(<= (- 4503599627370495) b)", "(<= b 4503599627370495)"),
        f"(and (<= (- {MAX_SAFE}) (+ a b)) (<= (+ a b) {MAX_SAFE}))"),
]

WITNESSES: List[Witness] = [
    Witness(
        "mul_int_safe_product_bound_is_tight", "QF_NIA",
        "One past the bound, 94906266 * 94906266 leaves the safe-integer range: the window of mul_int_safe_product_bound cannot be widened.",
        (P_MUL,), ints("a", "b"),
        (f"(= a {SQRT_SAFE + 1})", f"(= b {SQRT_SAFE + 1})", f"(> (* a b) {MAX_SAFE})")),
    Witness(
        "clamp_f64_interior_identity_signed_zero", "QF_FP",
        "Interior identity is numeric, not bitwise: clamp(-0, +0, +0) returns +0. This is why clamp_f64_interior_identity uses fp.eq.",
        (P_CLAMP,), f64("v", "lo", "hi"),
        ("(fp.leq lo v)", "(fp.leq v hi)", "(not (= (clamp v lo hi) v))")),
    Witness(
        "format_duration_tie_admits_both_digits", "QF_LIA",
        "At a decimal tie (a = 100k + 50) the drift bound admits both neighbouring digits; binary rounding of a / 1000 decides, which is why the Lean model works on the exact double.",
        (P_DURATION, L_DRIFT), ints("a", "n", "k"),
        ("(= a 1150)", DRIFT.format(n="n", a="a"), DRIFT.format(n="k", a="a"), "(not (= n k))")),
]

EXTRA_PINS: Tuple[SourceRef, ...] = (
    P_PERCENT, P_BANNER, L_IMPORTS, L_ENTRY,
    SourceRef(CI_YML, WHOLE_FILE), SourceRef(SMITHERS_CI_YML, WHOLE_FILE),
    SourceRef(WORKSPACE, WHOLE_FILE), SourceRef(NOT_REPRODUCED, WHOLE_FILE),
)


def all_refs() -> List[SourceRef]:
    refs: Dict[str, SourceRef] = {}
    for t in THEOREMS:
        for r in t.pins:
            refs[r.key] = r
    for w in WITNESSES:
        for r in w.pins:
            refs[r.key] = r
    for r in EXTRA_PINS:
        refs[r.key] = r
    return [refs[k] for k in sorted(refs)]


# ---------------------------------------------------------------------------
# SMT-LIB2 rendering
# ---------------------------------------------------------------------------


def header(name: str, kind: str, summary: str, pins: Sequence[SourceRef], expect: str) -> List[str]:
    lines = [f"; {name} ({kind})", f"; {summary}", ";"]
    lines += [f"; models: {r.key}" for r in pins]
    lines += [f"; expected: {expect}", "; generated by verify/smt/run_smt_suite.py --write; do not edit"]
    return lines


def render_theorem(t: Theorem) -> str:
    lines = header(t.name, "theorem", t.summary, t.pins, "unsat (no counterexample)")
    lines.append(f"(set-logic {t.logic})")
    if t.prelude:
        lines.append(t.prelude.rstrip())
    lines += list(t.decls)
    lines += [f"(assert {h})" for h in t.hyps]
    lines += [f"(assert (not {t.claim}))", "(check-sat)", ""]
    return "\n".join(lines)


def render_vacuity(t: Theorem) -> str:
    lines = header(t.name, "vacuity check", "The hypotheses of the theorem are satisfiable.", t.pins, "sat (hypotheses are consistent)")
    lines.append(f"(set-logic {t.logic})")
    if t.prelude:
        lines.append(t.prelude.rstrip())
    lines += list(t.decls)
    lines += [f"(assert {h})" for h in t.hyps]
    lines += ["(check-sat)", ""]
    return "\n".join(lines)


def render_witness(w: Witness) -> str:
    lines = header(w.name, "witness", w.summary, w.pins, "sat (a witness exists)")
    lines.append(f"(set-logic {w.logic})")
    if w.logic == "QF_FP":
        lines.append(F64_PRELUDE.rstrip())
    lines += list(w.decls)
    lines += [f"(assert {a})" for a in w.asserts]
    lines += ["(check-sat)", ""]
    return "\n".join(lines)


def generate() -> Dict[str, Tuple[str, str]]:
    """Relative path under proofs/ -> (text, expected answer)."""
    files: Dict[str, Tuple[str, str]] = {}
    for t in THEOREMS:
        files[f"{t.name}.smt2"] = (render_theorem(t), "unsat")
        if t.hyps:
            files[f"vacuity/{t.name}.smt2"] = (render_vacuity(t), "sat")
    for w in WITNESSES:
        files[f"witness/{w.name}.smt2"] = (render_witness(w), "sat")
    return files


# ---------------------------------------------------------------------------
# Guards
# ---------------------------------------------------------------------------


def check_pins(root: Path = REPO, pins_file: Path = PINS_FILE) -> List[str]:
    errors: List[str] = []
    if not pins_file.exists():
        return [f"{pins_file.name} is missing; only --update-pins creates it"]
    pinned = json.loads(pins_file.read_text())
    wanted = {r.key: r for r in all_refs()}
    for key, ref in wanted.items():
        try:
            actual = span_hash(ref, root)
        except (LookupError, OSError) as exc:
            errors.append(f"pin {key}: {exc}")
            continue
        if key not in pinned:
            errors.append(f"pin {key}: not pinned (run --update-pins after reviewing the model)")
        elif pinned[key] != actual:
            errors.append(f"pin {key}: source drift, pinned {pinned[key]} but source hashes to {actual}; re-review the model, then --update-pins")
    for key in sorted(set(pinned) - set(wanted)):
        errors.append(f"pin {key}: stale entry with no theorem or audit behind it")
    return errors


def check_proof_files(proofs: Path = PROOFS) -> List[str]:
    errors: List[str] = []
    files = generate()
    for rel, (text, _expect) in files.items():
        path = proofs / rel
        if not path.exists():
            errors.append(f"proofs/{rel}: missing (run --write)")
        elif path.read_text() != text:
            errors.append(f"proofs/{rel}: differs from the generated text (run --write)")
    on_disk = {str(p.relative_to(proofs)) for p in proofs.rglob("*.smt2")} if proofs.exists() else set()
    for rel in sorted(on_disk - set(files)):
        errors.append(f"proofs/{rel}: not generated by this suite (delete it or add its theorem)")
    return errors


BASELINE_STEPS = [
    ("Test math package", "node --test packages/math/math.test.mjs", "test:math"),
    ("Test format package", "node --test packages/format/format.test.mjs", "test:format"),
    ("Test cli package", "node --test packages/cli/cli.test.mjs", "test:cli"),
    ("Lint sources", "node scripts/lint.mjs", "lint"),
]
# Steps of the other workflows that smithers-ci turns into targets after the baseline four.
EXTRA_TARGETS = [
    ("fuzz.yml-campaign-1", "node --test test/fuzz.test.mjs", ".github/workflows/fuzz.yml"),
    ("fuzz.yml-campaign-2", "node fuzz/campaign.mjs", ".github/workflows/fuzz.yml"),
]
PINNED_RELEASE = "1.0.0-rc.23"

# Lean `File` constructor -> repository path.
REPLAY_FILES = {
    "mathIndex": "packages/math/index.mjs",
    "mathTest": "packages/math/math.test.mjs",
    "formatIndex": "packages/format/index.mjs",
    "formatTest": "packages/format/format.test.mjs",
    "cliIndex": "packages/cli/index.mjs",
    "cliTest": "packages/cli/cli.test.mjs",
    "lintScript": "scripts/lint.mjs",
    "readme": "README.md",
    "benchRun": "bench/run.mjs",
    "fuzzTest": "test/fuzz.test.mjs",
    "fuzzCampaign": "fuzz/campaign.mjs",
    "fuzzReference": "fuzz/reference.mjs",
}
NONDETERMINISM = re.compile(r"Math\.random|Date\.now|new Date|process\.|performance\.|require\(|import\(|from \"node:|globalThis|fetch\(")


def repo_imports(rel: str, root: Path) -> List[str]:
    """Repository-relative paths of the static relative imports of a JavaScript file, in source order."""
    text = (root / rel).read_text()
    found: List[str] = []
    for m in re.finditer(r"^import\s[^;]*?from\s+\"(\.[^\"]+)\";", text, re.M | re.S):
        parts: List[str] = []
        for seg in (Path(rel).parent / m.group(1)).parts:
            if seg == "..":
                parts.pop()
            elif seg != ".":
                parts.append(seg)
        found.append("/".join(parts))
    return found


def lean_table(text: str, fn: str, path: str) -> Dict[str, List[str]]:
    body = extract_lean_decl(text, fn, path)
    table: Dict[str, List[str]] = {}
    for m in re.finditer(r"^\s*\|\s*\.(\w+)\s*=>\s*\[([^\]]*)\]", body, re.M):
        table[m.group(1)] = [x.strip().lstrip(".") for x in m.group(2).split(",") if x.strip()]
    return table


def check_replay(root: Path = REPO) -> List[str]:
    """Replay parity: ci.yml, package.json, WORKSPACE.smithers and the Lean replay model agree."""
    errors: List[str] = []
    ci = (root / CI_YML).read_text()
    steps = re.findall(r"^\s+- name: (.+)\n\s+run: (.+)$", ci, re.M)
    want = [(n, c) for n, c, _ in BASELINE_STEPS]
    if steps != want:
        errors.append(f"{CI_YML}: run steps {steps} differ from the four baseline replay steps {want}")

    scripts = json.loads((root / PACKAGE_JSON).read_text()).get("scripts", {})
    for _name, command, script in BASELINE_STEPS:
        if scripts.get(script) != command:
            errors.append(f"{PACKAGE_JSON}: script `{script}` is {scripts.get(script)!r}, ci.yml runs {command!r}")

    ws = (root / WORKSPACE).read_text()
    commands = [c for _n, c, _s in BASELINE_STEPS] + [c for _l, c, _w in EXTRA_TARGETS]
    wanted_labels = [f"ci.yml-ci-{i + 1}" for i in range(len(BASELINE_STEPS))] + [l for l, _c, _w in EXTRA_TARGETS]
    labels = re.findall(r"^\s+\"([\w.\-]+)\": step(\d+),?$", ws, re.M)
    if labels != [(label, str(i)) for i, label in enumerate(wanted_labels)]:
        errors.append(f"{WORKSPACE}: targets {labels} are not exactly {wanted_labels} bound to step0..{len(wanted_labels) - 1}")
    if ws.count("S.Shell.Test(") != len(wanted_labels):
        errors.append(f"{WORKSPACE}: expected {len(wanted_labels)} S.Shell.Test targets, found {ws.count('S.Shell.Test(')}")
    blocks = re.split(r"^const step\d+ = S\.Shell\.Test\(", ws, flags=re.M)[1:]
    for i, command in enumerate(commands):
        if i >= len(blocks) or command not in blocks[i]:
            errors.append(f"{WORKSPACE}: step{i} does not run `{command}`")
        for j, other in enumerate(commands):
            if i < len(blocks) and j != i and other in blocks[i]:
                errors.append(f"{WORKSPACE}: step{i} also runs `{other}`; targets must stay one command each")
    for label, command, workflow in EXTRA_TARGETS:
        if f"run: {command}\n" not in (root / workflow).read_text():
            errors.append(f"{workflow}: no step runs `{command}`, which target {label} models")
    if "// Generated by smithers-ci. Do not edit." not in ws.splitlines()[0]:
        errors.append(f"{WORKSPACE}: missing the generated-file banner")

    generated = (root / SMITHERS_CI_YML).read_text()
    for needle in (f"smithers-ci@{PINNED_RELEASE} smithers-ci apply --check", f"@smthrs/cli@{PINNED_RELEASE} smthrs ci"):
        if needle not in generated:
            errors.append(f"{SMITHERS_CI_YML}: does not pin `{needle}`")
    for doc in ("README.md", "AGENTS.md"):
        text = (root / doc).read_text()
        releases = set(re.findall(r"smithers-ci@([0-9A-Za-z.\-]+)", text))
        if releases != {PINNED_RELEASE}:
            errors.append(f"{doc}: names smithers-ci releases {sorted(releases)}, the generated workflow pins {PINNED_RELEASE}")

    # Import graph: real JavaScript imports == Lean `imports` table.
    lean = (root / LEAN_REPLAY).read_text()
    by_path = {p: name for name, p in REPLAY_FILES.items()}
    try:
        table = lean_table(lean, "imports", LEAN_REPLAY)
        entry = lean_table(lean, "entry", LEAN_REPLAY)
    except LookupError as exc:
        return errors + [str(exc)]
    for name, rel in REPLAY_FILES.items():
        if not rel.endswith(".mjs"):
            continue
        actual: List[str] = []
        for target in repo_imports(rel, root):
            if target in by_path:
                actual.append(by_path[target])
            else:
                errors.append(f"{rel}: imports {target}, which the Lean replay model does not know")
        if actual != table.get(name, []):
            errors.append(f"{rel}: imports {actual}, Lean `imports` says {table.get(name, [])}")
    packages = sorted(str(p.relative_to(root)) for p in (root / "packages").rglob("*.mjs"))
    lint_reads = sorted(REPLAY_FILES[f] for f in entry.get("lint", []) if f != "lintScript")
    if packages != lint_reads:
        errors.append(f"packages/**/*.mjs is {packages}, Lean `entry .lint` lists {lint_reads}")
    for target, script in (("math", "mathTest"), ("format", "formatTest"), ("cli", "cliTest"),
                           ("propertySuite", "fuzzTest"), ("campaign", "fuzzCampaign")):
        if entry.get(target) != [script]:
            errors.append(f"Lean `entry .{target}` is {entry.get(target)}, the workflow runs {REPLAY_FILES[script]}")

    # Replay determinism: package sources are pure (no clock, randomness, environment or I/O).
    for rel in (MATH, FORMAT, CLI):
        hit = NONDETERMINISM.search((root / rel).read_text())
        if hit:
            errors.append(f"{rel}: `{hit.group(0)}` makes replay results depend on more than the files read")
    return errors


# ---------------------------------------------------------------------------
# Solver
# ---------------------------------------------------------------------------


def solve(text: str, timeout: int) -> Tuple[str, float]:
    with tempfile.NamedTemporaryFile("w", suffix=".smt2", delete=False) as fh:
        fh.write(text)
        path = fh.name
    start = time.monotonic()
    try:
        out = subprocess.run(["z3", f"-T:{timeout}", path], capture_output=True, text=True, timeout=timeout + 30)
        answer = (out.stdout.strip().splitlines() or ["no output"])[0].strip()
    except subprocess.TimeoutExpired:
        answer = "timeout"
    finally:
        Path(path).unlink(missing_ok=True)
    return answer, time.monotonic() - start


def run_solver(files: Dict[str, Tuple[str, str]], timeout: int, jobs: int, verbose: bool, report: bool = True) -> List[str]:
    errors: List[str] = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=jobs) as pool:
        futures = {rel: pool.submit(solve, text, timeout) for rel, (text, _e) in files.items()}
        for rel in sorted(files):
            answer, seconds = futures[rel].result()
            expect = files[rel][1]
            ok = answer == expect
            if report and (verbose or not ok):
                print(f"  {'ok  ' if ok else 'FAIL'} {rel:<58} {answer:<8} {seconds:6.2f}s")
            if not ok:
                errors.append(f"proofs/{rel}: solver answered `{answer}`, expected `{expect}`")
    return errors


# ---------------------------------------------------------------------------
# Self-test: the guards fail closed
# ---------------------------------------------------------------------------


def self_test(timeout: int) -> List[str]:
    failures: List[str] = []

    def expect(condition: bool, what: str) -> None:
        print(f"  {'ok  ' if condition else 'FAIL'} {what}")
        if not condition:
            failures.append(what)

    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        for ref in all_refs():
            (root / ref.path).parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(REPO / ref.path, root / ref.path)
        for rel in (PACKAGE_JSON, "README.md", "AGENTS.md", *REPLAY_FILES.values(), *(w for _l, _c, w in EXTRA_TARGETS)):
            (root / rel).parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(REPO / rel, root / rel)
        for p in (REPO / "packages").rglob("*.mjs"):
            shutil.copyfile(p, root / p.relative_to(REPO))
        pins = root / "model_pins.json"
        shutil.copyfile(PINS_FILE, pins)
        expect(check_pins(root, pins) == [], "pristine copy: pins verify")
        expect(check_replay(root) == [], "pristine copy: replay audit passes")

        # 1. A mutated pin value fails.
        data = json.loads(pins.read_text())
        key = P_CLAMP.key
        data[key] = "0" * 16
        pins.write_text(json.dumps(data))
        expect(any(key in e and "source drift" in e for e in check_pins(root, pins)), "mutated pin value is rejected")
        shutil.copyfile(PINS_FILE, pins)

        # 2. A one-character edit to a modelled production function fails.
        math = root / MATH
        original = math.read_text()
        math.write_text(original.replace("Math.max(lo, Math.min(hi, v))", "Math.max(lo, Math.min(hi, v) )"))
        expect(any(P_CLAMP.key in e for e in check_pins(root, pins)), "edited production function is rejected")
        math.write_text(original)

        # 3. A removed pin, a stale pin and a missing pin file all fail.
        data = json.loads(PINS_FILE.read_text())
        data.pop(P_GCD.key)
        pins.write_text(json.dumps(data))
        expect(any("not pinned" in e for e in check_pins(root, pins)), "missing pin entry is rejected")
        data = json.loads(PINS_FILE.read_text())
        data["packages/math/index.mjs::ghost"] = "0" * 16
        pins.write_text(json.dumps(data))
        expect(any("stale" in e for e in check_pins(root, pins)), "stale pin entry is rejected")
        pins.unlink()
        expect(check_pins(root, pins) != [], "missing pin file is rejected")
        shutil.copyfile(PINS_FILE, pins)

        # 4. Generated CI drift fails the byte pin; a fifth ci.yml step fails the replay audit.
        ws = root / WORKSPACE
        ws_text = ws.read_text()
        ws.write_text(ws_text.replace("packages/math/math.test.mjs", "packages/math/other.test.mjs", 1))
        expect(any(WORKSPACE in e for e in check_pins(root, pins)), "edited WORKSPACE.smithers is rejected by its pin")
        expect(any(WORKSPACE in e for e in check_replay(root)), "edited WORKSPACE.smithers is rejected by the replay audit")
        ws.write_text(ws_text)
        ci = root / CI_YML
        ci_text = ci.read_text()
        ci.write_text(ci_text + "      - name: Extra\n        run: node extra.mjs\n")
        expect(any(CI_YML in e for e in check_replay(root)), "extra ci.yml step is rejected")
        ci.write_text(ci_text)

        # 5. A new import edge fails the Lean import-graph comparison.
        fmt = root / FORMAT
        fmt_text = fmt.read_text()
        fmt.write_text('import { add } from "../math/index.mjs";\n' + fmt_text)
        expect(any("Lean `imports`" in e for e in check_replay(root)), "new import edge is rejected")
        fmt.write_text(fmt_text)

        # 6. Nondeterminism in a package fails.
        fmt.write_text(fmt_text + "export const now = () => Date.now();\n")
        expect(any("Date.now" in e for e in check_replay(root)), "clock read in a package is rejected")
        fmt.write_text(fmt_text)

        # 7. Proof drift: an edited, a missing and an extra proof file all fail.
        proofs = root / "proofs"
        for rel, (text, _e) in generate().items():
            (proofs / rel).parent.mkdir(parents=True, exist_ok=True)
            (proofs / rel).write_text(text)
        expect(check_proof_files(proofs) == [], "pristine proofs: no drift")
        victim = proofs / "clamp_f64_idempotent.smt2"
        victim.write_text(victim.read_text().replace("(assert (not ", "(assert ("))
        expect(any("differs" in e for e in check_proof_files(proofs)), "edited proof file is rejected")
        victim.unlink()
        expect(any("missing" in e for e in check_proof_files(proofs)), "missing proof file is rejected")
        (proofs / "rogue.smt2").write_text("(check-sat)\n")
        expect(any("rogue" in e for e in check_proof_files(proofs)), "extra proof file is rejected")

    # 8. The solver gate: a false claim and an inconsistent hypothesis set are both caught.
    false_claim = Theorem("self_test_false", "QF_FP", "false on purpose", (), f64("v", "lo", "hi"), (),
                          "(fp.leq lo (clamp v lo hi))", F64_PRELUDE)
    answer, _ = solve(render_theorem(false_claim), timeout)
    expect(answer == "sat", "false claim (clamp >= lo without ordered bounds) has a counterexample")
    expect(run_solver({"x.smt2": (render_theorem(false_claim), "unsat")}, timeout, 1, False, report=False) != [], "runner rejects a false claim")
    vacuous = Theorem("self_test_vacuous", "QF_LIA", "contradictory on purpose", (), ints("a"), ("(> a 0)", "(< a 0)"), "(= a 7)")
    expect(run_solver({"v.smt2": (render_vacuity(vacuous), "sat")}, timeout, 1, False, report=False) != [], "runner rejects contradictory hypotheses")
    return failures


# ---------------------------------------------------------------------------
# CLI
# ---------------------------------------------------------------------------


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[1])
    parser.add_argument("--check", action="store_true", help="full fail-closed check (the default)")
    parser.add_argument("--no-solve", action="store_true", help="skip Z3; check pins, proof drift and replay parity")
    parser.add_argument("--write", action="store_true", help="regenerate verify/smt/proofs/")
    parser.add_argument("--update-pins", action="store_true", help="rewrite model_pins.json after human review")
    parser.add_argument("--self-test", action="store_true", help="prove the guards fail closed")
    parser.add_argument("--stats", action="store_true", help="print suite counts as JSON")
    parser.add_argument("--timeout", type=int, default=300, help="per-file Z3 timeout in seconds")
    parser.add_argument("--jobs", type=int, default=4)
    parser.add_argument("--quiet", action="store_true")
    args = parser.parse_args()

    files = generate()
    stats = {
        "theorems": len(THEOREMS),
        "vacuity_checks": sum(1 for t in THEOREMS if t.hyps),
        "witnesses": len(WITNESSES),
        "smt2_files": len(files),
        "source_pins": len(all_refs()),
    }
    if args.stats:
        print(json.dumps(stats, indent=2))
        return 0

    if args.write:
        if PROOFS.exists():
            shutil.rmtree(PROOFS)
        for rel, (text, _e) in files.items():
            (PROOFS / rel).parent.mkdir(parents=True, exist_ok=True)
            (PROOFS / rel).write_text(text)
        print(f"wrote {len(files)} files to verify/smt/proofs/")
    if args.update_pins:
        pins = {r.key: span_hash(r) for r in all_refs()}
        PINS_FILE.write_text(json.dumps(pins, indent=2, sort_keys=True) + "\n")
        print(f"pinned {len(pins)} source spans in verify/smt/model_pins.json")
    if args.write or args.update_pins:
        return 0

    if shutil.which("z3") is None and not args.no_solve:
        print("error: z3 not found on PATH", file=sys.stderr)
        return 1

    if args.self_test:
        print("self-test: guards must fail closed")
        failures = self_test(args.timeout)
        print(f"self-test: {'FAILED ' + str(len(failures)) if failures else 'all guards fail closed'}")
        return 1 if failures else 0

    errors: List[str] = []
    errors += check_pins()
    errors += check_proof_files()
    errors += check_replay()
    print(f"source pins: {stats['source_pins']} | proof files: {stats['smt2_files']} | replay parity audit: {'ok' if not errors else 'see errors'}")
    if not args.no_solve:
        errors += run_solver(files, args.timeout, args.jobs, not args.quiet)
    for e in errors:
        print(f"ERROR {e}", file=sys.stderr)
    if errors:
        print(f"SMT suite FAILED: {len(errors)} error(s)", file=sys.stderr)
        return 1
    solved = "" if args.no_solve else f"{stats['theorems']} theorems unsat, {stats['vacuity_checks']} vacuity checks sat, {stats['witnesses']} witnesses sat; "
    print(f"SMT suite passed: {solved}{stats['source_pins']} source pins and replay parity verified")
    return 0


if __name__ == "__main__":
    sys.exit(main())
