# @amykit/workflow-ticket-to-qa

## 0.13.0

### Patch Changes

- Updated dependencies [b8e4622]
  - @amykit/core@0.13.0
  - @amykit/agent-kit@0.13.0

## 0.12.0

### Patch Changes

- Updated dependencies [d4dfd2c]
- Updated dependencies [d4d7565]
  - @amykit/core@0.12.0
  - @amykit/agent-kit@0.12.0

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

## 0.10.0

### Patch Changes

- 579483d: A step escalates by where its work came back from, with nothing left of the two ceilings it replaced. Rounds are counted per origin, and the round that spends a level's last allowance is the one that climbs: a gate, a review thread, the self-review, the owner and a failing run each spend their own ladder, and the work escalates only when one of them has nothing left below a person. `escalation.rungs` and every `*.findingsAt` are required with no default, the annotated config teaches the whole block, and a record saved before rounds were counted per origin reads every origin at zero rather than at an attempts ceiling that no longer exists.
  
  Around it: a reply is said where `repliesOn` names the ports (and the code host can answer on a review thread, `replyToReviewThread`); a failed run is a round its origin sent back, and one that changed nothing gives its round back; checks failing on a head the agent answered with "nothing to change" are not new work; the owner's word is new work whether the pull request is waiting on the bot, on a reviewer or on them; the second contradicting comment is a new question even after the first was settled; a `Stack base` line wins over `stackBases` and a parent in another repository cuts from base; a review verdict counts only where the review ends; and a record escalated with no resume point comes back to `HUMAN_REVIEW`, since `HUMAN_FIX` is a state this walk no longer draws.
- 579483d: Where a reply is said, and where the owner's word is read from, is one setting named by ports (`repliesOn`) instead of a guess that preferred a chat and fell back to the ticket. It is required with no default; it refuses a product name like `slack` by naming the ports that exist; and an answer is said on every port it names and on no other. The code host gained `replyToReviewThread`, so the answer can be written on the review thread it belongs to instead of repeated where the reviewer is not looking, and `amy update` writes the setting into a machine that predates it.
- 579483d: The property that keeps every code change in IMPLEMENTING now plants the defect it rejects.
- Updated dependencies [579483d]
- Updated dependencies [e22788f]
- Updated dependencies [82a0e7f]
- Updated dependencies [11f18a8]
- Updated dependencies [8d51be2]
- Updated dependencies [579483d]
  - @amykit/core@0.10.0
  - @amykit/agent-kit@0.10.0

## 0.9.0

### Minor Changes

- 96edd4a: **An escalation knows where its work came back from.** `@amykit/core` gains
  `escalation.ts`: every origin of new work is configured the same way, with a
  named scale of rounds in `config.yaml` and a level that applies from a number
  of findings on. Rounds are counted per origin from the rung the work reached,
  so a round buys one rung and never several, and a rung never comes down when the
  next round finds less. A gate answers how many checks were red. A config field
  may be `oneOf`, typed as the union of the keys a dotted group declares and
  refused when it names anything else. A diagram marks a state `verified` or
  `sendsBack`, and a mount refuses one whose marks disagree with the workflow's
  own declarations.
  
  `@amykit/agent-kit` asks a step's rung directly instead of always starting at
  the first, and tells the next rung why a completed reply was refused. No step
  verifies by default: `judgeStep` and `implementStep` take the reply they are
  given, and a step that wants a climb declares its own `verify`, which is the one
  that decides. A run that ended without changing a file is an answer on the rung
  that gave it, with the agent's own words as the reason.
  
  The ticket-to-QA workflow keeps one place that changes code. A reviewer's
  thread, an automated thread, failing checks and the owner's word all send the
  work to `IMPLEMENTING`, and a change reaches the remote once per round through
  publishing, after the gate has run on it. What a round found is counted against
  the origin that sent it back, an origin that spends its ladder escalates to the
  owner, and the two attempt ceilings it used to carry are gone.

### Patch Changes

- fde989b: **A ticket reads the brief its project judged.**
  
  `briefOf` resolves the brief a unit is worked against: the one stored under
  the unit's own id first, the tracker's `briefId` after. Triage, self-review,
  the question triage appends and a project's GROOMED gate read that one brief,
  so a unit groomed for itself is worked against what the gate judged.
- fde989b: **The review and an in-flight question read the brief the unit was worked with.**
  
  The self-review lane resolves the brief under the unit's work id, not the
  ticket's, so a ticket worked in one of several repositories reviews against
  the same brief triage read and labels it as its own. A record triaged before
  triage kept the brief it read appends its question to the brief the current
  look resolved, instead of appending nowhere.
