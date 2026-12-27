---
title: Harnesses, the ladder and skills
description: Which agent CLI does a step, where a step goes when that one fails or hits its limit, and how a named skill answers instead.
group: How it works
order: 10
---

# Harnesses, the ladder and skills

A **harness** is one coding agent CLI reduced to the part that differs between
them: `ask(prompt, cwd, context)`, answered with the text and an account of
the run. The account says how it went (`completed`, `failed`, `rate-limited`
or `abandoned`), which harness and model ran, the tokens, and the cost when
one is known. Nothing in the port names a ticket or a review: every workflow
asks through the same thing.

`@amykit/plugin-claude`, `@amykit/plugin-codex`,
`@amykit/plugin-hermes-agent` and `@amykit/plugin-antigravity` ship, one per
CLI, each on a [pinned minor](../../docs/design/harness-contracts-auto-pr.md)
([antigravity in core](../../docs/design/antigravity-plugin-in-core.md)).

## Harnesses contribute, the relay mounts

A port has one owner, so no harness plugin mounts the `agent` port. Each one
**contributes** a harness per model tier to the `harness` collection, and
`@amykit/plugin-agent-relay` mounts `agent` over whatever was contributed.

```text
plugin-claude ─┐
plugin-codex  ─┼──▶ the `harness` collection ──▶ agent-relay ──▶ the `agent` port
plugin-hermes ─┘
```

A single-harness install goes through the same relay. Each harness also
contributes a usage reader, which is how `amy budget` shows what each
subscription has left before the ledger. Why:
[a harness shows what is left](../design/a-harness-shows-what-is-left.md).

