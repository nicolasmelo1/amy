---
"@amykit/plugin-telegram": patch
---

**A Telegram press reaches its question**

Telegram may deliver a button press with no message object. Amy resolves such a
press from the one live question its button names among the sender's topics,
saves the same answer, closes the keyboard drawn on that question, and refuses a
press that names none of them or more than one.
