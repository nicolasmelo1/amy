---
"@amykit/plugin-file-brief-store": patch
---

Replace `fs-ext`'s `flock` with `@amykit/core`'s `takeLock` so installing `@amykit/cli` requires no native compiler or `node-gyp`.
