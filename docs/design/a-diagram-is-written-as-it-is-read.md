---
base: c01a848f82485ffe79ab0630ae55d26f8a1c9ab9
sources:
  - { id: S1, kind: decision, said: "workflow.mmd stays the only source of truth: a person understands a drawing, not YAML, as canvas tools and system-design interviews show. Decided 2026-11-05" }
  - { id: S2, kind: decision, said: "the accepted subset is six flat line forms an agent edits as well as YAML, so an agent edits workflow.mmd directly and there is no import of YAML. Decided 2026-11-05" }
  - { id: S3, kind: decision, said: "a structured view is printed, read-only, for tools and future importers, and to show beside the shape what only the declaration knows. Decided 2026-11-05" }
  - { id: S4, kind: reference, ref: "docs/design/a-workflow-is-a-mermaid-diagram.md", said: "the diagram is the shape and the decisions are code; labels are prose; export prints the file" }
  - { id: S5, kind: code, ref: "packages/core/src/diagram.ts", symbol: "readDiagram", said: "the reader yields states, initial, terminal, the five classes, calls, forks, state labels and transitions, and refuses what it cannot map" }
  - { id: S6, kind: code, ref: "packages/core/src/diagram.ts", symbol: "markState", said: "nothing writes a Diagram back to Mermaid; the only text produced is the file read, plus a marked class" }
  - { id: S7, kind: reference, ref: "plans/the-workflows-are-seen-everywhere.md", said: "the canvas saves an edited diagram only when the subset reads it, which needs a writer the core does not have" }
  - { id: S8, kind: reference, ref: "plans/an-event-is-a-reason-to-look.md", said: "a label naming a published event is read; every other label stays prose" }
  - { id: S9, kind: decision, said: "the writer lives in the core with no dependency, and keeps the lines amy does not read (comments, classDef, other classes, front matter) in place" }
  - { id: S10, kind: decision, said: "amy workflow export <name> --yaml prints states with label and classes, initial, terminal, transitions with label or event:, calls, forks, and an about: block of name, ports, phases and brief sections" }
  - { id: S11, kind: reference, ref: "plans/the-command-line-holds-no-rule.md", said: "the command-line migration will expose built-ins through the services contract; it has not landed yet" }
  - { id: S12, kind: decision, said: "export --yaml is an output format of the existing workflow export command; put the format in a reusable typed function so the later services migration exposes that same implementation, not a second export" }
  - { id: S13, kind: decision, said: "the writer refuses, naming it, a Diagram the reader could not produce: a state name outside NAME or RESERVED, a description with a double quote or newline, or a transition label with a newline or edge whitespace. Decided 2026-11-08" }
  - { id: S14, kind: decision, said: "a line amy does not read (a note, a style, a class or classDef assignment, any other) that names a state the edit removed is dropped; a new state's lines are written after the last transition. Decided 2026-11-08" }
  - { id: "S15", kind: "decision", said: "Decided 2026-12-01: Mermaid-first is a product constraint; a standard renderer must understand the shape with no Amy extension installed. Bindings describe behavior, never topology; YAML and JSON are disposable read-only projections." }
touches:
  - packages/core/src/diagram.ts
  - packages/core/src/index.ts
  - packages/core/src/plugin.ts
  - packages/core/src/define-workflow.ts
  - packages/core/tests/diagram-writer.test.ts
  - packages/core/tests/diagram-writer.property.test.ts
  - packages/core/tests/diagram-mermaid.test.ts
  - packages/core/tests/diagrams.ts
  - packages/cli/tests/workflow-export.test.ts
  - docs/reference/cli.md
  - docs/manifest.json
  - docs/concepts/workflows.md
  - packages/cli/src/workflow.ts
  - packages/cli/src/index.ts
  - registry/core.json
  - registry/cli.json
  - .changeset/a-diagram-is-written-as-it-is-read.md
