/-
Lean 4 model of `packages/cli/index.mjs`: `summarize` composes `math.add`
with `format.formatDuration`; `banner` prefixes a label.
-/
import SmithersVerify.Math
import SmithersVerify.Format

namespace SmithersVerify.Cli

open SmithersVerify

/-- ``export const summarize = (a, b) => `total=${formatDuration(add(a, b))}`;`` -/
def summarize (a b : Int) : String := "total=" ++ Format.durationString (Math.add a b)

/-- ``export const banner = (name) => `smithers-ci-example: ${name}`;`` -/
def banner (name : String) : String := "smithers-ci-example: " ++ name

/-- Argument order never changes the summary. -/
theorem summarize_comm (a b : Int) : summarize a b = summarize b a := by
  unfold summarize; rw [Math.add_comm]

/-- Below one second in total, the summary prints the exact integer sum. -/
theorem summarize_units (a b : Int) (h : a + b < 1000) :
    Format.formatDuration (Math.add a b) = .units (a + b) := by
  unfold Math.add; exact Format.formatDuration_units _ h

/-- From one second up to the safe-integer limit, the printed tenths are at
    least 10 and within 50 ms of the true total. -/
theorem summarize_tenths (a b : Int) (h0 : 1000 ≤ a + b) (h1 : a + b < 9007199254740992) :
    ∃ n : Nat, Format.formatDuration (Math.add a b) = .tenths n ∧ 10 ≤ n ∧
      100 * n ≤ (a + b).toNat + 50 ∧ (a + b).toNat ≤ 100 * n + 50 := by
  have hlt : (a + b).toNat < 9007199254740992 := by omega
  have hge : 1000 ≤ (a + b).toNat := by omega
  refine ⟨Format.tenthsOfQuotient (a + b).toNat 1000, ?_, ?_, ?_⟩
  · unfold Math.add; exact Format.formatDuration_tenths _ h0
  · exact Format.duration_tenths_ge_10 _ hge hlt
  · exact Format.duration_drift _ hlt

/-- The banner keeps the whole label: its length is the prefix length plus the label length. -/
theorem banner_length (name : String) :
    (banner name).length = "smithers-ci-example: ".length + name.length := by
  unfold banner; exact String.length_append _ _

/-- Moving time between two stages leaves the final text unchanged. -/
theorem summarize_transfer (a b d : Int) : summarize (a + d) (b - d) = summarize a b := by
  unfold summarize Math.add
  rw [show a + d + (b - d) = a + b by omega]

theorem summarize_cancel (a : Int) : summarize a (-a) = "total=0ms" := by
  unfold summarize Math.add
  rw [show a + -a = 0 by omega]
  decide

theorem summarize_merge_stages (a b c : Int) :
    summarize (Math.add a b) c = summarize a (Math.add b c) := by
  unfold summarize
  rw [Math.add_assoc]

theorem summarize_same_tenths_span (a b c d : Int) (n : Nat)
    (ha : 1000 ≤ a + b) (hb : a + b < 9007199254740992)
    (hc : 1000 ≤ c + d) (hd : c + d < 9007199254740992)
    (h₁ : Format.formatDuration (Math.add a b) = .tenths n)
    (h₂ : Format.formatDuration (Math.add c d) = .tenths n) :
    c + d ≤ a + b + 100 := by
  obtain ⟨m, hm, _, _, hm'⟩ := summarize_tenths c d hc hd
  obtain ⟨k, hk, _, hk', _⟩ := summarize_tenths a b ha hb
  rw [h₁] at hk
  rw [h₂] at hm
  cases hk
  cases hm
  omega

theorem banner_append (a b : String) : banner (a ++ b) = banner a ++ b := by
  unfold banner
  rw [String.append_assoc]

end SmithersVerify.Cli