- 3757d88: **The review is handed the unit's work id.**
  
  A project's phase record is named for the call (`PROJ-1239/WORKFLOW#1`), and
  the self-review lane was reading the brief under that id, which a brief store
  refuses for its slash. The lane now receives the unit's work id and resolves
  the brief there, so a project's review reads what triage read and labels it
  the brief the ticket is worked against.
- fde989b: **The work phase reads its project's brief.**
  
  A project's phase folders now decide which phases run, so a workflow that
  declares its own brief phase absent can still be the work phase of a project
  that grooms one. Triage records the brief its prompt was built from and
  appends its question there, a unit's brief is read under its work id even when
  the ticket spans repositories, prompts name the brief as the one the ticket is
  worked against, and `briefOf` names the id whose read failed.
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

## 0.8.0

### Minor Changes

- 3a8cc7a: **Outside text reaches the agent as data.** A ticket title, body, label,
  comment, review thread and reply are written by somebody who is not the
  operator, and they used to reach a writing agent verbatim beside its
  instructions. Now every one of them travels in one closed envelope.
  
  - **`outsideText` names its source and cannot be closed from within.** The
    source is plain text in an attribute that strips anything able to end it;
    every envelope marker in the body — plain, full-width, split with zero-width
    characters, or spelled with look-alike letters — is replaced with a note, so
    exactly one envelope opens and one closes.
  - **Characters that hide or reorder text are removed, and the envelope says so
    once.** Bidi overrides, isolates and tag characters are stripped; text that
    carried none comes back byte for byte.
  - **Long text is cut with a count**, so a body past the limit says how many
    characters were left out instead of ending mid-sentence with no sign.
  - **A prompt says once, before the first envelope, that what is inside is
    data.** `withOutsideNotice` writes that line when, and only when, the prompt
    carries outside text. The operator's own words — the chat, an errand, a note
    and the brief — stay unfenced: they are instructions.

### Patch Changes

- a41a17f: **A shipped workflow runs as a phase.** A project walking BRIEF → WORK → PROVE on amy's own pieces stopped three times in 0.7.1, and the whole-project example hid all three. It never ran ticket-to-qa (it set the WORK child to `DONE` by hand), and it ran actions without the boot check the daemon makes.
  
  - **The unit a called record is for is the core's.** A called record's id is `SHOP-1/WORK#1`. ticket-to-qa asked the tracker for that id as a ticket, and its review lane did the same. errand and note-to-plan looked for a task and a note under it. prove, feature-grooming and the worktree plugin each kept a private split on `/`. `unitOf(record)` from `@amykit/core` now says what the unit is at any depth, keeping a root's `@repository`, and every one of them uses it. `L0.A_CALLED_RECORD_NAMES_ITS_UNIT` refuses a split of an id on `/` or `#` outside the core.
  - **The testkit walks every world called as a phase too.** `conformance` and `conforms` now walk each world a second time as `UNIT/PHASE#1`, under a new property, "called as a phase, it does what it does standing alone". The two walks must make the same tracker, code-host and conversation calls, plan the same actions and come to rest in the same state. A world that keeps state gives `again()` to be rebuilt, and `said()` with `watched()` to say what its ports were asked. A checkout or an agent's context may still key on the record's own id.
  - **A claude run that may write can write.** A print-mode run with no `--permission-mode` and the user's settings dropped is refused every edit, so a writing step answered and changed nothing. The new `permissionMode` setting (default `acceptEdits`; `auto` or `bypassPermissions` also allowed) is now always passed, and a read-only run is still `plan`. An empty, unknown or non-writing mode is refused at mount, naming the setting. `harnessConformance` in agent-kit holds claude and codex to it.
  - **A core action's name means the core's action.** prove's gave-up notice was a handler named `escalate`, the core's tracker write, so the mount counted a write prove never makes, for a tracker it does not need. It is now `give-up`. prove's own actions also reached no catalogue, so called as a phase it was refused ("action `lease`: nothing defines it"). A workflow's `catalogue` now declares its own actions on ports it needs, and the composed workflow carries every callee's to the mount. A handler under a core action's name, in a workflow that does not need that action's port, is refused at boot.
  - **A called phase is counted as it is standing alone.** A workflow's catalogue entry is now the port its handler reaches, so prove's agent step, now its own `run-agent-step` catalogued on `agent`, is counted by the budget through every call (it ran while the budget refused agent work), while a deterministic or `wait-until` step stays a `run-step` the budget does not hold; prove still boots with no agent mounted. A called workflow's `store` (by the name it asks for, whatever its call binds it to) lists its own records under every root rather than its caller's roots, so errand's `maxInFlight` and note-to-plan's `maxOpenPlansPerRepo` count errands and plans called as phases.
  - **A unit has one conversation, and reading it opens none.** `Conversation` gains a required `known(workId)`, which answers the thread a work already has and creates nothing. Slack, Telegram and the terminal implement it, and a conversation adapter of your own must too. ticket-to-qa reads replies through it, so a look that only reads leaves no thread behind. A called phase's threads are the unit's, titled by the ticket, setup's included. The notifier posts into the unit's thread too, instead of opening one under the call's id.
