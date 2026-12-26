---
title: Plugins
description: Every shipped plugin, what it mounts and contributes, and every setting it declares.
group: Reference
order: 2
---

# Plugin reference

Everything on this page is read out of the plugins themselves: each one is
registered against a registry that only takes notes, and its declared config
schema is read from the built package. Nothing here is a list somebody
maintains.

## Every shipped plugin

<!-- amy:generated plugin-index -->

| Plugin | What it is | Mounts | Contributes |
| :-- | :-- | :-- | :-- |
| `@amykit/plugin-agent-browser` | Drives a web page through agent-browser: open, snapshot, act on refs, diff, and a UI check that settles on structure, then pixels, then an agent. |  |  |
| `@amykit/plugin-agent-desktop` | Drives a desktop app through agent-desktop: snapshot its accessibility tree and act on its refs. |  |  |
| `@amykit/plugin-agent-relay` | One agent made of several: swaps harness on a quota, escalates model on a failure. | `agent` |  |
| `@amykit/plugin-antigravity` | The Antigravity CLI (agy) as the agent, over its stream-json event stream. |  | `agent.skillTargets:antigravity`<br>`harness:antigravity`<br>`usage:Antigravity` |
| `@amykit/plugin-claude` | The claude CLI as the agent, over its JSON envelope. |  | `agent.skillTargets:claude`<br>`harness:claude`<br>`usage:Claude` |
| `@amykit/plugin-codex` | The codex CLI as the agent, over its JSONL event stream. |  | `agent.skillTargets:codex`<br>`harness:codex`<br>`usage:Codex` |
| `@amykit/plugin-command` | Any command line tool, reached by a name the config allows. | `commands` |  |
| `@amykit/plugin-command-gate` | A gate that runs the target repository's own commands. | `gate` |  |
| `@amykit/plugin-concurrent-engine` | Advances one work item per tick, moving every lane of a fork at once. | the engine |  |
| `@amykit/plugin-file-brief-store` | Briefs kept as one file per item. | `brief` |  |
| `@amykit/plugin-file-notes` | Friction as a directory of notes: written by hand, by a hook, or by a tick that failed. | `notes` |  |
| `@amykit/plugin-file-queue` | A queue kept as one file per item, claimed by rename. | `queue` |  |
| `@amykit/plugin-file-store` | Work records kept as one file per item. | `store` |  |
| `@amykit/plugin-file-tasks` | Tasks as a directory of files: written by `amy btw`, by an editor, or by a hook. | `tasks` |  |
| `@amykit/plugin-file-worktree` | One isolated checkout per piece of work, created or reused, pruned by retention. | `workspace`<br>`worktree` |  |
| `@amykit/plugin-github` | GitHub as the code host, through the gh CLI. | `code-host` |  |
| `@amykit/plugin-hermes-agent` | Hermes as the agent, over its one-shot mode and usage report. |  | `agent.skillTargets:hermes`<br>`harness:hermes`<br>`usage:Hermes ()` |
| `@amykit/plugin-linear` | Linear as the tracker, over its GraphQL API. | `feature`<br>`tracker` |  |
| `@amykit/plugin-next-steps` | A next-steps table as the tracker: a row is a work item, its plan the body, read from the base branch. | `tracker` |  |
| `@amykit/plugin-notify-fanout` | Posts announcements to a mounted conversation, or fans them out through configured channels when no conversation is mounted. | `notifier` |  |
| `@amykit/plugin-notify-hermes` | Announcements over Hermes, which already owns the messaging credentials. | `notify` | `notify-channel:hermes` |
| `@amykit/plugin-notify-inbox` | Announcements as a file on disk plus a desktop notification. |  | `notify-channel:inbox` |
| `@amykit/plugin-plan-check` | The quality bar for a drafted plan: the repository's own check, run in its checkout. | `plan-check` |  |
| `@amykit/plugin-schedule` | Jobs on a cron that put work on the queue while the loop runs. |  | `schedule:schedule` |
| `@amykit/plugin-serial-engine` | Advances one work item by one move per tick. | the engine |  |
| `@amykit/plugin-slack` | A Slack thread per piece of work, over the Web API, as the conversation port. | `conversation` |  |
| `@amykit/plugin-telegram` | A topic per piece of work in the operator's private chat with a Telegram bot, as the conversation port. | `conversation` |  |
| `@amykit/plugin-terminal` | Drives an interactive terminal program through terminal-use: run it, type, press keys, wait for text and read the screen. |  |  |
| `@amykit/plugin-terminal-conversation` | The person's terminal as an amy conversation: asks post to stdout, and answers come back as a line or a number. | `conversation` |  |

<!-- amy:end plugin-index -->

## Settings, plugin by plugin

Every field below is validated at boot against the schema the plugin declares.
A key it did not declare is a refusal naming the plugin and the key. See
[Plugins and the registry](../concepts/plugins.md), and for how a plugin reads
its settings back typed: [a config is typed by its schema](../design/a-config-is-typed-by-its-schema.md).

