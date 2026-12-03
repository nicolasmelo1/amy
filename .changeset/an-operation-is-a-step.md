---
"@amykit/core": minor
---

**An operation is a step: a state marked `step` may bind a mounted operation, and a classifier turns its validated output into the outcome the diagram routes on.**

A binding names the operation, maps its input from the record, the config or the observation by JSON pointer or literal, and keeps the operation's own schema as the only contract: a mount refuses a missing operation, a fingerprint that does not match, a required field left unmapped, an unsupported schema construct and a write claim the binding does not carry. The validated output is saved with the visit and classified on the next look by ordered first-match rules over equality, numeric comparison and presence, with one default; no expression language is evaluated. A declared business error leaves on the edge labelled with its exact code, and an input or output the schema refuses, a throw, or an undeclared error fails the look without selecting one. A JSON bindings file is read as data by `operationSteps`, and a state owned by both the file and the workflow is refused.
