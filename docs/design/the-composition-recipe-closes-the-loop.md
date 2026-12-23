---
base: b4e67f81c1246193f13eaaad000e1db4a56ed31b
sources:
  - { id: S1, kind: code, ref: "packages/core/src/composition.ts", symbol: "compositionCheck", said: "the check proves outcomes from example outputs and optional fixtures; a declared business error with no fixture stays unproved, and the CLI supplies no fixtures" }
  - { id: S2, kind: code, ref: "packages/core/src/operation.ts", symbol: "DeclaredError", said: "DeclaredError carries only a description, and x-amy-errors prints only that description, so no example input proves a business error" }
  - { id: S3, kind: code, ref: "packages/cli/src/workflow.ts", symbol: "checkComposition", said: "checkComposition forwards workflow, steps and operations to compositionCheck without fixtures, and workflow check --json calls it" }
  - { id: S4, kind: code, ref: "examples/workflow-composition/index.ts", said: "the example declares ats.unavailable on ats.classify and routes it to STOPPED, while its examples cover only STRONG and WEAK outputs" }
  - { id: S5, kind: reference, ref: "docs/start/quickstart.md", said: "says amy start's loop discovers new work on every pass, while running.md and the generated config say discoverySkipLoops controls the cadence and defaults to 3" }
  - { id: S6, kind: reference, ref: "docs/guides/install-a-plugin.md", said: "says a fork keeps its own source and local edits and must be updated separately, though amy update three-way merges a fork made with --fork" }
  - { id: S7, kind: reference, ref: "docs/guides/compose-workflows.md", said: "names export --json, patch and check --json but gives no complete request.json recipe and no difference between the walkthrough and the composition check" }
  - { id: S8, kind: reference, ref: "docs/guides/write-a-workflow.md", said: "its Compose what is mounted section repeats the commands without the error example, the two check modes or the source and built-package difference" }
  - { id: S9, kind: code, ref: "packages/cli/src/index.ts", symbol: "workflowCommand", said: "the check command says it drives the lifecycle against its stub world and describes --json only as reporting data, hiding the composition check" }
  - { id: S10, kind: decision, said: "Decided 2026-12-22: a business error is proved by errors[code].example = { summary, input } on the operation, printed in x-amy-errors; the check reads its presence without running handlers" }
  - { id: S11, kind: decision, said: "Decided 2026-12-22: guides carry a complete executable recipe, name the check declarative, separate editable source from built packages, and delete deprecated instructions" }
  - { id: S12, kind: reference, ref: "scripts/docs/prose.ts", symbol: "LIMITS", said: "prose LIMITS count characters and exclude code and generated blocks, so docs green does not bound page lines; write-a-workflow is 398 lines and CONTRIBUTING 345" }
  - { id: S13, kind: code, ref: "packages/core/src/composition.ts", symbol: "provedBy", said: "provedBy reads fixtures and example outputs without calling a handler, so a declared error example is a declarative proof and can be unrelated to the handler" }
  - { id: S14, kind: reference, ref: "packages/cli/skills/amy-workflow/SKILL.md", said: "tells agents the patch refuses an operation this workflow does not bring, though the profile's mounted plugins may supply operations" }
  - { id: S15, kind: reference, ref: "examples/workflow-composition/package.json", said: "the published package runs dist/index.js while workflow patch writes bindings.generated.ts beside the diagram, so a compiled copy keeps the old binding until rebuilt" }
touches:
  - packages/core/src/operation.ts
  - packages/core/src/composition.ts
  - packages/core/tests/operation.test.ts
  - packages/core/tests/composition.test.ts
  - packages/cli/src/index.ts
  - packages/cli/tests/workflow-composition.test.ts
  - packages/cli/tests/chat-runs-a-mounted-operation.test.ts
  - packages/cli/skills/amy-workflow/SKILL.md
  - examples/workflow-composition/index.ts
  - examples/workflow-composition/tsconfig.json
  - examples/workflow-composition/tests/walkthrough.test.ts
  - docs/guides/compose-workflows.md
  - docs/guides/write-a-workflow.md
  - docs/guides/install-a-plugin.md
  - docs/start/quickstart.md
  - docs/reference/cli.md
  - docs/development/contributing.md
  - docs/development/documentation.md
  - docs/manifest.json
  - docs/changelog/index.md
  - CONTRIBUTING.md
  - scripts/docs/prose.ts
  - scripts/docs/tests/prose.test.ts
  - registry/core.json
  - registry/cli.json
  - registry/workflow-composition.json
  - .changeset/the-composition-recipe-closes-the-loop.md
