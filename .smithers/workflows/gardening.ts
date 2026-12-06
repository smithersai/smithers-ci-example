import { Flow } from "@smthrs/flow"
import { Node } from "@smthrs/plan"
import { CiJob } from "@smthrs/sandbox"
import { Schema } from "effect"

const promptCheck = CiJob.make("gardening-prompt", {
  steps: [
    {
      name: "verify-prompt",
      run: "test -s .smithers/prompts/gardening.md && head -n 5 .smithers/prompts/gardening.md"
    }
  ]
})

const testAndLint = CiJob.make("test-and-lint", {
  steps: [
    { name: "test-math", run: "npm run test:math" },
    { name: "test-format", run: "npm run test:format" },
    { name: "test-cli", run: "npm run test:cli" },
    { name: "test-fuzz", run: "npm run test:fuzz" },
    { name: "bench-smoke", run: "npm run bench -- --smoke" },
    { name: "lint", run: "npm run lint" }
  ]
})

const manifestCheck = CiJob.make("manifest-check", {
  steps: [
    {
      name: "verify-factory-and-home-json",
      run: "node -e 'const fs = process.getBuiltinModule(\"node:fs\"); const f = JSON.parse(fs.readFileSync(\".smithers/factory.json\", \"utf8\")); const h = JSON.parse(fs.readFileSync(\".smithers/home.json\", \"utf8\")); if (f.apiVersion !== 1 || !Array.isArray(f.contributes?.triggers) || !Array.isArray(h.sections)) process.exit(1); console.log(\"Manifests OK:\", f.contributes.triggers.length, \"triggers\");'"
    }
  ]
})

export default Flow.make("gardening", {
  description: "Daily smithers-ci-example gardening: verify prompt, run math/format/cli unit & invariant tests, lint, and check factory manifests.",
  capabilities: ["sandbox:job"],
  modelInvocable: true,
  payload: {
    run: Schema.String,
    repo: Schema.String,
    sha: Schema.String,
    ref: Schema.String,
    event: Schema.String
  },
  success: Schema.Struct({
    promptCheck: CiJob.Result,
    testAndLint: CiJob.Result,
    manifestCheck: CiJob.Result
  }),
  body: (run) =>
    Node.all({
      promptCheck: promptCheck.call(run),
      testAndLint: testAndLint.call(run),
      manifestCheck: manifestCheck.call(run)
    })
})
