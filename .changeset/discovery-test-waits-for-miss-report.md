---
---

`discovery.test.ts` waits for the daemon's "discovery ran out of time" reports before counting them, instead of reading the output pipe the moment the last pass appears in the trace, so the release and Node compatibility runs no longer go red on the race.