<!-- amy:generated plugin-settings -->

### `@amykit/plugin-agent-browser`

Drives a web page through agent-browser: open, snapshot, act on refs, diff, and a UI check that settles on structure, then pixels, then an agent.

|  |  |
| :-- | :-- |
| Source | `plugins/agent-browser` |
| Mounts | _nothing_ |
| Contributes | _nothing_ |
| Needs in the environment | _nothing_ |
| Depends on | `@amykit/core` |

```yaml
plugins:
  "@amykit/plugin-agent-browser":
    binary: agent-browser
    session: amy
    timeoutMs: 60000
```

| Setting | Type | Required | Default | What it is |
| :-- | :-- | :-- | :-- | :-- |
| `binary` | `string` | no | `agent-browser` | the agent-browser command, or a path to it |
| `session` | `string` | no | `amy` | the agent-browser session every operation drives, so steps of one scenario share one browser |
| `timeoutMs` | `number` | no | `60000` | how long one agent-browser command may run |

### `@amykit/plugin-agent-desktop`

Drives a desktop app through agent-desktop: snapshot its accessibility tree and act on its refs.

|  |  |
| :-- | :-- |
| Source | `plugins/agent-desktop` |
| Mounts | _nothing_ |
| Contributes | _nothing_ |
| Needs in the environment | _nothing_ |
| Depends on | `@amykit/core` |

```yaml
plugins:
  "@amykit/plugin-agent-desktop":
    binary: agent-desktop
    timeoutMs: 60000
```

| Setting | Type | Required | Default | What it is |
| :-- | :-- | :-- | :-- | :-- |
| `binary` | `string` | no | `agent-desktop` | the agent-desktop command, or a path to it |
| `timeoutMs` | `number` | no | `60000` | how long one agent-desktop command may run |

### `@amykit/plugin-agent-relay`

One agent made of several: swaps harness on a quota, escalates model on a failure.

|  |  |
| :-- | :-- |
| Source | `plugins/agent-relay` |
| Mounts | `agent` |
| Contributes | _nothing_ |
| Needs in the environment | _nothing_ |
| Depends on | `@amykit/agent-kit`, `@amykit/core`, `@amykit/model-specs` |

```yaml
plugins:
  "@amykit/plugin-agent-relay":
    budget: {}
    harnessSkills: {}
    ladder: []
    ladderByStep: {}
    skillRoots: []
    skills: {}
```

| Setting | Type | Required | Default | What it is |
| :-- | :-- | :-- | :-- | :-- |
| `budget` | `record` | no | `{}` | what the agents may spend, per window: perFiveHours and perWeek, each with tokens and/or costUsd, plus stopAt, the fraction of a ceiling at which new work stops being started |
| `harnessSkills` | `record` | no | `{}` | which harnesses' own installed skills amy links into ~/.amy/skills at each run and tick, by the harness plugin's name: {"claude": true}. amy's own copy of a skill wins; false, or leaving a harness out, removes its links. A name no harness plugin mounted is refused at boot |
| `ladder` | `string[]` | no | `[]` | the contributed agents to try, in order, such as [claude:sonnet, claude:opus, codex:gpt-5]. Empty means every contributed agent, in the order the plugins were mounted |
| `ladderByStep` | `record` | no | `{}` | a ladder for one step, overriding the one above, keyed by the workflow's action name: {"triage": ["claude:haiku"], "implement": ["claude:opus"]}. Reading a ticket and writing the change are not the same job, and one list for both means paying the expensive model to do the cheap step |
| `skillRoots` | `string[]` | no | `[]` | where installed skills are looked for, after amy's own ~/.amy/skills. A harness's own directory is never looked in unless harnessSkills chooses it |
| `skills` | `record` | no | `{}` | which skills answer for a step, in the order they are tried, keyed by the workflow's action name: {"triage": ["/logion"]}. A step named `chat` is the conversation itself: those skills are the ones a message may start with, such as {"chat": ["/amy-groom"]}. A skill named here must be installed, or the mount is refused |

### `@amykit/plugin-antigravity`

The Antigravity CLI (agy) as the agent, over its stream-json event stream.

|  |  |
| :-- | :-- |
| Source | `plugins/antigravity` |
| Mounts | _nothing_ |
| Contributes | `agent.skillTargets:antigravity`, `harness:antigravity`, `usage:Antigravity` |
| Needs in the environment | `SF_FALSIFIER` |
| Depends on | `@amykit/agent-kit`, `@amykit/core`, `@amykit/model-specs` |

```yaml
plugins:
  "@amykit/plugin-antigravity":
    effort: ""
    model: ""
    models: []
    quotaGroup: Gemini Models
    sandbox: false
    timeoutMs: 1800000
```

