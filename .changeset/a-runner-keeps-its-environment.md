---
"@amykit/core": patch
---

**A runner keeps the environment it is given.**

`NodeCommandRunner` no longer lays a caller's environment over this process's own.
A caller that builds a whole environment for a child means it: a key it left out
stays out, instead of arriving from the process that spawned the child, and only a
caller that passes none inherits this process's environment. This is what keeps one
profile's child from seeing a sibling's keys.
