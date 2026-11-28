---
base: 08630284ce43e13d2e4d9ff49bae3e146e623b8b
sources:
  - { id: S1, kind: code, ref: "plugins/telegram/src/TelegramConversation.ts", symbol: "callbackContext", said: "callback routing currently requires the Telegram message before it resolves topic ownership and the durable ask" }
  - { id: S2, kind: ticket, said: "a live Telegram button press carried callback data but omitted message; the bot acknowledged it as no longer open and recorded no choice" }
  - { id: S3, kind: decision, said: "recover the origin only from a unique saved ask in a live topic belonging to the callback sender; keep the normal explicit-message checks" }
touches:
  - plugins/telegram/src/TelegramConversation.ts
  - plugins/telegram/tests/TelegramConversation.asks.test.ts
  - plugins/telegram/tests/stand-in.ts
  - docs/guides/the-chat.md
  - docs/changelog/index.md
  - docs/manifest.json
  - registry/plugin-telegram.json
  - .changeset/telegram-press-recovers-its-question.md
  - .software-factory/evidence/nothing-is-lost.json
  - .software-factory/evidence/nothing-is-lost-run.json
criteria:
  - { id: A1, done: true, statement: "a callback with no message reaches its existing ask through a shared poller, stores the choice once, removes the original keyboard, and remains readable after restart", proof: "test:plugins/telegram/tests/TelegramConversation.asks.test.ts", sources: [S1, S2, S3] }
  - { id: A2, done: true, statement: "callbacks without a unique live ask for their sender are refused, including valid button data supplied by a different user", proof: "test:plugins/telegram/tests/TelegramConversation.asks.test.ts", sources: [S3] }
crosses:
  - { mechanism: agent-replies, answer: works, proof: "A1, A2" }
  - { mechanism: profiles-and-state, answer: works, proof: "A1, A2" }
  - { mechanism: process-locks, answer: works, proof: "A1" }
guarantee:
  - { holds: "a known operator can answer an existing uniquely identified question when Telegram omits its message", not_against: "a missing or ambiguous ask or a different sender" }
exit: "the captured callback shape is reproduced in regression tests, the normal Telegram ask suite passes, and the active evidence gate is rerun"
---

# A Telegram press reaches its question

Telegram's [CallbackQuery](https://core.telegram.org/bots/api#callbackquery) allows the message object to be absent. A live button press arrived without that object, so Amy rejected a valid choice. Resolve this shape from the sender's registered topics and the durable ask key. Preserve the normal routing for callbacks that carry a message and the existing save-before-acknowledgment order.