| Setting | Type | Required | Default | What it is |
| :-- | :-- | :-- | :-- | :-- |
| `effort` | `string` | no | `""` | reasoning effort passed as --effort (low, medium, high, xhigh, max) |
| `model` | `string` | no | `""` | passed to agy as --model. Empty leaves the choice to agy |
| `models` | `string[]` | no | `[]` | the model tiers to offer the relay, cheapest first. One agent is contributed per tier, named `antigravity:<model>`. Empty means a single agent named `antigravity` |
| `quotaGroup` | `string` | no | `Gemini Models` | quota group name to read from `agy usage --json` |
| `sandbox` | `boolean` | no | `false` | run agy with --sandbox terminal restrictions enabled |
| `timeoutMs` | `number` | no | `1800000` | how long one agent call may run before it is given up on |

### `@amykit/plugin-claude`

The claude CLI as the agent, over its JSON envelope.

|  |  |
| :-- | :-- |
| Source | `plugins/claude` |
| Mounts | _nothing_ |
| Contributes | `agent.skillTargets:claude`, `harness:claude`, `usage:Claude` |
| Needs in the environment | `SF_FALSIFIER` |
| Depends on | `@amykit/agent-kit`, `@amykit/core`, `@amykit/model-specs` |

```yaml
plugins:
  "@amykit/plugin-claude":
    model: ""
    models: []
    permissionMode: acceptEdits
    stopInCircles: true
    timeoutMs: 1800000
```

| Setting | Type | Required | Default | What it is |
| :-- | :-- | :-- | :-- | :-- |
| `model` | `string` | no | `""` | passed to the CLI as --model, which is the flag it accepts |
| `models` | `string[]` | no | `[]` | the model tiers to offer the relay, cheapest first. One agent is contributed per tier, named `claude:<model>`. Empty means a single agent using `model` |
| `permissionMode` | `string` | no | `acceptEdits` | passed to the CLI as --permission-mode on a run that may write: `acceptEdits`, `auto` or `bypassPermissions`. A read-only run is always `plan` |
| `stopInCircles` | `boolean` | no | `true` | ends a run at the step where the same call answers the same thing three times, rather than waiting out its turn. A run ended this way reads as failed, naming the call. Set false for a run that waits on something whose answer does not move |
| `timeoutMs` | `number` | no | `1800000` | how long one agent call may run before it is given up on |

### `@amykit/plugin-codex`

The codex CLI as the agent, over its JSONL event stream.

|  |  |
| :-- | :-- |
| Source | `plugins/codex` |
| Mounts | _nothing_ |
| Contributes | `agent.skillTargets:codex`, `harness:codex`, `usage:Codex` |
| Needs in the environment | `CODEX_HOME`, `SF_FALSIFIER` |
| Depends on | `@amykit/agent-kit`, `@amykit/core`, `@amykit/model-specs` |

```yaml
plugins:
  "@amykit/plugin-codex":
    model: ""
    models: []
    timeoutMs: 1800000
```

| Setting | Type | Required | Default | What it is |
| :-- | :-- | :-- | :-- | :-- |
| `model` | `string` | no | `""` | passed to the CLI as --model. Empty leaves the choice to codex |
| `models` | `string[]` | no | `[]` | the model tiers to offer the relay, cheapest first. One agent is contributed per tier, named `codex:<model>`. Empty means a single agent named `codex` |
| `timeoutMs` | `number` | no | `1800000` | how long one agent call may run before it is given up on |

### `@amykit/plugin-command`

Any command line tool, reached by a name the config allows.

|  |  |
| :-- | :-- |
| Source | `plugins/command` |
| Mounts | `commands` |
| Contributes | _nothing_ |
| Needs in the environment | _nothing_ |
| Depends on | `@amykit/core` |

```yaml
plugins:
  "@amykit/plugin-command":
    allow: {}
    cwd: ""
    timeoutMs: 300000
```

| Setting | Type | Required | Default | What it is |
| :-- | :-- | :-- | :-- | :-- |
| `allow` | `record` | **yes** |  | the commands a workflow may run, by name. The name is what a workflow asks for; the value is the command line it stands for, and this is the only place one is written |
| `cwd` | `string` | no | `""` | where a command runs when it does not say, defaulting to the state directory |
| `timeoutMs` | `number` | no | `300000` | how long one command may run before it is given up on |

### `@amykit/plugin-command-gate`

A gate that runs the target repository's own commands.

|  |  |
| :-- | :-- |
| Source | `plugins/command-gate` |
| Mounts | `gate` |
| Contributes | _nothing_ |
| Needs in the environment | _nothing_ |
| Depends on | `@amykit/core` |

```yaml
plugins:
  "@amykit/plugin-command-gate":
    baseBranch: {}
    defaultBranch: main
    gate: {}
    timeoutMs: 1800000
```

| Setting | Type | Required | Default | What it is |
| :-- | :-- | :-- | :-- | :-- |
| `baseBranch` | `record` | no | `{}` | where one repository's base branch is, instead of the fallback. A repository named here has its work cut from, and its pull requests opened against, that branch |
| `defaultBranch` | `string` | no | `main` | the branch new work is cut from, for a repository that named none, which is not always `main` |
| `gate` | `record` | no | `{}` | the deterministic gate commands per repository, with a `default` fallback; a repository with no entry and no `default` is refused rather than waved through |
| `timeoutMs` | `number` | no | `1800000` | how long one check may run before it is given up on |

