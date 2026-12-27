/-
Lean 4 model of the replay reuse graph behind `.smithers/WORKSPACE.smithers`.

Smithers CI reruns a target only when a file its last run read has changed.
This file fixes the read set of each generated target (the four baseline CI
steps and the two fuzz steps) from the static import graph of the repository,
and proves (1) the reuse decisions the README replay table reports, and (2)
that reuse is sound: a target that is not rerun would have produced the same
result.

`verify/smt/run_smt_suite.py` extracts the real `import` statements from the
JavaScript sources and fails if they differ from the `imports` table below.
-/

namespace SmithersVerify.Replay

inductive File where
  | mathIndex | mathTest | formatIndex | formatTest | cliIndex | cliTest
  | lintScript | readme | benchRun | fuzzTest | fuzzCampaign | fuzzReference
  deriving DecidableEq, Repr

inductive Target where
  | math | format | cli | lint | propertySuite | campaign
  deriving DecidableEq, Repr

def Target.all : List Target := [.math, .format, .cli, .lint, .propertySuite, .campaign]

/-- Direct static imports of repository files. -/
def imports : File → List File
  | .mathTest => [.mathIndex]
  | .formatTest => [.formatIndex]
  | .cliTest => [.cliIndex]
  | .cliIndex => [.mathIndex, .formatIndex]
  | .benchRun => [.mathIndex, .formatIndex, .cliIndex, .fuzzReference]
  | .fuzzTest => [.mathIndex, .formatIndex, .cliIndex]
  | .fuzzCampaign => [.mathIndex, .formatIndex, .cliIndex, .fuzzReference]
  | _ => []

/-- Files a target opens directly: its entry script, and for lint every `packages/**/*.mjs`. -/
def entry : Target → List File
  | .math => [.mathTest]
  | .format => [.formatTest]
  | .cli => [.cliTest]
  | .lint => [.lintScript, .mathIndex, .mathTest, .formatIndex, .formatTest, .cliIndex, .cliTest]
  | .propertySuite => [.fuzzTest]
  | .campaign => [.fuzzCampaign]

def step (l : List File) : List File := l ++ l.flatMap imports

/-- Read set: the entry files closed under imports (depth 3 covers the graph). -/
def reads (t : Target) : List File := step (step (step (entry t)))

/-- The reuse decision: rerun when a changed file is in the read set. -/
def rerun (t : Target) (changed : List File) : Bool :=
  changed.any fun f => (reads t).contains f

/-- Batching two change lists reruns a target exactly when either list does. -/
theorem rerun_append (t : Target) (changed₁ changed₂ : List File) :
    rerun t (changed₁ ++ changed₂) = (rerun t changed₁ || rerun t changed₂) := by
  simp [rerun, List.any_append]

/-- `reads` is closed under `imports`: three steps reach the fixed point. -/
theorem reads_closed :
    (Target.all.all fun t => (reads t).all fun f => (imports f).all fun g =>
      (reads t).contains g) = true := by decide

/-! ## The four commits of the README replay table

Each list is in `Target.all` order: math, format, cli, lint, property suite, campaign. -/

/-- `math` edited: `format` is reused; everything that imports `math` reruns. -/
theorem commit_math_edit :
    Target.all.map (fun t => rerun t [.mathIndex, .mathTest]) =
      [true, false, true, true, true, true] := by
  decide

/-- `format` edited: `math` is reused; everything that imports `format` reruns. -/
theorem commit_format_edit :
    Target.all.map (fun t => rerun t [.formatIndex, .formatTest]) =
      [false, true, true, true, true, true] := by
  decide

/-- README only: every target is reused. -/
theorem commit_readme_only :
    Target.all.map (fun t => rerun t [.readme]) =
      [false, false, false, false, false, false] := by
  decide

/-- `cli` edited: `math` and `format` are reused; `cli`, `lint` and both fuzz targets rerun. -/
theorem commit_cli_edit :
    Target.all.map (fun t => rerun t [.cliIndex, .cliTest]) =
      [false, false, true, true, true, true] := by
  decide