- Updated dependencies [a41a17f]
- Updated dependencies [9a9ac0a]
- Updated dependencies [3a8cc7a]
  - @amykit/core@0.8.0
  - @amykit/agent-kit@0.8.0

## 0.7.1

### Patch Changes

- Updated dependencies [e79dea1]
  - @amykit/core@0.7.1
  - @amykit/agent-kit@0.7.1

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
- ac4faca: **A project is brief, work and proof.** The `brief/`, `workflow/` and
  `prove/` folders of a project compose the one workflow its config entry
  drives: each phase a `call()` to the `defineWorkflow` declaration its folder
  exports, walked as child records of one record, one profile and one daemon
  for the whole walk. The brief's own declared sections give the walk its
  vocabulary, what the brief workflow returned is what the proving workflow is
  handed as its input exactly, and an end named `refused` carries the row back
  to WORK, saying what did not hold. A phase neither present nor declared
  absent is refused at the walk's mount, naming it; a phase declared absent
  carries its reason on the workflow for `amy status` to show; a `test/`
  folder is told the phase is named `prove/`.
  
  `defineWorkflow` gains the optional `phases` member — one reason per
  declared-absent phase — which the plugin carries beside its workflow; the
  shipped `errand`, `note-to-plan` and `ticket-to-qa` declare brief and prove
  out with their reasons, and every other package is unchanged. A project's
  queue, records, tasks, threads and log live under
  `projects/<project>/<profile>` with its briefs under the project's shared
  artifact root; the per-phase layout of an older machine stays on disk,
  unread, and `amy update` folds a config that named one project as three
  phase profiles into its single project profile, saying every fold and
  moving nothing the second time.
- ebae48c: **A reply in a work's thread can be a question, not only an answer.**
  
  When `ticket-to-qa` escalated, or asked a question before starting, the owner's
  first message in the thread ended the wait and the work resumed on it. A person
  who replied "why do you think that comment is wrong?" had not decided anything,
  and watched their question turn into work.
  
  - `Reply` gains an optional `kind`, `discussion` or `decision`, set only when
    the person marked the reply. The catalogue gains `discuss`, on the `agent`
    port, so it is charged to the budget like every other run.
  - `policy.conversation` on `ticket-to-qa`: `answer`, the default, reads a reply
    nobody marked as the decision, exactly as before. `discuss` reads it as a turn
    in a discussion: answered in the thread, read-only, with no state change, no
    commit and no attempt counted, while the work waits for a reply marked as the
    decision. A marked reply reads as marked under either. An unknown value is
    refused at boot by name.
  - `AskContext` gains `readOnly`, and a discussion is asked with it. The
    harness enforces it rather than the prompt: Claude runs with
    `--permission-mode plan`, Codex with `--sandbox read-only`, and Hermes, whose
    one-shot mode cannot keep its tools off the checkout, refuses the run so a
    relay hands it to a harness that can.
  - On the decision, the step the work resumes is prompted with the whole
    discussion, attributed, with the decision last.
  - The Slack plugin marks a reply by the operator's own reaction on it: ✅
    (`white_check_mark`) decides, 💬 (`speech_balloon`) discusses. Both names are
    settings, `decisionReaction` and `discussionReaction`. A reaction Slack lists
    only in part is read again in full with `reactions.get`, which needs the
    `reactions:read` scope; without it, that one read fails and says so.
  - Without a conversation port, a comment on the ticket is still the decision,
    whatever the policy says.
