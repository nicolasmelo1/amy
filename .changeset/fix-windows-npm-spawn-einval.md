---
"@amykit/cli": patch
---

Fix `spawn EINVAL` when running npm on Windows by invoking `npm-cli.js` via `process.execPath` without a shell across all CLI commands (`add`, `update`, `fork`, `workflow-add`, and plugin installs).