Claude Code reports its own account windows when asked for `get_usage` over a
short-lived print-mode child, so the Claude reader asks it and never reads a
credential of the operator's. Why:
[Claude's usage is read without its token](../design/claudes-usage-is-read-without-its-token.md).

## Writing a harness plugin

Implement `Harness`, then contribute it with `contributeTiers`, which names
each tier `harness:model` so a ladder means the same thing whichever plugin
wrote it:

```ts
import { definePlugin, type AskContext, type Harness, type HarnessReply } from "@amykit/core";
import { contributeTiers } from "@amykit/agent-kit";

class EchoHarness implements Harness {
  readonly name = "echo";
  constructor(private readonly model: string) {}

  async ask(prompt: string, _cwd: string, _context?: AskContext): Promise<HarnessReply> {
    return {
      text: prompt,
      run: { outcome: "completed", harness: this.name, model: this.model, costSource: "unknown", durationMs: 0, output: prompt },
    };
  }
}

export const plugin = definePlugin({
  name: "@you/plugin-echo",
  configSchema: {
    models: { type: "string[]", description: "the model tiers, cheapest first", default: [] },
  },
  register(registry, ctx) {
    contributeTiers(registry, { harness: "echo", models: ctx.config.models, make: (model) => new EchoHarness(model) });
  },
});
```

A real harness spawns its CLI through `ctx.runner`, so `amy stop --all` can end
it. It reports `rate-limited` only from a structured signal the CLI gives,
never by reading its error text. See [Write a plugin](../guides/write-a-plugin.md).

## The ladder

```yaml
agent:
  ladder: [claude:sonnet, claude:opus, codex:gpt-5]
  ladderByStep:
    triage: [claude:haiku]
```

Cheapest first. Naming a harness in a ladder is what mounts it, so the ladder
is where an operator says which agents they have. A name nobody contributed is
refused at boot, listing what was contributed: a typo would otherwise make the
ladder shorter than the operator thinks, and the first sign would be work
escalating for no reason. `ladderByStep` gives one step its own ladder,
because reading a ticket and writing the change are different jobs.

### After a rung does not work out

The relay does not retry blindly. Each outcome moves differently:

| Outcome | What the relay does | Why |
| :-- | :-- | :-- |
| `completed` | Stops. | It worked. |
| `failed` | Next rung in order: the next model of the same harness, then the next harness. | It may be a capability problem, so both axes are tried. |
| `rate-limited` | Skips every remaining rung of that harness. | A stronger model behind the same quota is still behind it. |
| `abandoned` | Stops. | The binary is missing, or `amy stop` killed the child, and starting a fresh one would undo the stop. |

`amy doctor` catches a missing binary before any work is touched. Every move
up the ladder is logged as `agent.handoff`, saying which axis moved.

Claude stops a turn that repeats calls, answers or errors without progress.
The run fails, so the relay can climb. For intentional polling, set
`stopInCircles: false` in the Claude plugin. Why: [a run that goes in circles stops](../design/a-run-that-goes-in-circles-stops.md).

### A reply that completed and still does not hold

A run can finish and still not be the answer: a review that ended without
saying whether it approved, an implementation that names nothing it would
change. A step hands the relay a `verify`, which judges the reply while there
is a rung above the one that answered; a reply it turns to `failed` climbs, and
the note the next rung receives carries the reason rather than "did not
succeed".

No step verifies by default. A run that completed is the answer of the rung
that gave it, and `@amykit/agent-kit`'s `judgeStep` and `implementStep` take it
as it comes: an answer without the JSON object the step asked for fails the
action where it is read, and a run that changed no file completes with the
agent's own words as its reason. A step that wants a climb on either declares
the `verify` that says so, and that one is the verdict.

A step whose work has come back from the same origin before begins higher: the
ask carries `rung`, and the relay starts there instead of paying for the first
answer again. Every origin of new work is configured the same way, and the
numbers live in `config.yaml`. See [the escalation configuration](../start/configuration.md#ceilings).
A workflow author maps `sendsBack` states to `origins` and lists `verified`
states in `verifies`. The mount checks both against the diagram.
[Escalation by origin](../design/a-step-escalates-by-where-its-work-came-back-from.md)
shows the contract.

When the whole ladder is rate-limited, the workflow's action can report that
it did not try. The engine then waits for the provider's reset without
charging an attempt. Why:
[a usage limit is not an attempt](../design/a-usage-limit-is-not-an-attempt.md).

Claude Code says a turn's limit and its reset on the stream the harness reads,
so a run its plan refused arrives as `rate-limited` with that reset rather than
as a failed run with nothing to wait for. Why:
[Claude says its limit while it runs](../design/claude-says-its-limit-while-it-runs.md).

## A run carries only what amy hands it

A harness runs apart from the operator's setup: it reads repository settings
and none of the user's hooks, plugins, memory or skills. A named skill is lent
via the harness's own route (claude `--add-dir`, codex a fresh home and explicit
skill input, hermes `-s` via `external_dirs`), or refused before it runs:
[a skill turn is refused unless the harness can load it](../../docs/design/a-skill-turn-is-refused-unless-the-harness-can-load-it.md).
Read-only steps and tool lists are enforced or refused the same way:
[a run carries only what amy hands it](../design/a-run-carries-only-what-amy-hands-it.md),
[a run handed tools is held to them](../../docs/design/a-run-handed-tools-is-held-to-them.md).

## Skills: who does the step

A step can be handed to a named skill instead of amy asking in its own words:

```yaml
skills:
  address-threads: [/northwind-code-review, /logion]
  triage: [/logion]
```

The skill's invocation goes first and amy's instructions follow, so the answer
comes back in the same shape whoever wrote it. A key must be a step that
reaches the `agent` port, or `chat` for the conversation itself; any other key
is refused. A skill must be installed, meaning a directory holding a `SKILL.md`
under `~/.amy/skills` or the roots the config names, and otherwise the mount
is refused, naming what there was to choose from. A step's skill is looked up
in that order, so amy's own copy is the one a step uses when both hold it.

A harness's own skills are not looked in unless the config asks for them, by
the name of the harness's plugin:

```yaml
harnessSkills:
  claude: true
```

At every `amy run`, `amy tick` and loop pass, each skill under that harness's
own directory is linked into `~/.amy/skills`, one symlink per skill, and
nothing is copied. `false`, or leaving the harness out, removes the links; a
skill amy ships keeps amy's copy. Where the directory is, the harness's plugin
says (`Harness.skillsDirectory`: claude under `~/.claude`, codex under
`~/.agents/skills` or `CODEX_HOME`, hermes under its profile), and a name no
harness plugin mounted, or one whose plugin does not say, is refused at boot.
Written under the relay's own settings, it wins over the top-level one.

Every harness amy ships can be handed a skill, so a skill ladder may name a
step whose harness ladder runs on any of them. A ladder that could reach a
harness which cannot be handed one is refused at boot, naming the step and
the rung, rather than sending the skill's name with nothing behind it.
[a skill reaches every harness](../design/a-skill-reaches-every-harness.md)

A `chat` ladder is what a message may start with:

```yaml
skills:
  chat: [/amy-groom]
```

With that mounted, `/amy-groom <ticket>` in the chat is an `/action` turn
answered with that skill lent to the harness: the commands its answer names
run, and the harness itself stays read-only. The thread keeps the skill, so the
next message needs no prefix; `/new` ends it. A `/skill` the ladder does not
name is answered with the ones it does, and nothing runs.
[A skill is asked for in the chat](../design/a-skill-is-asked-for-in-the-chat.md)
has the whole shape, including how a section with newlines is written.

The skill ladder says **who should do the step**. The harness ladder under it
says **where to go when the one asked could not**. Each skill is tried across
the harness ladder before the next skill gets a turn, and the log says which
axis moved: `harness`, `model` or `skill`.

## amy's own skills

amy is driven from harnesses as well as driving them. Its skills ship inside
`@amykit/cli`, so they always match the amy that ships them, and `amy skills`
installs them into each harness it finds.

<!-- amy:generated skills-index -->

| Skill | When to reach for it |
| :-- | :-- |
| `/amy` | Drive amy, the machine that walks a work ticket from the tracker's working status to a QA handoff, and turns friction it hits into a plan in the repository that friction is about. |
| `/amy-btw` | Capture something said in passing as work amy will actually do — "btw the deps in the api are stale", "also check whether that monitor is still firing" — without opening a ticket and without leaving what you are doing. |
| `/amy-groom` | Groom a feature into the brief a workflow reads before it builds — by reading the ticket and the code at its base, then asking one question at a time, section by section in the order the workflow declares them, until `amy brief check` is green. |
| `/amy-init` | Set amy up on this machine end to end — the state directory, the config, the roster, the plugins it needs installed, the credentials, the notification channel — by reading what is already here and asking only what the machine cannot answer. |
| `/amy-show-me` | Show what an amy workflow is and where its work has got to, visually — the state machine, the path one piece of work took, what is waiting on what. |
| `/amy-status` | Answer "where is my work" from the project's side rather than the machine's — what is open, what amy is working on right now, what is waiting on you, what is stuck — across every workflow at once, as a page you can keep open. |
| `/amy-workflow` | Design a new amy workflow, or change one that exists, by being interrogated one question at a time until the shape is settled, then write it as its own package. |

<!-- amy:end skills-index -->

```sh
amy skills                       # find the harnesses and ask
amy skills --all                 # every harness found, without asking
amy skills --harness claude
amy skills --dir ~/.somewhere    # a harness this does not know
```

A skill does what needs judgement: interrogating a design, reading a config,
choosing what to show. Anything a command can do stays a command, since a
skill wrapping one is a second thing to keep in step.

Changing amy's own codebase is deliberately not a shipped skill. It would sit
in front of people who installed amy to drive their work, describing a
repository they do not have.