- 7d2dd00: **A workflow is a Mermaid diagram.** A workflow's shape is the `workflow.mmd` beside it — an ordinary `stateDiagram-v2` that GitHub and Obsidian render — and the host reads its states, start, waits and ends from it when the workflow mounts; `defineWorkflow`'s `states`, `waiting` and `terminal` are required only without one, and declaring both is refused at boot. `readDiagram`, `connects`, `markState`, `withDiagramBeside` and the `notWritten()` stub are in the core, Mermaid-checked against Pele in its tests. The engine logs a move the diagram does not draw as `workflow.undrawn_transition` and makes it anyway; the testkit fails one, and with `everyEdge` an arrow no world walks. `amy workflow new --from <file.mmd>` turns a diagram into a workflow that mounts with every decision a stub, `amy workflow check` lists the stubs and the arrows not walked, and `amy workflow export [--work <id>]` prints the diagram with a record's state marked. `StateMachine` takes an optional `diagram`. The three shipped workflows are each drawn as one and lose their state lists and their exported unmounted `errand`, `noteToPlan`, `ticketToQa` and `newRecord`; bind a plugin with `withDiagramBeside(plugin, entry)` instead. `ticket-to-qa` no longer asks a reviewer again on every look when nothing was pushed since they requested changes.
- da95fc7: **A workflow is one declaration.** `defineWorkflow` registers the pure machine and its deferred runtime together, resolves typed required and optional ports, validates and merges policy defaults, and constructs the core record fields. `planning` supplies the four typed plan constructors, and `amy workflow new` writes the new declaration.
- b83a214: Workflows can now declare one decision per diagram state, compose pure
  `before` and `after` filters around those decisions, and provide `discover`,
  `observe`, `actions`, and `remember` as individual runtime pieces. `extend`
  mounts supporting infrastructure from the same declaration. Legacy
  `plan`/`runtime` declarations and raw plugins remain supported, while mixing
  the legacy and new declaration members is refused at boot.
  
  The `agent` port an action receives now records every run as `agent.run`, and
  an action's `announce(text)` turns a failed announcement into `notify.failed`,
  so no workflow writes either by hand. `ports.notifier` stays strict.
  
  `amy workflow new` now writes a runnable diagram-backed three-piece workflow.
  The shipped errand, note-to-plan, and ticket-to-QA workflows use the new form.
- 8b21570: **A workflow runs on lanes.** A diagram may draw `state X <<fork>>` and
  `state Y <<join>>`: every line out of the fork is a lane, every lane is a
  call, so a record of its own, and the caller moves to the join once every
  lane has ended, holding where each ended and what it returned, keyed by lane.
  There is no setting for how many: the number of lanes is the number of lines
  drawn. Before this, work that could run side by side ran one piece after the
  other, or was written by hand in a runtime the diagram never showed.
  
  A lane that escalates leaves its siblings running, and the fork says which
  lane needs the person — in its wait, in `callStanding`, and in `amy status`,
  which draws the lanes side by side. A lane takes a lease on the branch it
  writes before it checks it out, and a branch another lane holds is a wait that
  costs no attempt. A binding's `revision` lends a lane a tree detached at the
  caller's commit, read-only. Refused at boot, by name: a lane that is not a
  call, a lane that never reaches its join, a join no fork meets at, a decision
  written for a fork, and two lanes bound to the same literal branch.
  
  `@amykit/plugin-concurrent-engine` is the serial engine with the lanes of a
  fork moved at once, each asked of the budget before its call. The serial
  engine stays the default, and moves them in turn.
  
  **`ticket-to-qa` runs its gate and its self-review as two lanes.** `CHECKED`
  and `SELF_REVIEW` are gone: a finished implementation goes to `checks`, where
  the gate and the review both check the implementation's commit, and meet at
  `verdict`. A change either one refuses goes back to the implementation with
  what both said, in one round — before, a change the gate refused went back
  without what the review would have said, and the review never saw the rules
  the gate holds. The review now ends on a verdict: a line saying
  `CHANGES_ASKED` sends the work back, anything else approves. The rounds count
  toward `maxGateAttempts`. A record an older version saved in `CHECKED` or
  `SELF_REVIEW` goes straight to `checks` on its next look and is checked again
  in both lanes, without implementing again. A ticket that leaves its repository
  while it is being checked stops where it is, as it did in `CHECKED`.
