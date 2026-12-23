---
"@amykit/core": patch
"@amykit/cli": patch
---

**A business error is proved by its own example, and the composition recipe runs**

`errors[code].example = { summary, input }` on an operation is printed by `amy contract` under `x-amy-errors` and satisfies `amy workflow check --json` for that error's outcome. The check is declarative: it reads declarations and never runs a handler, so the guides require a behaviour test for the error path. The composition recipe now covers editable source and built packages (rebuild with `npm run build`), with an executable end-to-end proof. The docs check also enforces a written-line limit that counts code and skips generated blocks, and the contributing guide lives in one place.
