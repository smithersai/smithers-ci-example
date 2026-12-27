/-
Lean 4 model of `packages/format/index.mjs` on integer inputs.

`formatDuration(ms)` and `formatBytes(n)` divide a double by a constant and
print the quotient with `Number.prototype.toFixed(1)`. The division rounds to
the nearest double, so the printed digit is NOT round-half-up of the exact
quotient: `formatDuration(1150)` is `"1.1s"` because the double nearest to
1.15 lies below it. This file models both steps exactly with natural-number
arithmetic:

* `fdiv a b`: the IEEE-754 binary64 quotient `a / b`, round-to-nearest-even,
  as a dyadic rational `mant / 2^shift` with a 53-bit significand.
* `toFixed1 d`: ECMA-262 `toFixed(1)`: the integer `n` with `n / 10` closest
  to `d`, the larger `n` on a tie.

The model is run as an oracle against the production module by
`fuzz/lean_differential.mjs`.
-/

namespace SmithersVerify.Format

/-- Round-to-nearest, ties-to-even, of the rational `x / b`. -/
def rne (x b : Nat) : Nat :=
  if 2 * (x % b) < b then x / b
  else if b < 2 * (x % b) then x / b + 1
  else if (x / b) % 2 = 0 then x / b
  else x / b + 1

/-- Least `s` (searching upward from the start value) with `b * 2^52 ≤ a * 2^s`. -/
def normShiftAux (a b : Nat) : Nat → Nat → Nat
  | 0, s => s
  | fuel + 1, s => if b * 2 ^ 52 ≤ a * 2 ^ s then s else normShiftAux a b fuel (s + 1)

/-- Binary exponent adjustment that gives `a * 2^s / b` a 53-bit integer part. -/
def normShift (a b : Nat) : Nat := normShiftAux a b 64 0

/-- A non-negative dyadic rational `mant / 2^shift`. -/
structure Dyadic where
  mant : Nat
  shift : Nat

/-- The binary64 quotient `a / b` for `1 ≤ a / b < 2^53`. -/
def fdiv (a b : Nat) : Dyadic :=
  { mant := rne (a * 2 ^ normShift a b) b, shift := normShift a b }

/-- `toFixed(1)` digits as an integer number of tenths: `floor(10 * d + 1/2)`. -/
def toFixed1 (d : Dyadic) : Nat := (20 * d.mant + 2 ^ d.shift) / (2 * 2 ^ d.shift)

/-- Tenths printed for `(a / b).toFixed(1)`. -/
def tenthsOfQuotient (a b : Nat) : Nat := toFixed1 (fdiv a b)

/-- Structured output: either the raw integer with the small unit, or tenths of the large unit. -/
inductive Rendered where
  | units (n : Int)
  | tenths (n : Nat)

/-- `formatDuration`: `ms < 1000` prints milliseconds, otherwise `(ms / 1000).toFixed(1)` seconds. -/
def formatDuration (ms : Int) : Rendered :=
  if ms < 1000 then .units ms else .tenths (tenthsOfQuotient ms.toNat 1000)

/-- `formatBytes`: `n < 1024` prints bytes, otherwise `(n / 1024).toFixed(1)` kilobytes. -/
def formatBytes (n : Int) : Rendered :=
  if n < 1024 then .units n else .tenths (tenthsOfQuotient n.toNat 1024)

def renderTenths (n : Nat) : String := s!"{n / 10}.{n % 10}"

def durationString (ms : Int) : String :=
  match formatDuration ms with
  | .units n => s!"{n}ms"
  | .tenths n => renderTenths n ++ "s"

def bytesString (n : Int) : String :=
  match formatBytes n with
  | .units k => s!"{k} B"
  | .tenths k => renderTenths k ++ " KB"

/-! ## Rounding lemmas -/

/-- Round-to-nearest is within half a unit: `|b * rne x b - x| ≤ b / 2`. -/
theorem rne_error (x b : Nat) (hb : 0 < b) :
    2 * (b * rne x b) ≤ 2 * x + b ∧ 2 * x ≤ 2 * (b * rne x b) + b := by
  have h1 := Nat.div_add_mod x b
  have h2 := Nat.mod_lt x hb
  unfold rne
  split
  · omega
  · split
    · rw [Nat.mul_add, Nat.mul_one]; omega
    · split
      · omega
      · rw [Nat.mul_add, Nat.mul_one]; omega