- cb92285: **The actions use the ports.** The errand, note-to-plan and ticket-to-qa write
  `discover`, `observe`, `remember` and every action as a function of the scope
  `defineWorkflow` hands it: `scope.ports`, `scope.config`, `scope.policy`,
  `scope.checkouts`, `scope.ctx` and `scope.announce`. `errandRuntime`,
  `planRuntime` and `ticketRuntime` are gone, with their `…RuntimeDeps` and
  `…RuntimeConfig` types; a test that built one mounts the declaration instead.
  
  Before, each workflow kept the factory it had before `defineWorkflow`, and a
  `WeakMap` adapter that assembled a deps object out of the scope to build it:
  three copies of the same adapter. It cached nothing for an action, whose scope
  is a new object every time, so every action rebuilt the whole runtime; and
  ticket-to-qa carried its own `agent.run` and `notify.failed` lines behind an
  `accountsAgentRuns: false` switch, beside the host's, when the framework
  already hands every action an agent that accounts for each reply and an
  `announce` that cannot cost a move. ticket-to-qa's progress policy is read
  from `budget` through the declaration's `progress(scope)`, and its roster is
  read from the profile when a look needs it, as before.
- b266baf: Questions can carry closed answers through the conversation adapters, and ticket-to-qa records a selected answer beside its question.
- 3649573: Plugin versions and unused workflow observer declarations were removed; package manifests supply displayed versions.
- 79a3fbd: **Setup is a workflow.**
  
  `amy init` wrote a template and left the person to it. `amy setup` asks, one
  question at a time, and is itself an amy workflow drawn in Mermaid: which
  harness should do the work (the ones detected on this machine offered first),
  which workflow it should drive, which channels should reach you — installing
  only what was chosen, asking each chosen plugin's settings one field at a
  time with the value the machine already holds offered as the default, and
  checking what it configured before it says it is done. `amy setup <plugin>`
  goes straight to configuring that one plugin. With no terminal to answer an
  ask, the walk stops on the question and prints the flag that answers it, so a
  pipeline can say it all at once. The old `amy init` is gone, alias included, and
  `amy setup <workflow>` writes the workflow's own files — the ticket workflow's
  roster — into the profiles that mount it. The terminal it asks in ships as
  `@amykit/plugin-terminal-conversation`, so the window can draw the same asks
  later with no change to the workflow.
- f4069bb: **The config is written by what is mounted.** Every workflow's own
  vocabulary — the attempt ceilings its decisions read, the status a ticket
  moves to, where plans go and what judges them — moved out of the config's top
  level and into the profile that drives the workflow, checked at mount against
  the workflow's own `configSchema`. `amy init` writes a config that carries
  only the machine, and a commented example that teaches the shape;
  `amy add <workflow>` writes the profile block from what the workflow's schema
  asks for, with the settings that need an answer written as placeholders and
  the rest taken from defaults. `amy config explain` lists every setting the
  machine and each mounted thing carries, with its type, its default and the
  reason it is there; `amy config explain <plugin>` narrows to one.
  
  A key of the old shape left at the top level is refused at boot by name, with
  the place it moved to in the message, so nothing is silently read from where
  it lived. `amy update` moves a v1 config for you: each old key is rewritten
  under the profile or the plugin that reads it, the original file is kept
  beside the config as `config.yaml.moved`, and a second update changes
  nothing. The engine learns to tune itself at the same time — the serial
  engine's retry between failed items is its own setting now, no longer
  borrowed from whichever workflow's poll happened to be at the top of the
  config.
- 2363da5: **The host lends the checkout.** `PluginContext` gains `checkouts()`, which answers with the `Git` and the layout for the calling plugin — the host's paths, the plugin's own `defaultBranch` and `baseBranch`, and the `worktree` port read whenever a path is asked for, so a worktree plugin listed after the caller is still the one used. The core exports `BRANCH_SETTINGS`, the two branch settings with one description, and every shipped schema that declares them spreads it in place of its own wording. The command gate, the plan check and the three workflows that opened pull requests ask their context instead of building a `Git` and a second copy of its layout. The settings stay per plugin, so no `config.yaml` changes; the plan check's `baseBranch` now defaults to `{}` like every other's.
- 0ef3ae3: **The roster belongs to its workflow.** The team list that names who reviews
  and who owns QA is one ticket-to-qa profile's file, written by `init` and
  `add` beside the profile's records and confirmed by `amy roster confirm` —
  the workflow brought its command and its check with it, and none of the
  host's source names the file any more. Where a profile has no roster of its
  own, the workflow's red check names the file the machine kept where the
  roster used to live, so the error is a way back and not a dead end.
  
  `amy update` now gives an existing install its move: every team an older
  release kept at `~/.amy/roster.yaml` is copied into each profile that mounts
  the workflow, the old name is retired as `roster.yaml.moved` rather than
  deleted, and a second update changes nothing.
  
  The doctor asks the machine, and only the machine: a gate's commands are
  asked of the machines that mounted a gate, and each mounted plugin names the
  environment variables it reads — `plugin.environment` — so the errand's
  machine is green without the ticket workflow's tracker key, and no install
  carries a credential checklist nothing on it asked for. The quickstart walks
  the shape the machine has now: init, add a workflow, doctor, start.

