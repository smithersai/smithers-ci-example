/-
`#audit_proof thm` fails the build if `thm` depends on any axiom outside
Lean's three standard ones. `sorry` shows up as `sorryAx`, and `native_decide`
as `Lean.ofReduceBool`, so both are rejected.
-/
import Lean

open Lean Elab Command

elab "#audit_proof " id:ident : command => do
  let name ← liftCoreM <| realizeGlobalConstNoOverloadWithInfo id
  let axioms ← collectAxioms name
  let allowed : List Name := [``propext, ``Classical.choice, ``Quot.sound]
  for a in axioms do
    unless allowed.contains a do
      throwError "audit_proof: {name} depends on non-standard axiom {a}"
