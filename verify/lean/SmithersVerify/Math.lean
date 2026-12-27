/-
Lean 4 model of `packages/math/index.mjs`.

The JavaScript functions operate on IEEE-754 doubles. On the safe-integer
domain (|n| <= 2^53 - 1) with safe-integer results, double `+`, `-`, `*` and
`%` are exact, so each function coincides with the integer function below.
That domain link is checked two ways outside this file: the Float64 SMT suite
(`verify/smt/`) and the Lean <-> JavaScript differential fuzzer
(`fuzz/lean_differential.mjs`), which runs these definitions as an executable
oracle against the production module.
-/

namespace SmithersVerify.Math

/-- `export const add = (a, b) => a + b;` -/
def add (a b : Int) : Int := a + b

/-- `export const sub = (a, b) => a - b;` -/
def sub (a b : Int) : Int := a - b

/-- `export const mul = (a, b) => a * b;` -/
def mul (a b : Int) : Int := a * b

/-- `export const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));` -/
def clamp (v lo hi : Int) : Int := max lo (min hi v)

/-- The `while (y !== 0) { const t = y; y = x % y; x = t; }` loop of `gcd`,
    on the absolute values. Each iteration maps `(x, y)` to `(y, x % y)`. -/
def gcdLoop : Nat → Nat → Nat
  | x, 0 => x
  | x, y + 1 => gcdLoop (y + 1) (x % (y + 1))
termination_by _ y => y
decreasing_by exact Nat.mod_lt _ (Nat.succ_pos _)

/-- `gcd(a, b)`: `Math.abs` both operands, then run the Euclidean loop. -/
def gcd (a b : Int) : Nat := gcdLoop a.natAbs b.natAbs

/-- `Number.MAX_SAFE_INTEGER` = 2^53 - 1. -/
def maxSafe : Int := 9007199254740991

/-- `Number.isSafeInteger` for an integer. -/
def Safe (a : Int) : Prop := -maxSafe ≤ a ∧ a ≤ maxSafe

/-! ## Ring laws for `add`, `sub`, `mul` -/

theorem add_comm (a b : Int) : add a b = add b a := by
  unfold add; omega

theorem add_assoc (a b c : Int) : add (add a b) c = add a (add b c) := by
  unfold add; omega

theorem add_zero (a : Int) : add a 0 = a := by
  unfold add; omega

theorem add_sub_cancel (a b : Int) : add (sub a b) b = a := by
  unfold add sub; omega

theorem sub_add_cancel (a b : Int) : sub (add a b) b = a := by
  unfold add sub; omega

theorem sub_self (a : Int) : sub a a = 0 := by
  unfold sub; omega

theorem mul_comm (a b : Int) : mul a b = mul b a := by
  unfold mul; exact Int.mul_comm a b

theorem mul_assoc (a b c : Int) : mul (mul a b) c = mul a (mul b c) := by
  unfold mul; exact Int.mul_assoc a b c

theorem mul_add_distrib (a b c : Int) : mul a (add b c) = add (mul a b) (mul a c) := by
  unfold mul add; exact Int.mul_add a b c

theorem mul_one (a : Int) : mul a 1 = a := by
  unfold mul; exact Int.mul_one a

theorem mul_zero (a : Int) : mul a 0 = 0 := by
  unfold mul; exact Int.mul_zero a

/-! ## Exactness windows: results that stay inside the safe-integer range -/

/-- Operands of magnitude at most 2^52 always have a safe sum, so the double
    addition performed by JavaScript is exact. -/
theorem add_safe (a b : Int)
    (ha : -4503599627370496 ≤ a ∧ a ≤ 4503599627370495)
    (hb : -4503599627370495 ≤ b ∧ b ≤ 4503599627370496) : Safe (add a b) := by
  unfold Safe maxSafe add; omega

theorem sub_safe (a b : Int)
    (ha : -4503599627370496 ≤ a ∧ a ≤ 4503599627370495)
    (hb : -4503599627370496 ≤ b ∧ b ≤ 4503599627370495) : Safe (sub a b) := by
  unfold Safe maxSafe sub; omega

/-- 94906265 = floor(sqrt(2^53 - 1)): operands within that magnitude always
    have a safe product, so the double multiplication is exact. -/