### Patch Changes

- ec32d67: Treat structured provider usage limits as waits rather than attempts.
- 09cb74f: The docs describe the contract that exists. Every README is rewritten against the code: a plugin's README lists the ports, actions, operations, commands, events and environment its package registers, and opens with `amy.about`, a new field in its package.json saying when to use it.
- 599b4bd: **The examples are not the machine.**
  
  The five workflows amy ships moved from `packages/` to `examples/`, under the
  same names and versions, so an install that names one updates without
  noticing. `packages/` now holds amy itself and what it needs to run. Each
  example opens its README with what it is for, written for somebody who has
  never seen amy, above the reference generated from the package. A fork of a
  version released after the move is read from `examples/`, and a fork taken
  before it follows the release to its new directory on `amy update` instead of
  stopping the update.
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

## 0.6.0

### Minor Changes

- 9e3cb22: What a private workflow had to write for itself, the shipped one now does.
  
  - A commit status GitHub returns in lower case reads as passing or failing; every one used to read as running.
  - `Git` commits without pushing, and `push` refuses anything that is not a fast-forward, naming the branch. `commitAndPush` is built on the two.
  - A review thread carries the file it is on.
  - The code host finds a pull request by the id in its title, open or merged, and the author's pull requests somebody asked to change. A workflow that claims no writes is handed `pullRequestAncestry` and both of these.
  - `ticket-to-qa` takes `policy.writes: operator`: every tracker and code-host write is said once, in the work's thread or through the notifier, and the machine waits until it sees it made. The workflow then claims no writes at all.
  - A ticket Linear labels into several repositories (`repoByLabel`) is one work item per repository, `TICKET@owner%2Fname`, and QA receives it once, when every one has merged.
  - `file-queue` takes `order: priority`: the most urgent due item first, first in first out within one priority, refreshed on every discovery from the tracker's own urgency.

### Patch Changes

- Updated dependencies [9e3cb22]
  - @amykit/core@0.6.0
  - @amykit/agent-kit@0.6.0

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
- 8b2fcc8: Let a workflow ask and hear an operator in a work-scoped conversation instead of the tracker.
- 9bb3d24: Park an opted-in workflow before it spends another agent run with no new evidence.
- 98cc10e: **Breaking for workflow authors — one migration for two changes.**
  
  An action is declared once. `WorkflowRuntime.handlers()` and `Workflow.usesActions` are replaced by `WorkflowRuntime.actions`: a map whose keys are the actions the plan may emit and whose values run them — a handler, or `{ port, method }` for a method its port marked with the new `acceptsAction`, which the host calls with the action and its context and whose answer lands in `outcomes` under the action's name. The mount refuses at boot, by name, a key with nothing behind it, a port nothing mounted, a method the port lacks, or one that takes its own arguments rather than an action; the engine refuses a plan carrying an undeclared action before any of its actions run. A package still carrying `usesActions` or `handlers()` is refused with the sentence that says what to change.
  
  `apply` is told the move: `apply(record, plan, outcomes, observation, now, moved)`, where `moved` is `{ from, to }` for an advance and `null` otherwise. `record` has already moved, so where the work came from is `moved.from`, never `record.state`. `movedBy`, `runAction`, `implementationOf`, `undeclaredIn`, `unrunnable`, `mountedActions` and `mountedRuntime` are exported from the core.
  
  `ticket-to-qa` now resumes an answered escalation in the state that raised it — implementing, the gate, an automated or human fix, or reviewer assignment — instead of always in `HUMAN_FIX`, and starts its attempt counters again when it does. `@amykit/workflow-testkit` takes a `ports` option for actions declared as a port and a method, and `amy workflow new` scaffolds the new shape.

### Patch Changes

- f259468: A workflow now declares the code-host writes it may make, and the mount gives its runtime capability-limited tracker and code-host ports. `amy doctor` reports the selected workflow's external write surface, including tracker/code-host read-only installs.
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

## 0.4.0

### Minor Changes