criteria:
  - { id: A1, statement: "An operation's declared error carries an optional example with a summary and input, and amy contract prints it under x-amy-errors.", proof: "test:packages/core/tests/operation.test.ts#declared_error_example_is_in_the_contract", sources: [S2, S10], done: true }
  - { id: A2, statement: "The composition check proves a business error outcome only when the operation declares an example for it; without one the outcome stays unproved and the check fails.", proof: "test:packages/core/tests/composition.test.ts#check_proves_a_business_error_from_its_declared_example", sources: [S1, S2, S10], done: true }
  - { id: A3, statement: "amy workflow check --json proves the shipped example's ats.unavailable error and passes, while a workflow whose error has no example fails naming that outcome.", proof: "test:examples/workflow-composition/tests/walkthrough.test.ts#composition_example_walkthrough_and_retry_patch test:packages/cli/tests/workflow-composition.test.ts#business_error_coverage_through_the_cli", sources: [S1, S3, S10], done: true }
  - { id: A4, statement: "The shipped example executes its declared error: the handler returns ats.unavailable, the step records that code and the walkthrough moves TRIAGE to STOPPED; removing fail makes the test fail.", proof: "test:examples/workflow-composition/tests/walkthrough.test.ts#composition_example_walks_a_declared_business_error_to_stopped", falsifiers: [skip_ats_unavailable_failure], sources: [S4, S13], done: true }
  - { id: A5, statement: "The composition recipe runs end to end on editable source and on a built package: export, request, preview, apply and check, and a new process uses the changed binding after rebuild.", proof: "test:examples/workflow-composition/tests/walkthrough.test.ts#composition_recipe_patches_source_binding_end_to_end test:examples/workflow-composition/tests/walkthrough.test.ts#composition_recipe_patches_built_package_after_rebuild", sources: [S7, S11, S15], done: true }
  - { id: A6, statement: "The guides and agent skill carry the recipe, name the check declarative, separate editable source from built packages with the build step, and drop stale quickstart, fork and mounted-operation wording.", proof: "test:packages/cli/tests/workflow-composition.test.ts#guides_walk_the_whole_composition_recipe", sources: [S5, S6, S7, S8, S9, S14], done: true }
  - { id: A7, statement: "The docs check counts written lines including code, skips generated blocks and front matter, and fails a page over its line limit; the consolidated guides fit it.", proof: "test:scripts/docs/tests/prose.test.ts#line_limit_counts_code_and_skips_generated_blocks", sources: [S12, S11], done: true }
crosses:
  - { mechanism: workflow-tooling, answer: works, proof: "A3, A4, A5" }
  - { mechanism: diagram, answer: n/a, why: "no workflow.mmd changes; the example diagram already draws the ats.unavailable edge" }
  - { mechanism: mount-and-capabilities, answer: n/a, why: "operation declarations gain documentation data only; contract fingerprints, mount checks and writes do not move" }
guarantee:
  - { holds: "A declared business error is proved declaratively by its own example and executed by a behaviour test, the guides and skill match the shipped commands and build step, and no hand-written page exceeds its line limit.", not_against: "whether the declared example input itself triggers the handler: the check reads declarations, and the behaviour test uses its own input." }
failures:
  - { step: check, when: "a declared business error has no example on the operation", goes_to: "amy workflow check --json fails naming the outcome and the operation", criteria: [A2] }
cut:
  - "a fixtures file, a new proof command or a CLI flag for composition fixtures"
  - "changing any workflow.mmd or regenerating bindings for the example"
exit: "Following the guide runs export to patch apply and check; a behaviour test executes the error path, a built package gets rebuilt, pages fit their line limit, and stale wording is gone."
---
# The composition recipe closes the loop

A business error is proved by its operation's declared example and executed by a behaviour test; the guides, the agent skill and the docs line limit match what ships.
