# @amykit/plugin-agent-relay

## 0.13.0

### Patch Changes

- Updated dependencies [b8e4622]
  - @amykit/core@0.13.0
  - @amykit/agent-kit@0.13.0
  - @amykit/model-specs@0.13.0

## 0.12.0

### Patch Changes

- Updated dependencies [d4dfd2c]
- Updated dependencies [d4d7565]
  - @amykit/core@0.12.0
  - @amykit/agent-kit@0.12.0
  - @amykit/model-specs@0.12.0

## 0.11.0

### Patch Changes

- Updated dependencies [cb05525]
- Updated dependencies [fee222d]
- Updated dependencies [d08ba32]
- Updated dependencies [54046d3]
- Updated dependencies [fbffe02]
- Updated dependencies [265315f]
- Updated dependencies [d4e9dda]
  - @amykit/core@0.11.0
  - @amykit/agent-kit@0.11.0
  - @amykit/model-specs@0.11.0

## 0.10.0

### Patch Changes

- Updated dependencies [579483d]
- Updated dependencies [e22788f]
- Updated dependencies [82a0e7f]
- Updated dependencies [11f18a8]
- Updated dependencies [8d51be2]
- Updated dependencies [579483d]
  - @amykit/core@0.10.0
  - @amykit/agent-kit@0.10.0
  - @amykit/model-specs@0.10.0

## 0.9.0

### Patch Changes

- a169c23: **A skill reaches every harness.**
  
  A step's skill was lent only to Claude; Codex received `/name` with nothing
  behind it and Hermes refused the turn. Codex now runs under a fresh `HOME` that
  holds only the lent skill, and names it explicitly on `turn/start`; Hermes
  passes `-s <name>` with amy's skill root named in the profile's
  `skills.external_dirs`, and both declare `lendsSkill`. The relay never sends a
  skill's name to a rung it did not hand the skill to, a ladder that could reach
  such a harness is refused at boot, and the conformance suite fails a harness
  that answers a skill turn without declaring it. Codex and Hermes are held to
  their pinned CLI contracts, vendored beside the doubles.
- f4282ca: **Nothing a process writes is lost to another, and no call waits forever.**
  
  `amy run` now discovers before it ticks, through the same pass `amy tick` and the
  daemon use, so a ticket sitting in the world is picked up on the first pass. One
  transport in core gives every request a deadline and counts the body as it
  arrives; Slack, Linear, Telegram and the models.dev refresh go through it. One
  atomic write stages under a name only its writer holds, and notes, tasks and
  records use it: two writers at one instant both survive, and `amy look` changes
  a record under its own lock instead of overwriting the engine's move. The
  Telegram bot takes core's lock, so a stale one is buried through a tombstone
  rather than renamed aside by two processes at once. `config explain`, `workflow
  check` and `workflow export` build their resolver with the profile they act for,
  so a fork is what they read. Three repo-local rules keep each class out: a bare
  `fetch`, a hand-built `.tmp` name and a resolver without its profile.
- Updated dependencies [e7a5a2e]
- Updated dependencies [a169c23]
- Updated dependencies [96edd4a]
- Updated dependencies [fde989b]
- Updated dependencies [1198a21]
- Updated dependencies [1232657]
- Updated dependencies [f4282ca]
- Updated dependencies [fde989b]
  - @amykit/core@0.9.0
  - @amykit/agent-kit@0.9.0
  - @amykit/model-specs@0.9.0

## 0.8.0

### Minor Changes