### `@amykit/plugin-concurrent-engine`

Advances one work item per tick, moving every lane of a fork at once.

|  |  |
| :-- | :-- |
| Source | `plugins/concurrent-engine` |
| Mounts | the engine |
| Contributes | _nothing_ |
| Needs in the environment | _nothing_ |
| Depends on | `@amykit/core`, `@amykit/plugin-serial-engine` |

```yaml
plugins:
  "@amykit/plugin-concurrent-engine":
    maxItemAttempts: 5
    retentionDays: 7
    retryDelayMs: 300000
    staleClaimMs: 1800000
```

| Setting | Type | Required | Default | What it is |
| :-- | :-- | :-- | :-- | :-- |
| `maxItemAttempts` | `number` | no | `5` | how many times one item may fail before the operator is told and it is dropped |
| `retentionDays` | `number` | no | `7` | how long a finished queue item is kept before it is pruned |
| `retryDelayMs` | `number` | no | `300000` | how long a failed item is held before it is looked at again |
| `staleClaimMs` | `number` | no | `1800000` | how long a claimed item may sit before it counts as abandoned |

### `@amykit/plugin-file-brief-store`

Briefs kept as one file per item.

|  |  |
| :-- | :-- |
| Source | `plugins/file-brief-store` |
| Mounts | `brief` |
| Contributes | _nothing_ |
| Needs in the environment | _nothing_ |
| Depends on | `@amykit/core` |

```yaml
plugins:
  "@amykit/plugin-file-brief-store":
    directory: briefs
```

| Setting | Type | Required | Default | What it is |
| :-- | :-- | :-- | :-- | :-- |
| `directory` | `string` | no | `briefs` | where briefs are kept, relative to the host-selected artifact root |

### `@amykit/plugin-file-notes`

Friction as a directory of notes: written by hand, by a hook, or by a tick that failed.

|  |  |
| :-- | :-- |
| Source | `plugins/file-notes` |
| Mounts | `notes` |
| Contributes | _nothing_ |
| Needs in the environment | _nothing_ |
| Depends on | `@amykit/core`, `@amykit/plugin-notify-fanout`, `@amykit/workflow-note-to-plan` |

```yaml
plugins:
  "@amykit/plugin-file-notes":
    directory: notes
    repo: ""
    writeFailureNotes: true
```

| Setting | Type | Required | Default | What it is |
| :-- | :-- | :-- | :-- | :-- |
| `directory` | `string` | no | `notes` | where the notes are watched for, relative to the state directory |
| `repo` | `string` | no | `""` | the repository a note is about when it does not say, which is also the one this machine's own failures are filed against |
| `writeFailureNotes` | `boolean` | no | `true` | whether a tick this machine gave up on leaves a note behind, so the thing that broke becomes the thing that gets fixed |

### `@amykit/plugin-file-queue`

A queue kept as one file per item, claimed by rename.

|  |  |
| :-- | :-- |
| Source | `plugins/file-queue` |
| Mounts | `queue` |
| Contributes | _nothing_ |
| Needs in the environment | _nothing_ |
| Depends on | `@amykit/core` |

```yaml
plugins:
  "@amykit/plugin-file-queue":
    directory: queue
    order: id
    retentionDays: 7
    staleClaimMs: 1800000
```

| Setting | Type | Required | Default | What it is |
| :-- | :-- | :-- | :-- | :-- |
| `directory` | `string` | no | `queue` | where the queue is kept, relative to the state directory. One per workflow, so two profiles under one `.amy` do not claim each other's work |
| `order` | `string` | no | `id` | `id` takes due items in the order they became due; `priority` takes the most urgent first, as the workflow's discovery reported it, and the order they became due within one priority |
| `retentionDays` | `number` | no | `7` | how long a finished queue item is kept before it is pruned |
| `staleClaimMs` | `number` | no | `1800000` | how long a claimed item may sit before it counts as abandoned |

### `@amykit/plugin-file-store`

Work records kept as one file per item.

|  |  |
| :-- | :-- |
| Source | `plugins/file-store` |
| Mounts | `store` |
| Contributes | _nothing_ |
| Needs in the environment | _nothing_ |
| Depends on | `@amykit/core`, `@amykit/plugin-file-brief-store` |

```yaml
plugins:
  "@amykit/plugin-file-store":
    briefsDirectory: …
    directory: tickets
```

| Setting | Type | Required | Default | What it is |
| :-- | :-- | :-- | :-- | :-- |
| `briefsDirectory` | `string` | no |  | deprecated: where briefs are kept, translated to @amykit/plugin-file-brief-store so existing installs keep their briefs |
| `directory` | `string` | no | `tickets` | where the records are kept, relative to the state directory. One per workflow, so two profiles under one `.amy` do not read each other's work |

### `@amykit/plugin-file-tasks`

Tasks as a directory of files: written by `amy btw`, by an editor, or by a hook.