criteria:
  - { id: "A1", statement: "for every diagram the reader accepts, writing it and reading it back gives the same states, classes, calls, forks, labels and transitions, in the order the lines draw them", proof: "property:packages/core/tests/diagram-writer.property.test.ts#a_label_is_dropped", sources: [S1, S5, S6, S7, S9], done: true }
  - { id: "A2", statement: "for every accepted diagram, writing it keeps every line amy does not read, in its place, except one naming a state the edit removed", proof: "property:packages/core/tests/diagram-writer.property.test.ts#an_unread_line_is_lost", sources: [S9, S14], done: true }
  - { id: "A3", statement: "export --yaml on the shipped workflows prints states, classes, transitions, events, calls, forks and about (name, every declared port, phases, brief sections), writes no file, mounts no runtime, and its help says the shape is edited in workflow.mmd", proof: "test:packages/cli/tests/workflow-export.test.ts", sources: [S2, S3, S4, S8, S10, S11, S12], done: true }
  - { id: "A4", statement: "the writer refuses a reserved or malformed name, a duplicate state, a class naming an undrawn state, no terminal state, an unusable description or label, or a fork its transitions do not draw, naming it, and writes nothing", proof: "test:packages/core/tests/diagram-writer.test.ts", sources: [S5, S13], done: true }
  - { id: "A5", statement: "removing a state drops every unread line naming it, so the written file reads back with no refusal; a state added by the edit has its lines after the last transition", proof: "property:packages/core/tests/diagram-writer.property.test.ts#an_orphaned_line_is_kept", sources: [S9, S14], done: true }
  - { id: "A6", statement: "Round-trip fixtures include labelled step outcomes, calls, waiting and attention, forks, joins and notes, with no executable expressions in labels; every diagram is accepted by the Mermaid parser oracle and the Amy reader with equivalent topology, and unsupported constructs fail.", proof: "property:packages/core/tests/diagram-writer.property.test.ts#a_label_is_dropped", sources: ["S1","S4","S9","S15"], done: true }
crosses:
  - { mechanism: diagram, answer: works, proof: "deferred:A1, A2, A4, A5; the writer is proven against the reader including step roles" }
  - { mechanism: workflow-tooling, answer: works, proof: "deferred:A3; export gains a format, check is unchanged" }
  - { mechanism: calls, answer: works, proof: "deferred:A1; a composed workflow keeps the caller's `ports` through the composition, and each callee carries the ones it declares" }
  - { mechanism: hooks, answer: works, proof: "deferred:A3; the declared needs are read where the workflow is built, beside the hooks, and no hook reads them" }
  - { mechanism: mount-and-capabilities, answer: works, proof: "deferred:A3; a workflow registered by hand declares no needs and carries no `ports`, so the printed view falls back to the ports its catalogue names" }
guarantee:
  - { holds: "workflow.mmd is the only stored shape; the structured view exists only as printed output", not_against: "a person who saves export's output and edits it by hand" }
  - { holds: "anything the writer writes, the reader reads back with the same states, ends, arrows, classes, descriptions and forks, in the order the lines that survive give them", not_against: "a diagram the reader accepts that misdraws what the person meant" }
  - { holds: "the writer only writes a Diagram the reader could have produced, and refuses one it would read back as a different diagram", not_against: "a Diagram built by hand that is valid but draws something other than the person meant" }
failures:
  - { step: write, when: "the Diagram holds a name or label the reader could not have produced", goes_to: "refused naming it; the file is not touched" }
  - { step: export, when: "the workflow has no diagram", goes_to: "the message export gives today" }
cut:
  - "YAML as an authored or stored source: refused (S1)"
  - "import of YAML back into a diagram: refused, an agent edits the diagram (S2)"
  - "when: conditions read from prose labels: a-decision-is-asked-of-a-port's"
  - "importers of other tools' formats: later, and they target the printed view"
exit: "an agent adds a state by editing workflow.mmd and amy workflow check names the decision left to write; export --yaml prints the shape beside its ports; and the writer round-trips every accepted diagram"
---
# A diagram is written as it is read
The diagram is the shape a person draws and an agent edits. The core gains the writer the reader never had, and export prints the shape structured, read-only, beside the ports the declaration needs rather than the ones a catalogue names.

## Portability is the constraint

Writing draws each line where it stood, so a state keeps the place the first line naming it gave it, an edit that took that line moves it later without changing what the diagram means, and a note is prose whole, body and all. What the writer drew is read back before it is returned: a fork, class, end or label it would read back differently is refused, naming it, rather than normalized. Do not add an alternative stored graph, YAML import, JSON machine spec or a proprietary expression syntax inside labels: structured edit requests are operations on the existing Mermaid file, not an alternative authoring format. Preserve the process for a human or agent reading the file outside amy, while acknowledging that execution bindings and custom classes require amy. Use the existing CLI implementation until the services contract migration lands; expose a shared typed export function to that migration.