theorem mul_safe (a b : Int) (ha : a.natAbs ≤ 94906265) (hb : b.natAbs ≤ 94906265) :
    (mul a b).natAbs ≤ 9007199254740991 := by
  unfold mul
  rw [Int.natAbs_mul]
  exact Nat.le_trans (Nat.mul_le_mul ha hb) (by decide)

/-- The bound in `mul_safe` is tight: one more and the product leaves the safe range. -/
theorem mul_safe_tight : (mul 94906266 94906266).natAbs > 9007199254740991 := by
  decide

/-! ## `clamp`: lattice laws -/

theorem clamp_bounds (v lo hi : Int) (h : lo ≤ hi) :
    lo ≤ clamp v lo hi ∧ clamp v lo hi ≤ hi := by
  unfold clamp; omega

theorem clamp_idempotent (v lo hi : Int) :
    clamp (clamp v lo hi) lo hi = clamp v lo hi := by
  unfold clamp; omega

theorem clamp_interior (v lo hi : Int) (h1 : lo ≤ v) (h2 : v ≤ hi) :
    clamp v lo hi = v := by
  unfold clamp; omega

theorem clamp_monotone (u v lo hi : Int) (h : u ≤ v) :
    clamp u lo hi ≤ clamp v lo hi := by
  unfold clamp; omega

/-- With inverted bounds (`lo > hi`) the production expression returns `lo`. -/
theorem clamp_inverted (v lo hi : Int) (h : hi < lo) : clamp v lo hi = lo := by
  unfold clamp; omega

/-- `clamp` never fabricates a value: the result is one of its three operands. -/
theorem clamp_selects (v lo hi : Int) :
    clamp v lo hi = v ∨ clamp v lo hi = lo ∨ clamp v lo hi = hi := by
  unfold clamp; omega

/-- Safe bounds give a safe result for every `v`, including unsafe ones. -/
theorem clamp_safe (v lo hi : Int) (hlo : Safe lo) (hhi : Safe hi) : Safe (clamp v lo hi) := by
  unfold Safe maxSafe clamp at *; omega

/-! ## `gcd`: the JavaScript loop computes the greatest common divisor -/

/-- One loop iteration never grows the state, so every intermediate value stays
    within the magnitude of the inputs and `%` on doubles stays exact. -/
theorem gcdLoop_state_bounded (x y : Nat) :
    max (y + 1) (x % (y + 1)) ≤ max x (y + 1) :=
  Nat.max_le.mpr
    ⟨Nat.le_max_right _ _,
     Nat.le_trans (Nat.le_of_lt (Nat.mod_lt _ (Nat.succ_pos _))) (Nat.le_max_right _ _)⟩

/-- The loop variant: the second component strictly decreases, so the loop terminates. -/
theorem gcdLoop_variant (x y : Nat) : x % (y + 1) < y + 1 :=
  Nat.mod_lt _ (Nat.succ_pos _)

/-- The production loop equals the mathematical greatest common divisor. -/
theorem gcdLoop_eq_gcd (x y : Nat) : gcdLoop x y = Nat.gcd x y := by
  fun_induction gcdLoop x y with
  | case1 x => exact (Nat.gcd_zero_right x).symm
  | case2 x y ih =>
    rw [ih, Nat.gcd_comm x (y + 1), Nat.gcd_rec (y + 1) x]
    exact Nat.gcd_comm _ _

theorem gcd_eq (a b : Int) : gcd a b = Nat.gcd a.natAbs b.natAbs := by
  unfold gcd; exact gcdLoop_eq_gcd _ _

theorem gcd_dvd_left (a b : Int) : gcd a b ∣ a.natAbs := by
  rw [gcd_eq]; exact Nat.gcd_dvd_left _ _

theorem gcd_dvd_right (a b : Int) : gcd a b ∣ b.natAbs := by
  rw [gcd_eq]; exact Nat.gcd_dvd_right _ _

/-- Every common divisor divides the result: the result is the greatest one. -/
theorem gcd_greatest (a b : Int) (d : Nat) (h1 : d ∣ a.natAbs) (h2 : d ∣ b.natAbs) :
    d ∣ gcd a b := by
  rw [gcd_eq]; exact Nat.dvd_gcd h1 h2