|  |  |
| :-- | :-- |
| Source | `plugins/file-tasks` |
| Mounts | `tasks` |
| Contributes | _nothing_ |
| Needs in the environment | _nothing_ |
| Depends on | `@amykit/core`, `@amykit/workflow-errand` |

```yaml
plugins:
  "@amykit/plugin-file-tasks":
    directory: tasks
    repo: ""
```

| Setting | Type | Required | Default | What it is |
| :-- | :-- | :-- | :-- | :-- |
| `directory` | `string` | no | `tasks` | where the tasks are kept, relative to the state directory |
| `repo` | `string` | no | `""` | what a task is about when it does not say |

### `@amykit/plugin-file-worktree`

One isolated checkout per piece of work, created or reused, pruned by retention.

|  |  |
| :-- | :-- |
| Source | `plugins/file-worktree` |
| Mounts | `workspace`<br>`worktree` |
| Contributes | _nothing_ |
| Needs in the environment | _nothing_ |
| Depends on | `@amykit/core` |

```yaml
plugins:
  "@amykit/plugin-file-worktree":
    baseBranch: {}
    checkouts: {}
    defaultBranch: main
    recordsDirectory: ""
    repos: []
    retentionDays: 7
    root: ""
    workflow: ""
    workspaceRoot: .
```

| Setting | Type | Required | Default | What it is |
| :-- | :-- | :-- | :-- | :-- |
| `baseBranch` | `record` | no | `{}` | where one repository's base branch is, instead of the fallback. A repository named here has its work cut from, and its pull requests opened against, that branch |
| `checkouts` | `record` | no | `{}` | where one repository's standing checkout is, instead of under the workspace root. A repository named here is never looked for under `root` at all |
| `defaultBranch` | `string` | no | `main` | the branch new work is cut from, for a repository that named none, which is not always `main` |
| `recordsDirectory` | `string` | no | `""` | where this profile stores workflow records. The host derives it so phase-local worktrees consult the same records as the mounted file store |
| `repos` | `string[]` | no | `[]` | the repositories this workspace's work happens in, from review load to where an errand may be done |
| `retentionDays` | `number` | no | `7` | how many days a terminal, clean tree stays before a prune may remove it. A dirty, failed or in-flight tree is never a prune's |
| `root` | `string` | no | `""` | where the worktrees live, outside every repository. `~` is expanded. The default is beside the state directory, which keeps one install's trees together |
| `workflow` | `string` | no | `""` | the first path segment of every tree this mount creates, so two workflows under one install never share a tree |
| `workspaceRoot` | `string` | no | `.` | where one checkout per repository lives; `~` is expanded. The default is where this command was typed |

### `@amykit/plugin-github`

GitHub as the code host, through the gh CLI.

|  |  |
| :-- | :-- |
| Source | `plugins/github` |
| Mounts | `code-host` |
| Contributes | _nothing_ |
| Needs in the environment | _nothing_ |
| Depends on | `@amykit/core` |

```yaml
plugins:
  "@amykit/plugin-github":
    baseBranch: {}
```

| Setting | Type | Required | Default | What it is |
| :-- | :-- | :-- | :-- | :-- |
| `baseBranch` | `record` | no | `{}` | where one repository's base branch is, instead of the fallback. A repository named here has its work cut from, and its pull requests opened against, that branch |

### `@amykit/plugin-hermes-agent`

Hermes as the agent, over its one-shot mode and usage report.

|  |  |
| :-- | :-- |
| Source | `plugins/hermes-agent` |
| Mounts | _nothing_ |
| Contributes | `agent.skillTargets:hermes`, `harness:hermes`, `usage:Hermes ()` |
| Needs in the environment | `HERMES_HOME`, `OLLAMA_API_KEY`, `SF_FALSIFIER` |
| Depends on | `@amykit/agent-kit`, `@amykit/core`, `@amykit/model-specs` |

```yaml
plugins:
  "@amykit/plugin-hermes-agent":
    model: ""
    models: []
    profile: amy
    provider: ""
    timeoutMs: 1800000
```

| Setting | Type | Required | Default | What it is |
| :-- | :-- | :-- | :-- | :-- |
| `model` | `string` | no | `""` | passed to the CLI as --model. Empty leaves the choice to hermes |
| `models` | `string[]` | no | `[]` | the model tiers to offer the relay, cheapest first. One agent is contributed per tier, named `hermes:<model>`. Empty means a single agent named `hermes` |
| `profile` | `string` | no | `amy` | the Hermes profile amy's runs use, so they read and write nothing of the operator's own Hermes. `amy setup hermes` creates it from the active profile when it is missing. A blank one is refused at boot |
| `provider` | `string` | no | `""` | the Hermes provider whose account windows amy reads. Use openai-codex, anthropic, openrouter, or ollama-cloud; empty leaves the account usage unavailable rather than guessing |
| `timeoutMs` | `number` | no | `1800000` | how long one agent call may run before it is given up on |

### `@amykit/plugin-linear`

Linear as the tracker, over its GraphQL API.

