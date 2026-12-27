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
#audit_proof Format.percent_rounding
#audit_proof Format.percent_adjacent
#audit_proof Format.percent_first_full
#audit_proof Format.signed_percent_drift
#audit_proof Format.signed_percent_zero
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

#guard Format.percentString1024 0 == "0.0%"
#guard Format.percentString1024 64 == "6.3%"
#guard Format.percentString1024 128 == "12.5%"
#guard Format.percentString1024 1024 == "100.0%"
#guard Format.signedPercentString1024 (-1024) == "-100.0%"
#guard Format.signedPercentString1024 (-64) == "-6.3%"
#guard Format.signedPercentString1024 0 == "0.0%"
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

#audit_proof Math.clamp_translate
#audit_proof Math.clamp_nonexpansive
#audit_proof Math.clamp_intersection
#audit_proof Math.clamp_disjoint
#audit_proof Math.clamp_reflect
#audit_proof Math.clamp_fixed_iff
#audit_proof Math.mul_sub_distrib
#audit_proof Math.opposite_sign_sum_safe
#audit_proof Math.gcd_zero_iff

#audit_proof Format.duration_center
#audit_proof Format.duration_open_bucket
#audit_proof Format.duration_strict_gap
#audit_proof Format.duration_adjacent_step
#audit_proof Format.bytes_add_block
#audit_proof Format.bytes_quarter_tie
#audit_proof Format.bytes_same_bucket_span
#audit_proof Format.bytes_first_scaled_bucket

#audit_proof Cli.summarize_transfer
#audit_proof Cli.summarize_cancel
#audit_proof Cli.summarize_merge_stages
#audit_proof Cli.summarize_same_tenths_span
#audit_proof Cli.banner_append

#audit_proof Replay.rerun_duplicate
#audit_proof Replay.rerun_batch_order
#audit_proof Replay.rerun_monotone
#audit_proof Replay.isolated_test_edits
#audit_proof Replay.reference_edit_only_campaign
#audit_proof Replay.lint_edit_only_lint
