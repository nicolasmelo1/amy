---
---

The `a-plugin-of-your-own` scenario pins the packed `@amykit` closure before npm resolves it, including `file:` dependencies of a profile root, and writes only an override there so the pin is not read as a fork — so a release commit no longer asks the registry for an unpublished version.