- 9a9ac0a: **A skill is asked for in the chat.** Grooming needed a terminal: amy's skills
  lived only in a harness's own directory, and the chat knew three commands. Now
  `/amy-groom PROJ-1` works from Slack or Telegram, and the thread goes on.
  
  - **amy owns a copy of the skills it ships.** `amy skills` and every `amy
    update` write every shipped skill into `~/.amy/skills`, whether or not a
    harness directory was chosen; a harness's own directory stays an extra the
    person asks for. A root amy cannot write is a failed install naming it.
  - **A step looks a skill up in a fixed order.** `~/.amy/skills` first, then the
    roots the config names. `~/.claude/skills` is no longer looked in on its own:
    a harness's skills reach amy only through `harnessSkills`. The relay and the
    chat read the same order, so a skill the mount accepted is the one handed to
    the harness.
  - **A harness's own skills are linked, never copied.** `harnessSkills: {
    claude: true }`, top-level in `.amy/config.yaml` or under the relay's own
    settings (which win), links each skill of that harness into `~/.amy/skills`,
    one symlink per skill, at every `amy run`, `amy tick` and loop pass. `false`,
    or leaving the harness out, removes the links; amy's own copy of a skill wins
    over a link. The names are the harness plugins that mounted: the `Harness`
    port gains `skillsDirectory`, which claude (`~/.claude/skills`) and codex
    (under `CODEX_HOME` or `~/.codex`) report, and a name no harness plugin
    mounted is refused at boot.
  - **The conversation is a step in the skills ladder.** `skills: { chat:
    [/amy-groom] }` mounts, a chat skill that is not installed is refused at boot
    naming it and what is installed, and no other vocabulary names what the chat
    may run.
  - **A message that starts with a skill is an `/action` turn.** After a leading
    space or a bot's name, `/amy-groom <ticket>` is answered with the skill lent
    to the harness and its commands run; the thread keeps the skill until `/new`.
    A `/skill` the ladder does not name is answered with the ones it does, and
    nothing runs. The harness stays read-only in a skill turn: what acts is the
    `/action` list.
  - **A section with newlines arrives as a block, never a shell.** `brief
    sections --json` and `brief check --json` are read from the chat, and `brief
    write` takes `--explains` and `--from answer.md`, the fenced block in the
    same answer. The chat checks the block is there before anything runs, writes
    it to a file for the length of the command, and removes it after. `amy brief
    write` takes `--from <file>` too, so the same spelling works in a terminal.
  - **A skill turn needs a harness that can be handed one.** The `Harness` port
    gains `lendsSkill`, which claude sets: a chat addressed to a skill on a
    harness that cannot load it is refused, naming one that can, rather than
    acting without the method.
  - **The chat reads its ladder and its skills as the mount does.** A ladder
    written under the relay's own settings wins, as the operator's slice does at
    mount; the skill table is resolved every pass, so installing or deleting a
    skill needs no restart. `/new` in a thread ends the skill it was started
    with. `amy update` writes the skills on every successful run, moved or not,
    and `amy skills --recorded` leaves the own-root write inside `writeSkills`'
    rollback so a failed move restores the previous bodies. The skills are
    written before the boot check, so a deleted `~/.amy/skills` a chat skill
    needs is repaired by the update, and a moved CLI that does not boot has the
    rolled-back one write its own skills back.
  - **A skill turn checks its skill is still there.** A turn queued behind one
    whose commands removed the skill is refused, naming `amy skills`, rather than
    lent a directory that is gone. A block fenced with more backticks holds a
    three-backtick example whole, and a block that cannot be written leaves the
    turn to be asked again rather than settled.

### Patch Changes

- Updated dependencies [a41a17f]
- Updated dependencies [9a9ac0a]
- Updated dependencies [3a8cc7a]
  - @amykit/core@0.8.0
  - @amykit/agent-kit@0.8.0
  - @amykit/model-specs@0.8.0

## 0.7.1

### Patch Changes

- Updated dependencies [e79dea1]
  - @amykit/core@0.7.1
  - @amykit/agent-kit@0.7.1
  - @amykit/model-specs@0.7.1

## 0.7.0

### Minor Changes

- b761f29: **A config is typed by its schema.** `definePlugin` gives a plugin's register and ready hooks the post-validation type derived from its schema, rejects mismatched defaults, and moves every shipped schema onto that declaration. Scalar and `string[]` settings no longer cast away the host's validation; record settings remain explicitly narrowed where a plugin needs a stronger value shape.
- 2c7324c: **A mount builds once.** `port`, `engine` and `contribute` accept `deferred(() => impl)`: the host builds it once every plugin has registered, once per mount and before any `ready`, building on demand when one reads another, so the order plugins are listed in does not matter. A build that throws is a boot refusal naming its plugin, and two builds that read each other are refused naming both. The agent relay, the serial engine and the three shipped workflows use it in place of their own `WeakMap<PluginContext, …>`, getter proxies and build-early `ready`. One behaviour change: the serial engine is now built at boot, so an engine with no workflow, no runtime or no queue, store or notifier is refused when the host mounts rather than on its first tick.
- 1ad01d3: **A command belongs to the package that means it.** A plugin declares
  `commands`, `checks` and `files` beside `register`, read after the module is
  imported and before anything mounts: `amy --help` lists `amy roster` beside
  the workflow that brought it, `amy doctor` runs the checks it brought, and
  `amy init`/`amy add` write the files it brought into the profile's state,
  once. A command that declares `mount: true` receives the mounted ports or a
  refusal naming why the machine did not come up; every other command answers on
  the machine that will not boot, which is when it matters.
  
  The host keeps the entry point and the ownership rules. A name belongs to one
  package, reusing a built-in or another package's command is refused at load
  naming both owners, and a command run against a profile that does not mount
  its owner names the profiles that do.
  
  `amy btw` moved to the errand, `amy note` to note-to-plan, `amy roster` to
  ticket-to-qa, `amy worktrees` to the worktree adapter and `amy models` to the
  relay; the CLI imports none of them. `pause` and `resume` became
  `amy stop --all` and `amy start`, `discover` became the first act of `amy
  tick` and is hidden rather than listed, `poke` became `look`, `workflow rm` merged into
  `amy remove <profile>` with `--keep-state`, the two `plugin add`/`plugin
  remove` verbs are gone, and `daemon`/`after-daemon` are hidden and still
  callable. A price table older than seven days is refreshed by `amy update`
  and `amy start` through the relay's own command, and a refresh that fails
  leaves the table as it was.
  
  Because `tick` now looks before it moves, two loops it exposed are closed: a
  note the machine wrote about its own failure is not itself planned, and
  discovery does not bring back work that reached its attempt ceiling: the
  record says `gaveUp`, and `amy look <id>` is the only thing that clears it.
  
  `HostPaths` gains `profile`, the directory a profile owns, so a workflow that
  keeps a file beside its records — the roster — reads what its own command
  writes. The roster moved there, which is why `amy init` no longer writes it on
  a machine that mounts nothing that assigns reviewers.
- 4a55287: **A plugin brings operations, not commands.** `PluginCommand` is removed: a
  plugin declares `operations` — each one `defineOperation`, with its input and
  output schemas — and the command line is drawn from them like every other
  door. Installing a plugin adds its command, its entry in `amy contract` and the
  id an action can call; removing it takes all three. A plugin that still
  declares `commands` is refused at load, naming the plugin and the member.
  
  - Each operation with `cli` words is a command, marked with its package in
    `amy --help`. Its positional fields are arguments, every other field a flag;
    a number is parsed, a boolean is a bare flag, an array repeats, an enum lists
    its values, and a value that does not parse is refused naming the flag.
  - `--json` prints the output as JSON, a stream as JSON Lines and an error as
    the `{ code, message, details? }` envelope on stderr. Without it the output
    is drawn from itself and its schema: objects as labelled fields, arrays of
    objects as tables, enums coloured. No operation draws its own output.
  - The exit code is the outcome: 0 an output, 1 a declared error, 2 an input
    refused, 70 anything undeclared or a machine that would not mount.
  - `amy contract` prints the install's whole contract — amy's services and every
    mounted plugin's operations — as an OpenAPI document; `amy contract --check`
    refuses one that does not build. A plugin's operation is local-only unless it
    says `localOnly: false`.
  - An operation id and a command's first word each belong to one package; a
    second claiming either is refused at load, naming both.
  - A workflow's action calls a mounted plugin's operation by id with
    `operate(id, input)`, getting the output or the error, and reaches only what
    its profile mounts.
  - `amy btw`, `amy note`, `amy roster`, `amy worktrees` and `amy models` keep
    their words and are now operations. Their output is drawn rather than
    written by hand, and each takes `--json`.
- 2b4deec: **A run carries only what amy hands it.** The three agent CLIs amy drives used to carry the operator's own setup into a ticket run and write back into it. Now each run is kept apart:
  
  - **Claude** runs with `--setting-sources project,local --strict-mcp-config --no-session-persistence`. The operator's `CLAUDE.md`, hooks, plugins, MCP servers and skills stay out, and no session or auto-memory is written under `~/.claude/projects`. The repository's own settings still load. A step whose skill ladder names a skill is lent that one skill through `--add-dir`, and nothing else of the operator's.
  - **Codex** runs with `--ignore-user-config --ephemeral --disable hooks --disable plugins --disable apps --disable memories`. The login still comes from `CODEX_HOME`, and `~/.codex/AGENTS.md` and user skills still load, since Codex has no switch for them.
  - **Hermes** runs in its own profile, `hermes -p amy`, set by the new `profile` setting. `amy init` and `amy add` create that profile from the active one when it is missing, with memory, unasked skill writes and the curator turned off. `amy doctor` goes red, naming the fix, when the profile is missing or has any of those turned back on.
  
  **A plugin can prepare something outside amy's state.** `Plugin.setup` is run by `amy init` and `amy add` after a plugin's files. A setup gets the plugin's settings and a command runner, answers the way a check does, and one that throws is reported without stopping the next. `AskContext.skill` carries the skill a relay addressed the prompt to, with the directory it is installed in.
- 3649573: Plugin versions and unused workflow observer declarations were removed; package manifests supply displayed versions.

### Patch Changes

- 09cb74f: The docs describe the contract that exists. Every README is rewritten against the code: a plugin's README lists the ports, actions, operations, commands, events and environment its package registers, and opens with `amy.about`, a new field in its package.json saying when to use it.
- Updated dependencies [b761f29]
- Updated dependencies [3b540fa]
- Updated dependencies [cea9b94]
- Updated dependencies [2c7324c]
- Updated dependencies [1ad01d3]
- Updated dependencies [4a55287]
- Updated dependencies [91f6caf]
- Updated dependencies [ac4faca]
- Updated dependencies [ebae48c]
- Updated dependencies [2b4deec]
- Updated dependencies [989f399]
- Updated dependencies [7d2dd00]
- Updated dependencies [da95fc7]
- Updated dependencies [b83a214]
- Updated dependencies [65ebf9f]
- Updated dependencies [8b21570]
- Updated dependencies [d85dacd]
- Updated dependencies [c7cd07a]
- Updated dependencies [bb67d1f]
- Updated dependencies [ec32d67]
- Updated dependencies [b266baf]
- Updated dependencies [f062bea]
- Updated dependencies [5c705d2]
- Updated dependencies [3649573]
- Updated dependencies [f4069bb]
- Updated dependencies [09cb74f]
- Updated dependencies [f9b65f6]
- Updated dependencies [37504c1]
- Updated dependencies [2363da5]
- Updated dependencies [0ef3ae3]
- Updated dependencies [0815efb]
  - @amykit/core@0.7.0
  - @amykit/agent-kit@0.7.0
  - @amykit/model-specs@0.7.0

## 0.6.0

### Patch Changes

- Updated dependencies [9e3cb22]
  - @amykit/core@0.6.0
  - @amykit/agent-kit@0.6.0
  - @amykit/model-specs@0.6.0

## 0.5.0

### Minor Changes

- 75e1f57: **Breaking for anyone who implements or calls the agent, the gate or a ticket. It ships in the same release as the workflow contract change, so you migrate once.**
  
  The core's contracts carried one workflow's lifecycle into every workflow:
  - The agent port had `triage`, `implement` and `addressThreads`, each taking a `Ticket`.
  - The agent prepared branches, committed and pushed by itself.
  - The gate took a whole `Ticket` to find a directory.
  - `Ticket` required Linear's `branchName` and `team`.
  - The core prescribed a pull-request title.
  
  A workflow that pushed once per cycle had to replace the checkout to get that decision back.
  
  - **`Agent` is `ask(prompt, cwd, context)` and nothing else.** It lives in `ports/Agent.ts`, beside `AttemptOutcome` and `Progress`.
    - The catalogue keeps `triage`, `implement` and `address-threads` as action names, so ladders, skills and budgets keyed on them are unchanged. Each now dispatches to `agent.ask`.
    - Build a step on `ask`, or with the new `implementStep` and `judgeStep` from `@amykit/agent-kit`.
  - **`AskContext` gains an optional `verify`.** A relay calls it after each run that completed, so a step can turn a completed run that did not hold into `failed` while the ladder can still climb. `implementStep` commits there, so a rung that changed no file still hands the step to the stronger model or the next skill.
  - **`implementStep` commits only through a `commit` function its caller passes.** No agent touches git any more: `HarnessAgent`, `NamedAgent`, `AGENT_COLLECTION` and the `git` and `agent` options of `contributeTiers` are gone.
    - A harness plugin contributes its CLI to `HARNESS_COLLECTION` and nothing else.
    - The claude, codex and hermes-agent plugins no longer take `defaultBranch`, `baseBranch`, `checkouts` or `reviewerHints`.
  - **A `config.yaml` that set `defaultBranch`, `baseBranch`, `checkouts` or `reviewerHints` under `plugins:` for a harness is now refused at boot**, naming the key. Delete it. A harness is never told where the work lives, and `reviewerHints` belongs under `agent:`.
  - **`AgentRelay` is gone.** The relay mounts the `agent` port as `ask` over `HarnessRelay`, with the same skill and harness ladders, the same budget and the same boot refusals.
  - **`Gate.run` takes a `Workplace`**, which is `{ repo, workId }`. It lives in `ports/Gate.ts`. `CommandGate` runs in `pathFor(repo, workId)` as before.
  - **`Ticket.branchName` and `Ticket.team` are optional.** ticket-to-qa refuses a ticket without a `branchName` on its first look, naming the field.
  - **`pullRequestTitle`, `TriageOutcome` and `ThreadVerdict` moved to `@amykit/workflow-ticket-to-qa`**, which now owns its prompts:
    - prompts: `triagePrompt`, `implementPrompt`, `threadPrompt`;
    - readers: `readTriage`, `readVerdicts`;
    - helpers: `branchOf`, plus the `TicketGit` type for the part of `Git` it drives.
  - **`agent.reviewerHints` in `config.yaml` stays where it is.** It now reaches ticket-to-qa's review prompt instead of every harness plugin.
  
  Eight local rules in `.software-factory/rules/` hold these decisions, and `docs/design/an-agent-only-answers.md` records them.

### Patch Changes

- Updated dependencies [d490ceb]
- Updated dependencies [b8c781a]
- Updated dependencies [c1edd17]
- Updated dependencies [5ff03ad]
- Updated dependencies [3a993e1]
- Updated dependencies [f259468]
- Updated dependencies [75e1f57]
- Updated dependencies [8b2fcc8]
- Updated dependencies [9bb3d24]
- Updated dependencies [98cc10e]
  - @amykit/core@0.5.0
  - @amykit/agent-kit@0.5.0
  - @amykit/model-specs@0.5.0

## 0.4.0

### Patch Changes

- 5b37451: The ports belong to the core.
  
  `Tracker`, `Agent`, `Gate`, `Ticket` and the outcome contracts they carry
  moved from `@amykit/workflow-ticket-to-qa` to `@amykit/core`, beside
  `CodeHost` and `Harness`, so a workflow nobody shipped declares every port
  it needs by importing `@amykit/core` and no plugin in the install depends
  on a workflow package to know what a tracker is. The workflow re-exports
  every name for one minor version so nothing breaks on the way past, and
  the tracker contract grows a declared write surface: reads
  (`TrackerReads`) and writes (`TrackerWrites`) are separate interfaces a
  mount can hand out separately, with `TRACKER_WRITE_CAPABILITIES` naming
  what each core action resolves to.
- Updated dependencies [c7a36eb]
- Updated dependencies [2dc9117]
- Updated dependencies [b3b7a07]
- Updated dependencies [0ca2c1c]
- Updated dependencies [64b4d24]
- Updated dependencies [c30789e]
- Updated dependencies [fc6748a]
- Updated dependencies [5b37451]
- Updated dependencies [bfda1ac]
- Updated dependencies [a499e82]
- Updated dependencies [f1557f6]
  - @amykit/core@0.4.0
  - @amykit/agent-kit@0.4.0
  - @amykit/model-specs@0.4.0

## 0.3.1

### Patch Changes

- Updated dependencies [4b54a6f]
  - @amykit/core@0.3.1
  - @amykit/agent-kit@0.3.1
  - @amykit/model-specs@0.3.1
  - @amykit/workflow-ticket-to-qa@0.3.1

## 0.3.0

### Minor Changes

- e603b3b: Refuse a dollar ceiling that cannot stop anything, and ask the harness rather
  than the price table.
  
  `specs.json` had no row for the Claude 5 family, so a run whose harness did not
  report a cost of its own was recorded with none, `spend.costUsd` never moved
  for it, and `amy budget` reported a figure that was arithmetically true and
  practically a lie. The table now prices `claude-opus-5`, `claude-sonnet-5`,
  `claude-opus-4-8`, `claude-sonnet-4-6` and `claude-fable-5-1`, declares the
  short names a harness CLI accepts (`opus`, `sonnet`, `haiku`, `fable`) so a
  ladder written in them can be recognised, and adds `gpt-5.3-codex` and
  `gpt-5.3-codex-spark`. A refresh keeps the aliases and the long-context
  tiering, because models.dev carries neither.
  
  A price table always lags, so the lasting half is that the ceiling knows: a
  `costUsd` ceiling is refused at boot when a rung in any ladder — including a
  step's own — names a model whose cost nobody could work out, naming the model
  and the rung.
  
  **Whose cost nobody could work out is not the same question as whose model is
  in the table**, and conflating the two is the reason this is one change rather
  than two. A rung now declares whether its harness accounts for itself
  (`Rung.pricesItsOwnRuns`), and only a rung that does not is measured against
  the table:
  
  - **claude** puts `total_cost_usd` in its envelope, and a cost the harness
    reported beats anything a table computes.
  - **hermes** writes `cost_status: "included"` for a run a subscription or a
    local model covered — where zero is the right answer rather than a missing
    one, and no price list will ever publish a rate for a model running on
    somebody's own machine — and prices the rest of its providers itself.
  - **codex** reports no cost of its own, so the vendored table is the only way
    one of its runs gets a price. It is the one harness a missing row leaves a
    dollar ceiling inert for.
  
  Reading the table's answer as the whole question would refuse an install whose
  ceiling works perfectly well, which is the same failure as an inert ceiling
  reached from the other side: a machine that will not start over a number it
  already has.
  
  The refusal also no longer offers a command that could not fix it.
  `amy models refresh` re-rates the models the table already has and never adds
  one, so a model with no row at all is told to get one in
  `.amy/model-specs.json`, or a ceiling in tokens. `amy budget` says the same.
  
  **Breaking for one config shape:** `ladder: [codex]` — a codex install naming
  no model — is now refused under a `costUsd` ceiling, because there is no id to
  price it by and codex reports nothing to price it with. Name the model
  (`codex:gpt-5`) or set the ceiling in tokens.
- a0ec22e: The settings `amy init` writes assemble into a machine that boots — and the
  check that says so runs from the gate, not from a memory of a real install.
  
  `EXAMPLE_CONFIG` shipped `claude:opus` in the default ladder and again in a
  step's own. `everyLadderEntry` unions the default ladder with every per-step
  one and does not dedupe, so `tiersFor` produced `["sonnet", "opus", "haiku",
  "opus"]`, `contributeTiers` contributed a second agent named `claude:opus`, and
  the second one met the collection's one-name rule at mount. `amy init` wrote a
  config its own first `amy doctor` refused, and the workaround — deleting the
  per-step ladder the template exists to teach — configured the feature out of
  an install because of a missing `Set`.
  
  The union dedupes in one place, `contributeTiers`, preserving first-seen
  order: a ladder is ordered and the first mention is the one that means
  something.
  
  And the template check grows the claim it was always about: `npm run
  check:config` now assembles the settings the template ships — the same `load`,
  the same `pluginList`, the same `mount` a real boot runs — and refuses a
  template whose machine does not start.
  
  Nothing being installed by default, the template's `workflows:` block is a
  commented example, so the check mounts the settings under the workflow that
  example names: the machine the operator has one uncomment later. That is where
  the ladder, the budget, the gate and the skills actually meet a `mount`, and
  where the duplicate rung hid. The transcription is the one thing that can go
  stale, so a template that stops offering the example it copied turns the check
  red rather than leaving it mounting something nobody is offered.
  
  The unit tests prove every direction: the shipped example mounts, the check
  leaves the environment as it found it, and a template whose budget window
  nothing meters, whose ladder names a harness nothing contributes, or which
  renames the example out from under the transcription, turns the check red.
  
  The relay's gate carries the proof: `relay.a_rung_named_twice_mounts_once`
  mounts the template's own ladder shape against the built plugins, and
  `relay.the_first_mention_sets_the_order` walks a step onto the rung its
  step's ladder names first.

### Patch Changes

- Updated dependencies [e603b3b]
- Updated dependencies [7ec6c02]
- Updated dependencies [a0ec22e]
  - @amykit/model-specs@0.3.0
  - @amykit/agent-kit@0.3.0
  - @amykit/core@0.3.0
  - @amykit/workflow-ticket-to-qa@0.3.0

## 0.2.0

### Patch Changes

- Updated dependencies [e955a7d]
- Updated dependencies [b53de08]
- Updated dependencies [eb5214d]
- Updated dependencies [f9944f6]
- Updated dependencies [76692e1]
- Updated dependencies [353d361]
- Updated dependencies [2b6bde3]
- Updated dependencies [a97c34d]
- Updated dependencies [0b5e3d8]
- Updated dependencies [616f7e6]
  - @amykit/agent-kit@0.2.0
  - @amykit/core@0.2.0
  - @amykit/workflow-ticket-to-qa@0.2.0