|  |  |
| :-- | :-- |
| Source | `plugins/linear` |
| Mounts | `feature`<br>`tracker` |
| Contributes | _nothing_ |
| Needs in the environment | `LINEAR_API_KEY` |
| Depends on | `@amykit/core` |

```yaml
plugins:
  "@amykit/plugin-linear":
    defaultRepo: ""
    endpoint: https://api.linear.app/graphql
    repoByLabel: {}
    repoByTeam: {}
    workingStatusName: In Progress
```

| Setting | Type | Required | Default | What it is |
| :-- | :-- | :-- | :-- | :-- |
| `defaultRepo` | `string` | no | `""` | the repository used for a team that is not in repoByTeam |
| `endpoint` | `string` | no | `https://api.linear.app/graphql` | the GraphQL endpoint to talk to. Linear's own by default, and the one thing that has to move for a stand-in tracker to take its place in an end-to-end run |
| `repoByLabel` | `record` | no | `{}` | which repository a label puts a ticket's work in. A ticket labelled into two is two pieces of work, one per repository; a ticket with none of these labels stays in its team's repository |
| `repoByTeam` | `record` | no | `{}` | which repository a team's tickets land in, by team key |
| `workingStatusName` | `string` | no | `In Progress` | the exact status name a ticket must be in to be picked up, matched never against its category |

### `@amykit/plugin-next-steps`

A next-steps table as the tracker: a row is a work item, its plan the body, read from the base branch.

|  |  |
| :-- | :-- |
| Source | `plugins/next-steps` |
| Mounts | `tracker` |
| Contributes | _nothing_ |
| Needs in the environment | _nothing_ |
| Depends on | `@amykit/core` |

```yaml
plugins:
  "@amykit/plugin-next-steps":
    baseBranch: {}
    branchPrefix: plan/
    defaultBranch: main
    repo: …
    rows: 1
    table: plans/next-steps.md
```

| Setting | Type | Required | Default | What it is |
| :-- | :-- | :-- | :-- | :-- |
| `baseBranch` | `record` | no | `{}` | where one repository's base branch is, instead of the fallback. A repository named here has its work cut from, and its pull requests opened against, that branch |
| `branchPrefix` | `string` | no | `plan/` | what a row's branch starts with, before its plan's slug |
| `defaultBranch` | `string` | no | `main` | the branch new work is cut from, for a repository that named none, which is not always `main` |
| `repo` | `string` | **yes** |  | the repository the table lives in, as owner/name |
| `rows` | `number` | no | `1` | how many rows from the top are work at once; the rest wait their turn |
| `table` | `string` | no | `plans/next-steps.md` | the table's path in that repository |

### `@amykit/plugin-notify-fanout`

Posts announcements to a mounted conversation, or fans them out through configured channels when no conversation is mounted.

|  |  |
| :-- | :-- |
| Source | `plugins/notify-fanout` |
| Mounts | `notifier` |
| Contributes | _nothing_ |
| Needs in the environment | _nothing_ |
| Depends on | `@amykit/core` |

This plugin declares no settings, so the config must not give it any.

### `@amykit/plugin-notify-hermes`

Announcements over Hermes, which already owns the messaging credentials.

|  |  |
| :-- | :-- |
| Source | `plugins/notify-hermes` |
| Mounts | `notify` |
| Contributes | `notify-channel:hermes` |
| Needs in the environment | _nothing_ |
| Depends on | `@amykit/core`, `@amykit/plugin-notify-fanout` |

```yaml
plugins:
  "@amykit/plugin-notify-hermes":
    target: …
```

| Setting | Type | Required | Default | What it is |
| :-- | :-- | :-- | :-- | :-- |
| `target` | `string` | **yes** |  | a Hermes delivery target, such as `slack:my-channel` or a bare platform name for its home channel |

### `@amykit/plugin-notify-inbox`

Announcements as a file on disk plus a desktop notification.

|  |  |
| :-- | :-- |
| Source | `plugins/notify-inbox` |
| Mounts | _nothing_ |
| Contributes | `notify-channel:inbox` |
| Needs in the environment | _nothing_ |
| Depends on | `@amykit/core`, `@amykit/plugin-notify-fanout` |

```yaml
plugins:
  "@amykit/plugin-notify-inbox":
    directory: needs-input
```

| Setting | Type | Required | Default | What it is |
| :-- | :-- | :-- | :-- | :-- |
| `directory` | `string` | no | `needs-input` | where the questions are left, relative to the workspace |

### `@amykit/plugin-plan-check`

The quality bar for a drafted plan: the repository's own check, run in its checkout.

|  |  |
| :-- | :-- |
| Source | `plugins/plan-check` |
| Mounts | `plan-check` |
| Contributes | _nothing_ |
| Needs in the environment | _nothing_ |
| Depends on | `@amykit/core`, `@amykit/workflow-note-to-plan` |

```yaml
plugins:
  "@amykit/plugin-plan-check":
    baseBranch: {}
    commands:
      default:
        - sf check
    defaultBranch: main
    timeoutMs: 600000
```

