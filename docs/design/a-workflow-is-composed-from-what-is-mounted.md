---
base: 000b10e6f493b1792f547cc33822318846a5423f
sources:
  - { id: S1, kind: reference, ref: "docs/design/an-operation-is-a-step.md", said: "Operation bindings are typed TypeScript beside actions and decisions, pinned by contract fingerprint, with bindingsDocument as read-only transport." }
  - { id: S2, kind: reference, ref: "docs/design/a-diagram-is-written-as-it-is-read.md", said: "workflow.mmd is the only authored topology, writeDiagram round-trips every accepted diagram, and export --yaml prints the structured shape." }
  - { id: S3, kind: code, ref: "packages/core/src/operation.ts", symbol: "contractDocument", said: "amy contract emits operation schemas, examples, writes and errors as OpenAPI, without x-amy-fingerprint or per-workflow mount status." }
  - { id: S4, kind: code, ref: "packages/core/src/define-workflow.ts", symbol: "defineWorkflow", said: "defineWorkflow accepts steps and calls, but Workflow does not yet expose declared step bindings for read-only inspection." }
  - { id: S5, kind: code, ref: "packages/cli/src/workflow.ts", symbol: "exportWorkflow", said: "workflow export and workflow check already exist in the CLI; extending them and adding workflow patch reuses them cleanly." }
  - { id: S6, kind: decision, said: "Decided 2026-12-14: add only amy workflow patch; extend amy contract, amy workflow export --json and amy workflow check --json instead of adding discovery, composition or fixture-file commands." }
  - { id: S7, kind: decision, said: "Decided 2026-12-14, extended after review: generated bindings only; calls and custom states stay manual. Writes recheck the revision under the composition lock, publish by rename with rollback reporting restore failures, and keep no journal." }
  - { id: S8, kind: decision, said: "Decided 2026-12-14: keep composition logic in @amykit/core and @amykit/workflow-testkit behind a thin CLI adapter until services migration; prove with a compact private example in examples/workflow-composition/." }
touches:
  - packages/core/src/composition.ts
  - packages/core/src/define-workflow.ts
  - packages/core/src/plugin.ts
  - packages/core/src/operation.ts
  - packages/core/src/index.ts
  - packages/core/tests/composition.test.ts
  - packages/core/tests/composition.property.test.ts
  - packages/workflow-testkit/src/composition.ts
  - packages/workflow-testkit/src/index.ts
  - packages/workflow-testkit/tests/composition.test.ts
  - packages/cli/src/operations/contract.ts
  - packages/cli/src/workflow.ts
  - packages/cli/src/index.ts
  - packages/cli/tests/workflow-composition.test.ts
  - packages/cli/skills/amy-workflow/SKILL.md
  - scripts/docs/sources/packages.ts
  - examples/workflow-composition/package.json
  - examples/workflow-composition/tsconfig.json
  - examples/workflow-composition/README.md
  - examples/workflow-composition/workflow.mmd
  - examples/workflow-composition/bindings.generated.ts
  - examples/workflow-composition/index.ts
  - examples/workflow-composition/tests/walkthrough.test.ts
  - tsconfig.json
  - package-lock.json
  - registry/workflow-composition.json
  - examples/README.md
  - docs/guides/compose-workflows.md
  - docs/guides/write-a-workflow.md
  - docs/reference/cli.md
  - docs/catalog/index.md
  - docs/concepts/architecture.md
  - docs/concepts/plugins.md
  - docs/concepts/workflows.md
  - docs/reference/plugins.md
  - docs/reference/workflows.md
  - docs/start/workflows-and-profiles.md
  - registry/core.json
  - registry/cli.json
  - registry/workflow-testkit.json
