---
"@amykit/cli": patch
---

Preserve the shared daemon PID file for `after-daemon` when unqualified `amy stop` runs with a pending update, remove retired per-profile update exports and duplicated CLI helpers, and wait without a 10s ceiling in `after-daemon`.
