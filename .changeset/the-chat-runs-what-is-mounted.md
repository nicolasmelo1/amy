---
"@amykit/cli": minor
---

The chat's `/action` runs what the machine mounted, not only a fixed list. Every mounted operation that spells `cli` words is a command an answer may name, its positional fields the arguments and its other input fields the flags the command line takes, so a workflow's `papers` operation runs from `/action papers "llm agents"` without a local edit to `CHAT_COMMANDS`. Before, a plugin's command was refused from the chat as "not a command amy runs" although `amy papers` ran it. A built-in command still wins over an operation spelled the same, and an operation nothing mounted is not offered.