criteria:
  - { id: A1, statement: "amy contract emits x-amy-fingerprint on each operation from operationFingerprint, and with --workflow scopes to that profile while marking installed unmounted operations unusable, reusing the single contract projection with no separate discovery command.", proof: "test:packages/cli/tests/workflow-composition.test.ts#contract_projection_and_fingerprint", boundary: unit, falsifiers: [omit_operation_fingerprint, mark_unmounted_operation_usable], sources: [S1, S3, S6], done: true }
  - { id: A2, statement: "amy workflow export --json prints the read-only diagram, declared operationStep bindings, opaque custom states, calls, source file paths and CAS revision digest derived from existing declarations, without persisting a second graph.", proof: "test:packages/cli/tests/workflow-composition.test.ts#export_json_composition_projection", boundary: unit, falsifiers: [omit_revision_in_export_json, omit_opaque_custom_states], sources: [S1, S2, S4, S5, S6], done: true }
  - { id: A3, statement: "amy workflow patch previews a diff and writes only with --apply and a matching --revision; it validates both files, publishes under the composition lock with rename and rollback, and reports restore failures.", proof: "test:packages/cli/tests/workflow-composition.test.ts#patch_dry_run_cas_and_atomic_apply", boundary: unit, falsifiers: [apply_patch_without_flag, ignore_stale_revision, skip_rollback_on_second_rename_error], sources: [S2, S5, S6, S7], done: true }
  - { id: A4, statement: "amy workflow patch refuses stale revisions, unmounted operations, contract mismatches, unapproved writes, hand-edited bindings and edits or adoption of handwritten states, leaving working files unchanged with stable diagnostics.", proof: "test:packages/cli/tests/workflow-composition.test.ts#patch_refusals_leave_files_unchanged test:packages/core/tests/composition.test.ts#patch_refuses_adopting_a_handwritten_state_as_a_step", boundary: unit, falsifiers: [overwrite_hand_edited_bindings, allow_custom_state_patch], sources: [S1, S2, S7], done: true }
  - { id: A5, statement: "For any valid managed edit and mounted operation contracts, generating bindings.generated.ts is byte-identical across runs, writeDiagram preserves state order and unread lines, and the output parses identically under stock Mermaid and readDiagram.", proof: "property:packages/core/tests/composition.property.test.ts#nondeterministic_bindings_generation", boundary: property, falsifiers: [nondeterministic_bindings_generation, drop_unread_mermaid_line_on_patch], sources: [S1, S2, S7, S8], done: true }
  - { id: A6, statement: "The generated bindings.generated.ts exports typed operationStep declarations consumed by the workflow's single defineWorkflow without importing JSON or rewriting index.ts; a changed operation contract is refused at mount and patch until rebound.", proof: "test:packages/core/tests/composition.test.ts#generated_bindings_mount_and_refuse_drift", boundary: unit, falsifiers: [auto_rebind_changed_contract, emit_invalid_operation_step], sources: [S1, S4, S7, S8], done: true }
  - { id: A7, statement: "amy workflow check --json validates mounted operationStep contracts, exercises compatible operation examples without model or external calls, and reports stable diagnostic codes, state, operation, pointer, repair context and unproved outcomes; an unproved outcome never passes.", proof: "test:packages/workflow-testkit/tests/composition.test.ts#outcome_coverage_and_structured_diagnostics", boundary: unit, falsifiers: [pass_check_with_unproved_outcome, omit_diagnostic_repair_context], sources: [S1, S5, S6, S8], done: true }
  - { id: A8, statement: "The private examples/workflow-composition/ workflow combines a bound operationStep with classifier, a retry edge and an opaque custom state; its walkthrough proves every outcome via workflow-testkit worlds and patches a retry edge while leaving custom code byte-identical.", proof: "test:examples/workflow-composition/tests/walkthrough.test.ts#composition_example_walkthrough_and_retry_patch", boundary: unit, falsifiers: [rewrite_custom_state_on_retry_patch], sources: [S2, S5, S6, S7, S8], done: true }
  - { id: A9, statement: "Given only examples/workflow-composition/workflow.mmd, a stock Mermaid parser reads the full topology, and the amy-workflow skill and guides document the contract, export --json, patch and check --json workflow.", proof: "test:packages/cli/tests/workflow-composition.test.ts#skill_docs_and_stock_mermaid_example", boundary: unit, falsifiers: [stale_skill_command_names], sources: [S2, S6, S7, S8], done: true }
  - { id: A10, statement: "Two concurrent writers of the same revision serialize on one composition lock: exactly one publishes, the other is refused with stale_revision, and the files on disk are the winner's whole pair.", proof: "test:packages/cli/tests/workflow-composition.test.ts#concurrent_writers_serialize_and_keep_the_winner_whole", boundary: concurrency, falsifiers: [ignore_composition_lock], sources: [S7], done: true }
  - { id: A11, statement: "When a second rename fails and restoration also fails, publish reports both the write error and the paths it could not restore instead of swallowing the recovery failure.", proof: "test:packages/cli/tests/workflow-composition.test.ts#publish_reports_a_restore_failure_beside_the_write_that_failed", boundary: unit, falsifiers: [skip_rollback_on_second_rename_error], sources: [S7], done: true }
