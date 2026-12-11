---
"@amykit/core": patch
"@amykit/plugin-concurrent-engine": patch
---

Test the step-folding guarantees where they are declared.

A hook that reports an outcome the bound step also declares can neither establish
nor overwrite that step's result, and three concurrent lanes keep the folds of the
lanes beside a lane whose outcome cannot be folded.