/-- An exact quotient is returned unchanged. -/
theorem rne_exact (x b : Nat) (hb : 0 < b) (h : x % b = 0) : b * rne x b = x := by
  have h1 := Nat.div_add_mod x b
  unfold rne
  rw [h]
  split
  · omega
  · omega

theorem div_bounds (y d : Nat) (hd : 0 < d) : d * (y / d) ≤ y ∧ y < d * (y / d) + d := by
  have h1 := Nat.div_add_mod y d
  have h2 := Nat.mod_lt y hd
  omega

theorem normShiftAux_ge (a b : Nat) : ∀ fuel s, s ≤ normShiftAux a b fuel s := by
  intro fuel
  induction fuel with
  | zero => intro s; simp only [normShiftAux]; omega
  | succ n ih =>
    intro s
    simp only [normShiftAux]
    split
    · omega
    · have := ih (s + 1); omega

/-- If the normalisation test fails for every `t < k`, the search returns at least `k`. -/
theorem normShiftAux_ge_of_fail (a b k : Nat)
    (hfail : ∀ t, t < k → ¬ (b * 2 ^ 52 ≤ a * 2 ^ t)) :
    ∀ fuel s, k ≤ s + fuel → k ≤ normShiftAux a b fuel s := by
  intro fuel
  induction fuel with
  | zero => intro s h; simp only [normShiftAux]; omega
  | succ n ih =>
    intro s h
    simp only [normShiftAux]
    split
    · rename_i hc
      exact Nat.le_of_not_lt (fun hlt => hfail s hlt hc)
    · have h3 := ih (s + 1) (by omega)
      exact h3

theorem pow52 : (2 : Nat) ^ 52 = 4503599627370496 := by decide
theorem pow8 : (2 : Nat) ^ 8 = 256 := by decide
theorem pow9 : (2 : Nat) ^ 9 = 512 := by decide
theorem pow10 : (2 : Nat) ^ 10 = 1024 := by decide

/-- For a safe-integer dividend and divisor 1000, the quotient carries at least 9 fraction bits. -/
theorem normShift_1000_ge (a : Nat) (h : a < 9007199254740992) : 9 ≤ normShift a 1000 := by
  unfold normShift
  apply normShiftAux_ge_of_fail a 1000 9
  · intro t ht hc
    have h1 : (2 : Nat) ^ t ≤ 2 ^ 8 := Nat.pow_le_pow_right (by decide) (by omega)
    have h2 : a * 2 ^ t ≤ a * 2 ^ 8 := Nat.mul_le_mul_left a h1
    rw [pow8] at h2
    rw [pow52] at hc
    omega
  · omega

/-- For a safe-integer dividend and divisor 1024, the quotient carries at least 10 fraction bits. -/
theorem normShift_1024_ge (a : Nat) (h : a < 9007199254740992) : 10 ≤ normShift a 1024 := by
  unfold normShift
  apply normShiftAux_ge_of_fail a 1024 10
  · intro t ht hc
    have h1 : (2 : Nat) ^ t ≤ 2 ^ 9 := Nat.pow_le_pow_right (by decide) (by omega)
    have h2 : a * 2 ^ t ≤ a * 2 ^ 9 := Nat.mul_le_mul_left a h1
    rw [pow9] at h2
    rw [pow52] at hc
    omega
  · omega

/-! ## `formatDuration`: the printed tenths are within 50 ms of the input -/

/-- Arithmetic core. `P = 2^shift`, `m` the rounded significand, `n` the printed tenths. -/
theorem drift_key (P a n m : Nat) (hP : 512 ≤ P)
    (h1 : 1000 * m ≤ a * P + 500) (h2 : a * P ≤ 1000 * m + 500)
    (h3 : 2 * P * n ≤ 20 * m + P) (h4 : 20 * m + P < 2 * P * n + 2 * P) :
    100 * n ≤ a + 50 ∧ a ≤ 100 * n + 50 := by
  have e3 : 2 * P * n = 2 * (P * n) := Nat.mul_assoc 2 P n
  have eX : a * P = P * a := Nat.mul_comm a P
  rw [e3] at h3 h4
  rw [eX] at h1 h2
  constructor
  · apply Nat.le_of_not_lt
    intro hc
    have h' : a + 51 ≤ 100 * n := by omega
    have h5 := Nat.mul_le_mul_left P h'
    rw [Nat.mul_add, Nat.mul_left_comm P 100 n] at h5
    omega
  · apply Nat.le_of_not_lt
    intro hc
    have h' : 100 * n + 51 ≤ a := by omega
    have h5 := Nat.mul_le_mul_left P h'
    rw [Nat.mul_add, Nat.mul_left_comm P 100 n] at h5
    omega