theorem gcd_comm (a b : Int) : gcd a b = gcd b a := by
  rw [gcd_eq, gcd_eq]; exact Nat.gcd_comm _ _

theorem gcd_neg_left (a b : Int) : gcd (-a) b = gcd a b := by
  rw [gcd_eq, gcd_eq, Int.natAbs_neg]

theorem gcd_neg_right (a b : Int) : gcd a (-b) = gcd a b := by
  rw [gcd_eq, gcd_eq, Int.natAbs_neg]

theorem gcd_zero_left (b : Int) : gcd 0 b = b.natAbs := by
  rw [gcd_eq]; exact Nat.gcd_zero_left _

theorem gcd_zero_right (a : Int) : gcd a 0 = a.natAbs := by
  rw [gcd_eq]; exact Nat.gcd_zero_right _

theorem gcd_pos_of_left (a b : Int) (h : a ≠ 0) : 0 < gcd a b := by
  rw [gcd_eq]; exact Nat.gcd_pos_of_pos_left _ (Int.natAbs_pos.mpr h)

/-- Homogeneity: `gcd(k*a, k*b) = |k| * gcd(a, b)`. -/
theorem gcd_homogeneous (k a b : Int) : gcd (k * a) (k * b) = k.natAbs * gcd a b := by
  rw [gcd_eq, gcd_eq, Int.natAbs_mul, Int.natAbs_mul]; exact Nat.gcd_mul_left _ _ _

/-- The result never exceeds the larger operand magnitude, so safe inputs give a safe result. -/
theorem gcd_le_max (a b : Int) : gcd a b ≤ max a.natAbs b.natAbs := by
  rw [gcd_eq]
  rcases Nat.eq_zero_or_pos a.natAbs with h | h
  · rw [h, Nat.gcd_zero_left]; exact Nat.le_max_right _ _
  · exact Nat.le_trans (Nat.gcd_le_left _ h) (Nat.le_max_left _ _)

/-! ## Composition and stability of integer arithmetic -/

theorem clamp_translate (x lo hi d : Int) :
    clamp (x + d) (lo + d) (hi + d) = clamp x lo hi + d := by
  unfold clamp; omega

theorem clamp_nonexpansive (x y lo hi : Int) (h : x ≤ y) :
    clamp y lo hi - clamp x lo hi ≤ y - x := by
  unfold clamp; omega

theorem clamp_intersection (x a b c d : Int) (hab : a ≤ b) (hbc : b ≤ c) (hcd : c ≤ d) :
    clamp (clamp x a c) b d = clamp x b c ∧ clamp (clamp x b d) a c = clamp x b c := by
  unfold clamp; omega

theorem clamp_disjoint (x a b c d : Int) (hab : a ≤ b) (hbc : b < c) (_hcd : c ≤ d) :
    clamp (clamp x a b) c d = c ∧ clamp (clamp x c d) a b = b := by
  unfold clamp; omega

theorem clamp_reflect (x lo hi : Int) (h : lo ≤ hi) :
    clamp (-x) (-hi) (-lo) = -(clamp x lo hi) := by
  unfold clamp; omega

theorem clamp_fixed_iff (x lo hi : Int) (h : lo ≤ hi) :
    clamp x lo hi = x ↔ lo ≤ x ∧ x ≤ hi := by
  unfold clamp; omega

theorem mul_sub_distrib (a b c : Int) : mul a (sub b c) = sub (mul a b) (mul a c) := by
  unfold mul sub
  exact Int.mul_sub a b c

theorem opposite_sign_sum_safe (a b : Int) (ha : Safe a) (hb : Safe b) (h₁ : a ≤ 0) (h₂ : 0 ≤ b) :
    Safe (add a b) := by
  unfold Safe at *
  unfold add
  omega

theorem gcd_zero_iff (a b : Int) : gcd a b = 0 ↔ a = 0 ∧ b = 0 := by
  constructor
  · intro h
    constructor
    · apply Classical.byContradiction
      intro ha
      have := gcd_pos_of_left a b ha
      omega
    · apply Classical.byContradiction
      intro hb
      have := gcd_pos_of_left b a hb
      rw [gcd_comm] at h
      omega
  · rintro ⟨rfl, rfl⟩
    exact gcd_zero_left 0

end SmithersVerify.Math
