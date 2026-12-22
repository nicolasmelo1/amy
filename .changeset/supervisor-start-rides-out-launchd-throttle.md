---
---

The macOS supervisor test retries a supervised start that timed out just as launchd's 30 s respawn throttle was about to bring the agent back, so CI no longer fails on the timing between the CLI's 30 s wait and launchd's throttle.