/-- The benchmark is outside every read set: editing it reruns nothing. -/
theorem bench_never_invalidates :
    Target.all.map (fun t => rerun t [.benchRun, .readme]) =
      [false, false, false, false, false, false] := by
  decide

/-- Editing the fuzzers reruns only the fuzz targets: the four baseline steps are reused. -/
theorem fuzz_edit_spares_baseline :
    Target.all.map (fun t => rerun t [.fuzzTest, .fuzzCampaign, .fuzzReference]) =
      [false, false, false, false, true, true] := by
  decide

/-- `cli` depends on both libraries without any hand-written dependency list. -/
theorem cli_reads_both_libraries :
    (reads .cli).contains .mathIndex = true ∧ (reads .cli).contains .formatIndex = true := by
  decide

/-! ## Reuse soundness: zero stale passes -/

/-- A workspace maps each file to its content, abstracted as a digest. -/
abbrev Workspace := File → Nat

/-- The result of a step is a function of the files in `rs` only. -/
def DependsOnly (rs : List File) (run : Workspace → Nat) : Prop :=
  ∀ w w' : Workspace, (∀ f, f ∈ rs → w f = w' f) → run w = run w'

/-- If a target's result depends only on its read set, and the reuse decision
    says "do not rerun", then rerunning would give the same result. -/
theorem reuse_sound (t : Target) (changed : List File) (run : Workspace → Nat)
    (hdep : DependsOnly (reads t) run) (w w' : Workspace)
    (hchg : ∀ f, w f ≠ w' f → f ∈ changed)
    (hreuse : rerun t changed = false) : run w = run w' := by
  apply hdep
  intro f hf
  apply Classical.byContradiction
  intro hne
  have hc : f ∈ changed := hchg f hne
  have hrun : rerun t changed = true := by
    unfold rerun
    exact List.any_eq_true.mpr ⟨f, hc, by simp [hf]⟩
  rw [hreuse] at hrun
  exact Bool.noConfusion hrun

/-- `DependsOnly` is satisfiable for every target: a digest of the read set depends only on it. -/
theorem dependsOnly_inhabited (t : Target) :
    DependsOnly (reads t) (fun w => ((reads t).map w).foldl (· + ·) 0) := by
  intro w w' h
  have : (reads t).map w = (reads t).map w' := List.map_congr_left h
  simp only [this]

/-- Duplicate notifications cannot change a reuse decision. -/
theorem rerun_duplicate (t : Target) (xs : List File) :
    rerun t (xs ++ xs) = rerun t xs := by
  rw [rerun_append]
  cases rerun t xs <;> rfl

theorem rerun_batch_order (t : Target) (xs ys : List File) :
    rerun t (xs ++ ys) = rerun t (ys ++ xs) := by
  rw [rerun_append, rerun_append]
  cases rerun t xs <;> cases rerun t ys <;> rfl

theorem rerun_monotone (t : Target) (xs ys : List File)
    (sub : ∀ f ∈ xs, f ∈ ys) (h : rerun t xs = true) : rerun t ys = true := by
  unfold rerun at *
  obtain ⟨f, hf, hit⟩ := List.any_eq_true.mp h
  exact List.any_eq_true.mpr ⟨f, sub f hf, hit⟩

/-- Editing a test alone must not force reruns of downstream library consumers. -/
theorem isolated_test_edits :
    Target.all.map (fun t => rerun t [.mathTest, .formatTest]) =
      [true, true, false, true, false, false] := by decide

theorem reference_edit_only_campaign :
    Target.all.map (fun t => rerun t [.fuzzReference]) =
      [false, false, false, false, false, true] := by decide

theorem lint_edit_only_lint :
    Target.all.map (fun t => rerun t [.lintScript]) =
      [false, false, false, true, false, false] := by decide

end SmithersVerify.Replay