- f1557f6: The worktree is the workplace.
  
  The core grows a `worktree` port (`acquire`, `pathFor`, `states`, `release`,
  `prune`) and the `acquire-worktree` action beside it. `Git` gains worktree
  mode without losing shared-checkout mode: with the port mounted, every path
  it answers — agent prompts, the gate, plan checks, commits and pushes — is
  the item's own tree, cut from the default branch, and preparing an item never
  repoints the standing checkout's branch. The new `@amykit/plugin-file-worktree`
  mounts the port over `~/.amy/worktrees/<workflow>/<workId>/<repo>`, prunes
  terminal clean trees after retention, logs every removal as
  `worktree.removed`, and refuses to delete an in-flight or dirty tree. The CLI
  gains `amy worktrees list|remove|prune`, and `amy doctor` reports both roots.

### Patch Changes

- c7a36eb: A base branch per repository.
  
  `baseBranch:` maps a repository to its own base branch beside `defaultBranch`,
  which keeps its name and stays the fallback; a config without the block
  resolves exactly as before. The map rides `pluginSlices` to every reader of
  the layout — the harnesses, the gate, the worktree manager, whose trees are
  cut from the mapped branch, and the workflows, which resolve the repository's
  own base where the piece of work is known — and the pull request each workflow
  opens is told that base by name, falling back to the forge's own default when
  nothing was named.
- 2dc9117: A brief reaches every ticket it explains.
  
  Tickets may inherit a shared brief from their Linear parent. The workflow reads
  that brief freshly on every observation, carries it to triage, implementation,
  review and its self-review half-step, records questions against it, and keeps a
  brief only while its explained work remains non-terminal or inside retention.
  `amy brief <id>` renders the mounted brief without exposing its store path.
- b3b7a07: A checkout root per repository.
  
  `checkouts:` maps a repository to its own path beside `workspaceRoot`; a
  repository named there is never looked for under the root at all, `~` expands
  the way the root's does, and a config without the block resolves exactly as
  before. The map rides the host paths and every `Git` layout to the worktree
  manager, which cuts a named repository's trees from its own checkout, and
  `amy doctor` names which root it asked for each repository.
- 64b4d24: The answer on the ticket reaches the agent, and the tracker stops carrying
  progress notices.
  
  `hasReplyAfter` could say *whether* a ticket was answered and never *what* was
  said, so `CLARIFYING` re-ran triage on an unchanged ticket, got the same
  questions back, and asked them again until it ran out of attempts — the one
  path built for "a human knows something the ticket does not" threw that
  knowledge away on arrival. The port gains `comments(ticketId, since?)`
  returning `{ author, body, at, fromAmy }`, with `fromAmy` settled by the
  tracker's own account of who wrote each comment; `hasReplyAfter` stays as the
  cheap boolean a waiting state polls with, and still fetches no text. An
  answered question now moves the work on: the state re-reads the ticket with
  the conversation attached, amy's own comments labelled as questions it already
  asked, and the second look never repeats a question the answer closed. The
  `triage` and `implement` prompts carry that conversation, attributed.
  
  `plugin-linear` also stops contributing its notification channel: a tracker
  comment is for a question that needs a person, and `failing`, `recovered` and
  `gave-up` are for the operator's channels. That removes the pollution —
  progress notices commented on a ticket under the operator's own name — rather
  than teaching every reader to filter it. `notify.tracker` is gone with it.
