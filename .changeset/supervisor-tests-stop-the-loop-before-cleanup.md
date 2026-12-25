---
---

The supervisor tests no longer remove a scratch directory before the loops logging into it are stopped, and an update test retries removing its home while a detached loop is still exiting, so CI no longer fails with `ENOTEMPTY` during cleanup.
