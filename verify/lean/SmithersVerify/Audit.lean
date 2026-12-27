/-
Axiom audit. Every headline theorem is checked to rest only on `propext`,
`Classical.choice` and `Quot.sound`. A `sorry` or `native_decide` anywhere in
a dependency fails `lake build` here.
-/
import SmithersVerify.AuditCmd
import SmithersVerify.Math
import SmithersVerify.Format
import SmithersVerify.Cli
import SmithersVerify.Replay

open SmithersVerify

#audit_proof Math.mul_safe
#audit_proof Math.mul_safe_tight
#audit_proof Math.clamp_bounds
#audit_proof Math.clamp_idempotent
#audit_proof Math.clamp_monotone
#audit_proof Math.clamp_selects
#audit_proof Math.gcdLoop_eq_gcd
#audit_proof Math.gcd_greatest
#audit_proof Math.gcd_homogeneous
#audit_proof Math.gcd_le_max
#audit_proof Format.rne_error
#audit_proof Format.duration_drift
#audit_proof Format.duration_monotone
#audit_proof Format.bytes_tenths_eq
#audit_proof Format.duration_1150_rounds_down
#audit_proof Format.duration_max_safe
#audit_proof Cli.summarize_comm
#audit_proof Cli.summarize_tenths
#audit_proof Replay.rerun_append
#audit_proof Replay.reads_closed
#audit_proof Replay.commit_readme_only
#audit_proof Replay.reuse_sound
#audit_proof Replay.dependsOnly_inhabited

/-! Build-time executable checks of the string renderers against production outputs. -/

#guard Format.durationString 0 == "0ms"
#guard Format.durationString 999 == "999ms"
#guard Format.durationString 1000 == "1.0s"
#guard Format.durationString 1250 == "1.3s"
#guard Format.durationString 1150 == "1.1s"
#guard Format.durationString (-5) == "-5ms"
#guard Format.bytesString 1023 == "1023 B"
#guard Format.bytesString 1024 == "1.0 KB"
#guard Format.bytesString 1536 == "1.5 KB"
#guard Cli.summarize 400 600 == "total=1.0s"
#guard Cli.summarize 1250 250 == "total=1.5s"
#guard Cli.banner "demo" == "smithers-ci-example: demo"
#guard Math.gcd (-18) 24 == 6