/-- **Drift bound.** For every safe integer `a`, the tenths printed by
    `(a / 1000).toFixed(1)` satisfy `|100 * n - a| ≤ 50`, despite the binary
    rounding of the quotient. The margin is one bit: the proof needs
    `2^(shift+1) > 1000`, and the smallest shift on the safe range is 9. -/
theorem duration_drift (a : Nat) (h : a < 9007199254740992) :
    100 * tenthsOfQuotient a 1000 ≤ a + 50 ∧ a ≤ 100 * tenthsOfQuotient a 1000 + 50 := by
  have hs := normShift_1000_ge a h
  have hP : 512 ≤ 2 ^ normShift a 1000 := by
    have := Nat.pow_le_pow_right (n := 2) (by decide) hs
    rw [pow9] at this
    exact this
  have hr := rne_error (a * 2 ^ normShift a 1000) 1000 (by decide)
  have hd := div_bounds (20 * rne (a * 2 ^ normShift a 1000) 1000 + 2 ^ normShift a 1000)
    (2 * 2 ^ normShift a 1000) (by omega)
  simp only [tenthsOfQuotient, toFixed1, fdiv]
  exact drift_key (2 ^ normShift a 1000) a _ (rne (a * 2 ^ normShift a 1000) 1000) hP
    (by omega) (by omega) hd.1 hd.2

/-- From one second up the output is at least `"1.0s"`: the unit switch never prints `"0.9s"`. -/
theorem duration_tenths_ge_10 (a : Nat) (h0 : 1000 ≤ a) (h : a < 9007199254740992) :
    10 ≤ tenthsOfQuotient a 1000 := by
  have := duration_drift a h
  omega

