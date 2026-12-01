---
"@amykit/core": minor
"@amykit/cli": minor
---

**An action acts: a turn starting with `/action` asks its harness to write, and is recorded as one `chat.action`.**

Under `/action` the harness is now asked with `readOnly` false, so it can edit files and run its own tools under the writing mode the operator configured for it (claude's `permissionMode`, `acceptEdits` unless set), and the prompt says it may change things and must say what it changed. The answer names the place the turn ran in, the project root or amy's home when the profile has no project, and the files git reports changed there, or says the place is no repository. Every action turn writes one `chat.action` event with its harness, place and outcome, whether the run completed, failed or was refused, and the amy commands its answer names still run afterwards from the fixed list.

A message without `/action` is unchanged: an ask, or a skill turn, is still asked read-only and still writes nothing, so only the message the person marked can change anything.