crosses:
  - { mechanism: workflow-tooling, answer: works, proof: "A2, A3, A7" }
  - { mechanism: mount-and-capabilities, answer: works, proof: "A1, A4, A6" }
  - { mechanism: diagram, answer: works, proof: "A5, A8, A9", obligations: { round-trip: "A5", ordering: "A5", preservation: "A5, A8", independent-oracle: "A5, A9" } }
  - { mechanism: calls, answer: works, proof: "A2, A4; calls remain handwritten, appear read-only in export --json and are refused for managed patch edits" }
  - { mechanism: hooks, answer: n/a, why: "defineWorkflow only exposes declared step bindings for read-only introspection; before, after and interrupt hook execution and outcome folding are unchanged" }
guarantee:
  - { holds: "workflow.mmd is the sole persisted topology and bindings.generated.ts is deterministic TypeScript emitted only for mounted operationSteps without modifying handwritten code.", not_against: "manual edits made outside amy workflow patch or arbitrary TypeScript AST refactoring." }
  - { holds: "Every managed edit validates both files in memory against the expected revision under the composition lock and publishes via temp-file rename with rollback whose restore failures are reported; an unproved outcome never reports a passing check.", not_against: "SIGKILL or power loss between the two renames, which fails loudly at the next mount or check rather than corrupting silently." }
failures:
  - { step: patch, when: "stale revision, unmounted operation, contract mismatch, hand-edited bindings.generated.ts or custom-state edit", goes_to: "refuse with stable diagnostics and leave working files unchanged", criteria: [A3, A4] }
  - { step: apply, when: "the second temp-file rename fails while publishing workflow.mmd and bindings.generated.ts", goes_to: "restore the first file from its in-memory backup and return the error, or report every restore that could not run beside it", criteria: [A3, A11] }
  - { step: check, when: "a declared operationStep outcome has no compatible operation example or walkthrough proof", goes_to: "report unproved diagnostics with repair context and fail instead of passing", criteria: [A7] }
cut:
  - "Visual canvas editor in this slice"
  - "New discovery or composition CLI subcommands: reuse amy contract and amy workflow export --json"
  - "New lock protocols, write-ahead journals or read-time recovery protocols"
  - "Migrating workflow commands into @amykit/services before surface.yaml and CLI migration"
  - "Generating calls, parsing arbitrary TypeScript, persisting JSON bindings, or fixtures.json files"
  - "External-project workflows and unmeasured token-savings claims"
exit: "An agent inspects mounted operations with amy contract, exports bindings and revision via amy workflow export --json, patches workflow.mmd and bindings.generated.ts with amy workflow patch, and checks outcomes via amy workflow check --json."
---
# A workflow is composed from what is mounted

Keep the managed surface minimal: `amy contract` exposes mounted operation fingerprints, `amy workflow export --json` projects the read-only diagram, bindings, opaque custom states and CAS revision, `amy workflow patch` previews diffs and atomically writes `workflow.mmd` and `bindings.generated.ts`, and `amy workflow check --json` checks contracts and outcome coverage.
`bindings.generated.ts` is deterministic TypeScript holding `operationStep` bindings and nothing else, consumed by `defineWorkflow` without rewriting `index.ts`, `calls` or custom code; hand-edited generated files and stale revisions are refused.
Composition logic lives in `@amykit/core` and `@amykit/workflow-testkit` behind a thin CLI adapter so the later `@amykit/services` migration moves no rules.
Prove the surface with a compact private example in `examples/workflow-composition/` whose TypeScript walkthrough proves every outcome through a real mount and patches a retry edge without touching custom code.
