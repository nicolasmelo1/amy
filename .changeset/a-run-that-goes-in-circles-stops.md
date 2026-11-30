---
"@amykit/agent-kit": minor
"@amykit/plugin-claude": minor
---

**A run that goes in circles stops**

Claude Code's stream is read while it prints, so a run that repeats the same
call with the same answer three times is ended at that step instead of spending
its whole turn. The run reads as failed, naming the sign and the call, and is
charged the tokens of the messages it got through. The detector is agent-kit's,
so another harness can use it. `stopInCircles` turns it off for a run waiting on
an answer that does not move.
