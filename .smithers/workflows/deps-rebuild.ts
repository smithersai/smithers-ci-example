import { Flow } from "@smthrs/flow"
import { Node } from "@smthrs/plan"
import { CiJob } from "@smthrs/sandbox"
import { Schema } from "effect"

const applyCheck = CiJob.make("smithers-ci-apply-check", {
  steps: [
    {
      name: "check-pinned-and-latest-version",
      run: "pinned=$(grep -Eo 'smithers-ci@[0-9A-Za-z._-]+' .github/workflows/smithers-ci.yml | head -n 1); echo \"Pinned: ${pinned:-unknown}\"; npm view smithers-ci dist-tags --json || true"
    },
    {
      name: "smithers-ci-apply-check",
      run: "pinned=$(grep -Eo 'smithers-ci@[0-9A-Za-z._-]+' .github/workflows/smithers-ci.yml | head -n 1); npx --yes --package=\"${pinned:-smithers-ci@1.0.0-rc.23}\" smithers-ci apply --check",
      timeoutSeconds: 300
    }
  ]
})

const unitAndInvariants = CiJob.make("unit-and-invariants", {
  needs: ["smithers-ci-apply-check"],
  steps: [
    { name: "test-math", run: "npm run test:math" },
    { name: "test-format", run: "npm run test:format" },
    { name: "test-cli", run: "npm run test:cli" },
    { name: "lint", run: "npm run lint" }
  ]
})

export default Flow.make("deps-rebuild", {
  description: "Verify smithers-ci apply --check parity against pinned/updated smithers-ci releases and run all unit/invariant tests and lint.",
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
    applyCheck: CiJob.Result,
    unitAndInvariants: CiJob.Result
  }),
  body: (run) =>
    Node.all({
      applyCheck: applyCheck.call(run),
      unitAndInvariants: unitAndInvariants.call(run)
    })
})
