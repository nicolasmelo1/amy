# What the `circles` gate replays

The scenario in `../circles-scenario.sh` drives the built `@amykit/plugin-claude`
over a stand-in `claude` that prints one of these recordings, one line at a
time, exactly as the CLI prints `stream-json`.

## Where each recording comes from

- `stream-in-circles.jsonl`, `stream-polling.jsonl`, `stream-fragmented.jsonl`,
  `stream-list.jsonl`, `stream-same-error.jsonl` are **synthetic**. They are
  written in the shape of
  `plugins/claude/tests/fixtures/stream-completed.jsonl`, which is the captured
  shape of a real run (same `system` init line, same `rate_limit_event`, same
  `assistant`/`user` blocks, same `result` envelope), with the number of calls
  and the answers chosen to make each behaviour happen.
- `stream-two-calls.jsonl` is **synthetic** and is the one fixture whose point
  is the boundary itself: one `assistant` event carrying two `tool_use` blocks
  and one `user` event carrying both `tool_result` blocks.

## The guarantee these recordings assume

The CLI prints an assistant message once, with every call it made, and the
`tool_result` lines follow it: one message is one API response, so a message
cannot be answered and then grow another call
(`docs/design/a-run-that-goes-in-circles-stops.md`, S11, and the plan's
`assistant`/`user` block contract).

The parser merges events that share a `message.id` anyway, because a stream
relayed through a proxy can split and reorder lines, and a split costs nothing
to read.

No counterexample to that ordering exists in the protocol this repository
supports. A capture showing one `message.id` split across two `assistant`
events, with a `tool_result` in between, would be the evidence that a
completion state machine is needed; until then, the boundary is the protocol's
own, and this directory records it rather than inventing events the CLI does
not emit.

## Changing anything here re-proves the gate

The gate's activation covers this directory, the scenario and its report, so a
change to a recording invalidates the sealed evidence and `sf check` says so
until the scenario has run again and `sf seal circles` recorded it.