/-- The printed seconds value is monotone in the input. -/
theorem duration_monotone (a a' : Nat) (hle : a ≤ a') (h : a' < 9007199254740992) :
    tenthsOfQuotient a 1000 ≤ tenthsOfQuotient a' 1000 := by
  rcases Nat.eq_or_lt_of_le hle with heq | hlt
  · rw [heq]; exact Nat.le_refl _
  · have h1 := duration_drift a (by omega)
    have h2 := duration_drift a' h
    omega

theorem formatDuration_units (ms : Int) (h : ms < 1000) : formatDuration ms = .units ms := by
  unfold formatDuration
  split
  · rfl
  · rename_i hn; exact absurd h hn

theorem formatDuration_tenths (ms : Int) (h : 1000 ≤ ms) :
    formatDuration ms = .tenths (tenthsOfQuotient ms.toNat 1000) := by
  unfold formatDuration
  split
  · rename_i hl; exact absurd hl (by omega)
  · rfl

/-! ## `formatBytes`: division by 1024 is exact, so the output has a closed form -/

theorem bytes_key (P a n m : Nat) (_hP : 0 < P) (hm : 1024 * m = a * P)
    (h3 : 2 * P * n ≤ 20 * m + P) (h4 : 20 * m + P < 2 * P * n + 2 * P) :
    1024 * n ≤ 10 * a + 512 ∧ 10 * a < 1024 * n + 512 := by
  have e3 : 2 * P * n = 2 * (P * n) := Nat.mul_assoc 2 P n
  have eX : a * P = P * a := Nat.mul_comm a P
  rw [e3] at h3 h4
  rw [eX] at hm
  constructor
  · apply Nat.le_of_not_lt
    intro hc
    have h' : 10 * a + 513 ≤ 1024 * n := by omega
    have h5 := Nat.mul_le_mul_left P h'
    rw [Nat.mul_add, Nat.mul_left_comm P 10 a, Nat.mul_left_comm P 1024 n] at h5
    omega
  · apply Nat.lt_of_not_le
    intro hc
    have h5 := Nat.mul_le_mul_left P hc
    rw [Nat.mul_add, Nat.mul_left_comm P 10 a, Nat.mul_left_comm P 1024 n] at h5
    omega

/-- **Closed form.** For every safe integer `a`, `(a / 1024).toFixed(1)` prints
    exactly `floor((10 * a + 512) / 1024)` tenths: round-half-up of `a / 102.4`. -/
theorem bytes_tenths_eq (a : Nat) (h : a < 9007199254740992) :
    tenthsOfQuotient a 1024 = (10 * a + 512) / 1024 := by
  have hs := normShift_1024_ge a h
  have hpos : 0 < 2 ^ normShift a 1024 := Nat.two_pow_pos _
  have hsplit : 2 ^ normShift a 1024 = 1024 * 2 ^ (normShift a 1024 - 10) := by
    have e : normShift a 1024 = 10 + (normShift a 1024 - 10) := by omega
    calc 2 ^ normShift a 1024 = 2 ^ (10 + (normShift a 1024 - 10)) := by rw [← e]
      _ = 2 ^ 10 * 2 ^ (normShift a 1024 - 10) := Nat.pow_add 2 10 _
      _ = 1024 * 2 ^ (normShift a 1024 - 10) := by rw [pow10]
  have hmod : (a * 2 ^ normShift a 1024) % 1024 = 0 := by
    rw [hsplit, Nat.mul_left_comm]
    exact Nat.mul_mod_right 1024 _
  have hm := rne_exact (a * 2 ^ normShift a 1024) 1024 (by decide) hmod
  have hd := div_bounds (20 * rne (a * 2 ^ normShift a 1024) 1024 + 2 ^ normShift a 1024)
    (2 * 2 ^ normShift a 1024) (by omega)
  have hk := bytes_key (2 ^ normShift a 1024) a
    ((20 * rne (a * 2 ^ normShift a 1024) 1024 + 2 ^ normShift a 1024) / (2 * 2 ^ normShift a 1024))
    (rne (a * 2 ^ normShift a 1024) 1024) hpos hm hd.1 hd.2
  simp only [tenthsOfQuotient, toFixed1, fdiv]
  omega

/-- From one kilobyte up the output is at least `"1.0 KB"`. -/
theorem bytes_tenths_ge_10 (a : Nat) (h0 : 1024 ≤ a) (h : a < 9007199254740992) :
    10 ≤ tenthsOfQuotient a 1024 := by
  rw [bytes_tenths_eq a h]; omega

theorem bytes_monotone (a a' : Nat) (hle : a ≤ a') (h : a' < 9007199254740992) :
    tenthsOfQuotient a 1024 ≤ tenthsOfQuotient a' 1024 := by
  rw [bytes_tenths_eq a (by omega), bytes_tenths_eq a' h]; omega

theorem formatBytes_units (n : Int) (h : n < 1024) : formatBytes n = .units n := by
  unfold formatBytes
  split
  · rfl
  · rename_i hn; exact absurd h hn

theorem formatBytes_tenths (n : Int) (h : 1024 ≤ n) :
    formatBytes n = .tenths (tenthsOfQuotient n.toNat 1024) := by
  unfold formatBytes
  split
  · rename_i hl; exact absurd hl (by omega)
  · rfl

/-! ## Kernel-evaluated witnesses: binary rounding is visible in the output

`1.25` is a double, so `1250` is a true tie and rounds up. `1.15` and `1.45`
are not doubles; the nearest doubles lie below them, so they round down. A
decimal round-half-up model would get these wrong. -/

theorem duration_1000 : tenthsOfQuotient 1000 1000 = 10 := by decide
theorem duration_1250_tie_rounds_up : tenthsOfQuotient 1250 1000 = 13 := by decide
theorem duration_1150_rounds_down : tenthsOfQuotient 1150 1000 = 11 := by decide
theorem duration_1450_rounds_down : tenthsOfQuotient 1450 1000 = 14 := by decide
theorem duration_1050_rounds_up : tenthsOfQuotient 1050 1000 = 11 := by decide
theorem duration_2050_rounds_down : tenthsOfQuotient 2050 1000 = 20 := by decide
theorem duration_max_safe :
    tenthsOfQuotient 9007199254740991 1000 = 90071992547410 := by decide
theorem bytes_1536 : tenthsOfQuotient 1536 1024 = 15 := by decide

/-! ## Quantization intervals and resolution limits -/

theorem duration_center (n : Nat) (h : 100 * n < 9007199254740992) :
    tenthsOfQuotient (100 * n) 1000 = n := by
  have := duration_drift _ h
  omega

theorem duration_open_bucket (ms n : Nat) (h : ms < 9007199254740992)
    (hl : 100 * n < ms + 50) (hr : ms < 100 * n + 50) :
    tenthsOfQuotient ms 1000 = n := by
  have := duration_drift _ h
  omega

theorem duration_strict_gap (a b : Nat) (hgap : a + 100 < b) (h : b < 9007199254740992) :
    tenthsOfQuotient a 1000 < tenthsOfQuotient b 1000 := by
  have ha := duration_drift a (by omega)
  have hb := duration_drift b h
  omega

theorem duration_adjacent_step (a : Nat) (h : a + 1 < 9007199254740992) :
    tenthsOfQuotient (a + 1) 1000 ≤ tenthsOfQuotient a 1000 + 1 := by
  have ha := duration_drift a (by omega)
  have hb := duration_drift (a + 1) h
  omega

theorem bytes_add_block (a : Nat) (h : a + 1024 < 9007199254740992) :
    tenthsOfQuotient (a + 1024) 1024 = tenthsOfQuotient a 1024 + 10 := by
  rw [bytes_tenths_eq _ h, bytes_tenths_eq a (by omega)]
  omega

theorem bytes_quarter_tie (n : Nat) (h : 1024 * n + 256 < 9007199254740992) :
    tenthsOfQuotient (1024 * n + 256) 1024 = 10 * n + 3 := by
  rw [bytes_tenths_eq _ h]
  omega

theorem bytes_same_bucket_span (a b : Nat) (ha : a < 9007199254740992)
    (hb : b < 9007199254740992) (same : tenthsOfQuotient a 1024 = tenthsOfQuotient b 1024) :
    b ≤ a + 102 := by
  rw [bytes_tenths_eq _ ha, bytes_tenths_eq _ hb] at same
  omega

theorem bytes_first_scaled_bucket (a : Nat) (hlo : 1024 ≤ a) (hi : a < 9007199254740992) :
    tenthsOfQuotient a 1024 = 10 ↔ a ≤ 1075 := by
  rw [bytes_tenths_eq _ hi]
  omega

/-! ## Percentages on the grid n / 1024

For -1024 ≤ n ≤ 1024, the ratio and its product with 100 are exactly
representable in binary64. The arithmetic lemmas concern the dyadic
model. They do not assume that arbitrary decimal ratios are exact. -/

def percentTenths1024 (n : Nat) : Nat := toFixed1 ⟨100 * n, 10⟩

def percentString1024 (n : Nat) : String := renderTenths (percentTenths1024 n) ++ "%"

theorem percent_rounding (n : Nat) :
    percentTenths1024 n = (1000 * n + 512) / 1024 := by
  change (20 * (100 * n) + 1024) / (2 * 1024) = _
  omega

theorem percent_adjacent (n : Nat) :
    percentTenths1024 n ≤ percentTenths1024 (n + 1) ∧
    percentTenths1024 (n + 1) ≤ percentTenths1024 n + 1 := by
  rw [percent_rounding, percent_rounding]
  omega

theorem percent_first_full (n : Nat) :
    percentTenths1024 n = 1000 ↔ n = 1024 := by
  rw [percent_rounding]
  omega

/-- Round the magnitude before restoring the sign, including at exact ties. -/
def signedPercentTenths1024 (n : Int) : Int :=
  let magnitude : Int := percentTenths1024 n.natAbs
  if n < 0 then -magnitude else magnitude

def signedPercentString1024 (n : Int) : String :=
  let t := signedPercentTenths1024 n
  (if t < 0 then "-" else "") ++ renderTenths t.natAbs ++ "%"

/-- The signed error is at most half a tenth of a percentage point.
    Multiplying by 1024 keeps the bound integral. -/
theorem signed_percent_drift (n : Int) :
    let error := 1024 * signedPercentTenths1024 n - 1000 * n;
    -512 ≤ error ∧ error ≤ 512 := by
  simp only [signedPercentTenths1024, percent_rounding]
  split <;> omega

theorem signed_percent_zero (n : Int) :
    signedPercentTenths1024 n = 0 ↔ n = 0 := by
  have bound := signed_percent_drift n
  omega

end SmithersVerify.Format