- fc6748a: The forge is asked, not run beside.
  
  Every gap in a port became an adapter in whoever hit it: a workflow that
  needed what the plugins know was shelling out to `gh` beside the plugin that
  already owned it and opening its own GraphQL connection to Linear beside the
  tracker that already had one, and the second workflow to hit the same gap
  wrote it all again. The port grows what the adapters were compensating for.
  
  `CodeHost` grows `pullRequest(repo, number)` — readable merged or not, the
  open-only filter staying where it belongs, in the by-branch search — and
  `PullRequestView` grows `merged` and `base`, mapped from the same node in
  the same query, with both reads running one shared fragment so they cannot
  drift apart. It grows `merge(repo, number, method)`, the method the base's
  ruleset allows being the caller's to name; `submitReview(repo, number,
  review)`, the state as forge vocabulary and the decision to submit as
  workflow policy; `createIssue(repo, { title, body })`; `commitStatuses(repo,
  sha)`, so a freeze is a workflow's reading of a status list rather than a
  private `gh api` of its own; and `changesRequestedOf(login, repos)`, the
  mirror of `reviewsRequestedOf` — "where did my review leave changes
  requested" — kept honest by the adapter reading each candidate by number,
  because the search cannot narrow on who left the changes requested.
  
  The tracker carries what a ticket is: `ISSUE_FIELDS` grows
  `labels { nodes { name } }` and `Ticket` grows `labels: string[]` — a label
  is how a team says what a ticket *is*, and with the description and the
  comments already shipped, the Linear reader a workflow carried has nothing
  left in it. What stays in the workflow is policy: which review state to
  submit, whose thread to close, what counts as a freeze.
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
- bfda1ac: The threads close when they are answered.
  
  `CodeHost` carried no way to settle a review conversation, so a workflow
  state whose exit reads "no open thread" could not reach its own exit: the
  code was fixed, the forge kept the thread open, and a ticket that had done
  nothing wrong escalated at the ceiling. The port grows
  `resolveReviewThread` and `unresolveReviewThread` — one id, one call — the
  GitHub adapter runs the `resolveReviewThread`/`unresolveReviewThread`
  GraphQL mutations through the scripted runner, and the action catalogue
  grows `resolve-review-thread`, dispatched to the code-host port, so a mount
  that cannot run it is refused at boot by name.
  
  The ticket-to-qa machine presses the button where the gap was: inside
  `COPILOT_FIX`, threads the record judged `fixed` and the forge still holds
  open get one act of `resolve-review-thread` each, and the next look finds
  them resolved and leaves through the exit condition instead of through the
  attempts. Who may close what stays the workflow's policy — only the
  automated reviewer's threads, only the ones the machine itself answered,
  and never a colleague's; `HUMAN_FIX` does not emit the effect at all.
- a499e82: The ticket's description reaches the agent's prompt, instead of an instruction
  to go and read a page it cannot open.
  
  `ISSUE_FIELDS` asked Linear for `id`, `identifier`, `title`, `url`,
  `branchName`, `state` and `team` — not `description` — so `Ticket` had no body
  and never could have one. `triage` and `implement` then built their prompts
  from the title and the tracker URL, and told the agent to "read the ticket":
  an instruction nothing under `claude -p` could obey, with no credential and no
  browser. The visible failure was an honest refusal; the expensive one was a
  ticket whose title sounded sufficient producing a full implementation that
  never saw the description's acceptance criteria, its named file, or the
  ownership boundary written in it — on an install where that duplicated an open
  pull request, 8 files and +615 lines on a 2-point ticket.
  
  Now the fetch asks for `description`, `toTicket` maps it to `body` (absent
  stays absent — an empty description is a real state, not an error), and the
  prompts carry the body where the work is judged by it. A ticket with no body
  says `(this ticket has no description)` rather than looking truncated, which is
  what lets the agent ask for one instead of inventing one. A tracker that
  supplies no body is unaffected: the field is optional and the prompt names the
  case it is in.
- Updated dependencies [c7a36eb]
- Updated dependencies [2dc9117]
- Updated dependencies [b3b7a07]
- Updated dependencies [0ca2c1c]
- Updated dependencies [c30789e]
- Updated dependencies [fc6748a]
- Updated dependencies [5b37451]
- Updated dependencies [bfda1ac]
- Updated dependencies [f1557f6]
  - @amykit/core@0.4.0

## 0.3.1

### Patch Changes

- Updated dependencies [4b54a6f]
  - @amykit/core@0.3.1

## 0.3.0

### Minor Changes

- 7ec6c02: Nothing is installed by default: the command arrives alone, the first workflow is the one the person there names or writes.
  
  `@amykit/cli` depends on no workflow and no notifier. The roster the ticket workflow reads is contributed by the host under the name the workflow looks up — spelled where the file is read, not imported — and whether a Hermes target is reachable is asked of the `notify` port the mounted channel contributes.
  
  `SHIPPED_PROFILES` is empty: a config with no `workflows:` block drives nothing, and every command that needs one says so and names `amy workflow new` and `amy add`. `EXAMPLE_CONFIG` keeps the two published workflows as commented examples, its plugin slices commented with them, and `amy init` writes its files and installs nothing. A machine with nothing mounted is still diagnosed: `amy doctor` reports everything it can see and names the missing workflow in the selection's own words.
  
  New gate `bare-install`: the scenario installs the command alone onto a machine with none of it and proves what it can and cannot do — twelve assertions, from "the command arrives alone" to "doctor asks the port, not the package".

### Patch Changes

- Updated dependencies [e603b3b]
  - @amykit/core@0.3.0

## 0.2.0

### Patch Changes

- Updated dependencies [b53de08]
- Updated dependencies [eb5214d]
- Updated dependencies [f9944f6]
- Updated dependencies [76692e1]
- Updated dependencies [353d361]
- Updated dependencies [2b6bde3]
- Updated dependencies [a97c34d]
- Updated dependencies [0b5e3d8]
- Updated dependencies [616f7e6]
  - @amykit/core@0.2.0