| Setting | Type | Required | Default | What it is |
| :-- | :-- | :-- | :-- | :-- |
| `baseBranch` | `record` | no | `{}` | where one repository's base branch is, instead of the fallback. A repository named here has its work cut from, and its pull requests opened against, that branch |
| `commands` | `record` | no | `{"default":["sf check"]}` | the check commands per repository, with a `default` fallback. `sf check` is the whole quality bar in a repository that has one |
| `defaultBranch` | `string` | no | `main` | the branch new work is cut from, for a repository that named none, which is not always `main` |
| `timeoutMs` | `number` | no | `600000` | how long one check may run before it is given up on |

### `@amykit/plugin-schedule`

Jobs on a cron that put work on the queue while the loop runs.

|  |  |
| :-- | :-- |
| Source | `plugins/schedule` |
| Mounts | _nothing_ |
| Contributes | `schedule:schedule` |
| Needs in the environment | `SF_FALSIFIER` |
| Depends on | `@amykit/core` |

```yaml
plugins:
  "@amykit/plugin-schedule":
    graceMs: 300000
    jobs: {}
    missed: once
    timezone: ""
```

| Setting | Type | Required | Default | What it is |
| :-- | :-- | :-- | :-- | :-- |
| `graceMs` | `number` | no | `300000` | how late a firing may run and still be on time rather than missed, which is one loop turn and the work it waits behind. A turn held longer than this, by a long agent run, is a gap like a sleep: under `once` the time runs late as a catch-up, under `skip` it is skipped, not delayed |
| `jobs` | `record` | no | `{}` | the jobs, by name: `{ cron, operation, input, timezone, missed }`. `cron` is a five or six field expression, `operation` the id of a mounted operation that writes only the queue, and `input` what it is called with. A job whose `cron` or `timezone` is edited starts over: no time before the edit runs |
| `missed` | `string` | no | `once` | what a due time the loop was not running for becomes: `once` runs one catch-up per job and gap, folded into the first time after it that is on time, and `skip` runs none. A gap lists at most 1000 times per turn, and the line says when more followed. A job's own `missed` wins |
| `timezone` | `string` | no | `""` | the time zone every cron is read in, as an IANA name like `America/Sao_Paulo`; empty is the machine's own. A job's own `timezone` wins |

### `@amykit/plugin-serial-engine`

Advances one work item by one move per tick.

|  |  |
| :-- | :-- |
| Source | `plugins/serial-engine` |
| Mounts | the engine |
| Contributes | _nothing_ |
| Needs in the environment | _nothing_ |
| Depends on | `@amykit/core` |

```yaml
plugins:
  "@amykit/plugin-serial-engine":
    maxItemAttempts: 5
    retentionDays: 7
    retryDelayMs: 300000
    staleClaimMs: 1800000
```

| Setting | Type | Required | Default | What it is |
| :-- | :-- | :-- | :-- | :-- |
| `maxItemAttempts` | `number` | no | `5` | how many times one item may fail before the operator is told and it is dropped |
| `retentionDays` | `number` | no | `7` | how long a finished queue item is kept before it is pruned |
| `retryDelayMs` | `number` | no | `300000` | how long a failed item is held before it is looked at again |
| `staleClaimMs` | `number` | no | `1800000` | how long a claimed item may sit before it counts as abandoned |

### `@amykit/plugin-slack`

A Slack thread per piece of work, over the Web API, as the conversation port.

|  |  |
| :-- | :-- |
| Source | `plugins/slack` |
| Mounts | `conversation` |
| Contributes | _nothing_ |
| Needs in the environment | _nothing_ |
| Depends on | `@amykit/core` |

```yaml
plugins:
  "@amykit/plugin-slack":
    channel: …
    decisionReaction: white_check_mark
    defaultRetryAfterSeconds: 60
    directory: slack
    discussionReaction: speech_balloon
    maxRateLimitRetries: 5
    operator: …
    retentionDays: 30
    token: …
```

| Setting | Type | Required | Default | What it is |
| :-- | :-- | :-- | :-- | :-- |
| `channel` | `string` | **yes** |  | the channel id every work thread opens in, such as C0XXXXXXX — an id, not a name |
| `decisionReaction` | `string` | no | `white_check_mark` | the reaction, by emoji name, the operator puts on their own reply to mark it as the decision that moves the work. A reaction Slack lists only in part is read again in full with reactions.get, which needs reactions:read |
| `defaultRetryAfterSeconds` | `number` | no | `60` | how long to wait after a 429 that carries no Retry-After; one names its own wait, and that wins |
| `directory` | `string` | no | `slack` | where each work item's thread is remembered, relative to the state directory |
| `discussionReaction` | `string` | no | `speech_balloon` | the reaction, by emoji name, the operator puts on their own reply to mark it as a turn in a discussion, answered in the thread while the work waits |
| `maxRateLimitRetries` | `number` | no | `5` | how many times a call Slack rate limits (HTTP 429) is waited out and tried again before it fails |
| `operator` | `string` | **yes** |  | the user id, such as U0XXXXXXX, whose replies are answers; everybody else's are ignored |
| `retentionDays` | `number` | no | `30` | days a downloaded file or a thread's memory stays unused before it is pruned, 0 to keep everything. A pruned file is fetched again when its reply is read; a pruned thread means the next question opens a new one |
| `token` | `string` | **yes** |  | where the bot token lives: `env:SLACK_BOT_TOKEN` or `file:<path>#<KEY>`, never the token itself |

