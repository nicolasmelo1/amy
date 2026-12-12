---
"@amykit/cli": patch
---

A failed scheduled update no longer holds the daemon: a clean rollback drops its
marker and the loop starts on the version that booted, while a half-moved install
keeps being refused by name. The update's boot check mounts each profile in its
own child with that profile's environment, and an unqualified `amy stop` ends
every background workflow, not only the default.
