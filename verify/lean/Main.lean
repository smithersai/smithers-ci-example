/-
`smithers-lean-ref`: streaming reference oracle for the Lean <-> JavaScript
differential fuzzer. One query per stdin line, one answer per stdout line.

  add a b | sub a b | mul a b | clamp v lo hi | gcd a b
  dur ms  | bytes n | sum a b | percent1024 n
-/
import SmithersVerify.Math
import SmithersVerify.Format
import SmithersVerify.Cli

open SmithersVerify

def tokensAux : List Char → List Char → List (List Char) → List (List Char)
  | [], cur, acc => (if cur.isEmpty then acc else cur.reverse :: acc).reverse
  | c :: cs, cur, acc =>
    if c == ' ' || c == '\n' || c == '\r' then
      tokensAux cs [] (if cur.isEmpty then acc else cur.reverse :: acc)
    else tokensAux cs (c :: cur) acc

def parseNat (cs : List Char) : Option Nat :=
  if cs.isEmpty then none
  else cs.foldlM (fun acc c => if c.isDigit then some (acc * 10 + (c.toNat - 48)) else none) 0

def parseInt : List Char → Option Int
  | '-' :: cs => (parseNat cs).map (fun n => -(Int.ofNat n))
  | cs => (parseNat cs).map Int.ofNat

def respond (line : String) : String :=
  match tokensAux line.toList [] [] with
  | op :: args =>
    match String.ofList op, args.mapM parseInt with
    | "add", some [a, b] => toString (Math.add a b)
    | "sub", some [a, b] => toString (Math.sub a b)
    | "mul", some [a, b] => toString (Math.mul a b)
    | "clamp", some [v, lo, hi] => toString (Math.clamp v lo hi)
    | "gcd", some [a, b] => toString (Math.gcd a b)
    | "dur", some [ms] => Format.durationString ms
    | "bytes", some [n] => Format.bytesString n
    | "percent1024", some [n] =>
      if -1024 ≤ n ∧ n ≤ 1024 then Format.signedPercentString1024 n else "error"
    | "sum", some [a, b] => Cli.summarize a b
    | _, _ => "error"
  | [] => "error"

partial def loop (stdin stdout : IO.FS.Stream) : IO Unit := do
  let line ← stdin.getLine
  if line.isEmpty then return
  stdout.putStrLn (respond line)
  loop stdin stdout

def main : IO Unit := do
  let stdin ← IO.getStdin
  let stdout ← IO.getStdout
  loop stdin stdout
  stdout.flush