### `@amykit/plugin-telegram`

A topic per piece of work in the operator's private chat with a Telegram bot, as the conversation port.

|  |  |
| :-- | :-- |
| Source | `plugins/telegram` |
| Mounts | `conversation` |
| Contributes | _nothing_ |
| Needs in the environment | `TELEGRAM_BOT_TOKEN` |
| Depends on | `@amykit/core` |

```yaml
plugins:
  "@amykit/plugin-telegram":
    directory: telegram
    operator: …
    server: https://api.telegram.org
    topics: true
```

| Setting | Type | Required | Default | What it is |
| :-- | :-- | :-- | :-- | :-- |
| `directory` | `string` | no | `telegram` | where this profile's topics are remembered, by work id, relative to the state directory; the replies read for every profile are kept once per bot |
| `operator` | `string` | **yes** |  | your Telegram user id, a number such as 123456789: the private chat each work item's topic opens in, and the only person whose replies are answers |
| `server` | `string` | no | `https://api.telegram.org` | the Bot API server, for a local one instead of Telegram's |
| `topics` | `boolean` | no | `true` | whether each piece of work opens a topic of its own; off, works share the private chat and a reply reaches one by quoting amy's message for it or starting with its id |

### `@amykit/plugin-terminal`

Drives an interactive terminal program through terminal-use: run it, type, press keys, wait for text and read the screen.

|  |  |
| :-- | :-- |
| Source | `plugins/terminal` |
| Mounts | _nothing_ |
| Contributes | _nothing_ |
| Needs in the environment | _nothing_ |
| Depends on | `@amykit/core` |

```yaml
plugins:
  "@amykit/plugin-terminal":
    binary: tu
    session: amy
    timeoutMs: 60000
```

| Setting | Type | Required | Default | What it is |
| :-- | :-- | :-- | :-- | :-- |
| `binary` | `string` | no | `tu` | the terminal-use command, or a path to it |
| `session` | `string` | no | `amy` | the terminal-use session every operation drives, so steps of one scenario share one program |
| `timeoutMs` | `number` | no | `60000` | how long one terminal-use command may run, past any wait it was asked for |

### `@amykit/plugin-terminal-conversation`

The person's terminal as an amy conversation: asks post to stdout, and answers come back as a line or a number.

|  |  |
| :-- | :-- |
| Source | `plugins/terminal-conversation` |
| Mounts | `conversation` |
| Contributes | _nothing_ |
| Needs in the environment | _nothing_ |
| Depends on | `@amykit/core` |

This plugin declares no settings, so the config must not give it any.

<!-- amy:end plugin-settings -->

## Collections

<!-- amy:generated collections -->

| Collection | Contributed to by | Read by |
| :-- | :-- | :-- |
| `agent.skillTargets` | `antigravity` — `@amykit/plugin-antigravity`<br>`claude` — `@amykit/plugin-claude`<br>`codex` — `@amykit/plugin-codex`<br>`hermes` — `@amykit/plugin-hermes-agent` | _whichever plugin reads it_ |
| `harness` | `antigravity` — `@amykit/plugin-antigravity`<br>`claude` — `@amykit/plugin-claude`<br>`codex` — `@amykit/plugin-codex`<br>`hermes` — `@amykit/plugin-hermes-agent` | `@amykit/agent-kit` |
| `notify-channel` | `hermes` — `@amykit/plugin-notify-hermes`<br>`inbox` — `@amykit/plugin-notify-inbox` | _whichever plugin reads it_ |
| `schedule` | `schedule` — `@amykit/plugin-schedule` | `@amykit/plugin-schedule` |
| `usage` | `Antigravity` — `@amykit/plugin-antigravity`<br>`Claude` — `@amykit/plugin-claude`<br>`Codex` — `@amykit/plugin-codex`<br>`Hermes ()` — `@amykit/plugin-hermes-agent` | `@amykit/agent-kit` |
| `workflow-runtime` | `composition` — `@amykit/workflow-composition`<br>`errand` — `@amykit/workflow-errand`<br>`feature-grooming` — `@amykit/workflow-feature-grooming`<br>`look-check` — `@amykit/workflow-look-check`<br>`note-to-plan` — `@amykit/workflow-note-to-plan`<br>`prove` — `@amykit/plugin-prove`<br>`pull-request` — `@amykit/workflow-pull-request`<br>`setup` — `@amykit/workflow-setup`<br>`ticket-to-qa` — `@amykit/workflow-ticket-to-qa` | `@amykit/agent-kit` |

<!-- amy:end collections -->
