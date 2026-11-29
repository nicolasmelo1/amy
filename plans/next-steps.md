# Next steps

The execution order, top first. Each row is one pull request; its plan says
what it changes, what proves it and when it is done (`exit:`). A delivered
plan leaves the table for `docs/design/`, and `npm run plans:renew` renumbers
the rest.

The next foundation is composable MAD and resumable execution. The step outcome,
operation binding and diagram writer precede managed composition; async storage,
atomic checkpoint, portable providers and the ephemeral runner follow. The runner starts with explicit
work ingress and does not need the window server; the existing event plans later
share that ingress. Keep the server-dependent event, schedule and peer plans in
their existing order. Guided setup and the canvas consume the composition
surface rather than inventing another authoring format.

| # | Plan |
| --- | --- |
| 1 | [A Telegram press reaches its question](a-telegram-press-reaches-its-question.md) |
| 2 | [A run that goes in circles stops](a-run-that-goes-in-circles-stops.md) |
| 3 | [An edge is named for an outcome](an-edge-is-named-for-an-outcome.md) |
| 4 | [An operation is a step](an-operation-is-a-step.md) |
| 5 | [A diagram is written as it is read](a-diagram-is-written-as-it-is-read.md) |
| 6 | [A workflow is composed from what is mounted](a-workflow-is-composed-from-what-is-mounted.md) |
| 7 | [The queue and records can live elsewhere](the-queue-and-records-can-live-elsewhere.md) |
| 8 | [A look commits its successor once](a-look-commits-its-successor-once.md) |
| 9 | [A runner carries no private state](a-runner-carries-no-private-state.md) |
| 10 | [A runner can leave between looks](a-runner-can-leave-between-looks.md) |
| 11 | [An action acts](an-action-acts.md) |
| 12 | [Every setup step says what it is for](every-setup-step-says-what-it-is-for.md) |
| 13 | [Setup builds a project with an agent](setup-builds-a-project-with-an-agent.md) |
| 14 | [The examples are not the machine](the-examples-are-not-the-machine.md) |
| 15 | [A proof runs against its own branch](a-proof-runs-against-its-own-branch.md) |
| 16 | [A proof runs before the pull request](a-proof-runs-before-the-pull-request.md) |
| 17 | [A proof runs in a place of its own](a-proof-runs-in-a-place-of-its-own.md) |
| 18 | [An API proof keeps its calls and its contract](an-api-proof-keeps-its-calls-and-its-contract.md) |
| 19 | [amy runs on the current Node](amy-runs-on-the-current-node.md) |
| 20 | [Decisions are asked in a batch](decisions-are-asked-in-a-batch.md) |
| 21 | [A harness answers before the work](a-harness-answers-before-the-work.md) |
| 22 | [A red check says why](a-red-check-says-why.md) |
| 23 | [A failure says what is left](a-failure-says-what-is-left.md) |
| 24 | [A record whose state is gone asks where it goes](a-record-whose-state-is-gone-asks-where-it-goes.md) |
| 25 | [A release has a nightly](a-release-has-a-nightly.md) |
| 26 | [The docs describe the contract that exists](the-docs-describe-the-contract-that-exists.md) |
| 27 | [A tool is there before the proof](a-tool-is-there-before-the-proof.md) |
| 28 | [A conversation carries pictures both ways](a-conversation-carries-pictures-both-ways.md) |
| 29 | [A voice note is read as text](a-voice-note-is-read-as-text.md) |
| 30 | [A person unblocks a proof from anywhere](a-person-unblocks-a-proof-from-anywhere.md) |
| 31 | [An escalation brings its evidence](an-escalation-brings-its-evidence.md) |
| 32 | [A run plays back without a model](a-run-plays-back-without-a-model.md) |
| 33 | [A workflow learns from its mistakes](a-workflow-learns-from-its-mistakes.md) |
| 34 | [A state has a ceiling of its own](a-state-has-a-ceiling-of-its-own.md) |
| 35 | [Every endpoint is named before it is built](every-endpoint-is-named-before-it-is-built.md) |
| 36 | [A plugin says what it is](a-plugin-says-what-it-is.md) |
| 37 | [The command line holds no rule](the-command-line-holds-no-rule.md) |
| 38 | [The window is served](the-window-is-served.md) |
| 39 | [An event is a reason to look](an-event-is-a-reason-to-look.md) |
| 40 | [A workflow starts on an event](a-workflow-starts-on-an-event.md) |
| 41 | [A schedule puts work on the queue](a-schedule-puts-work-on-the-queue.md) |
| 42 | [Another amy puts work on this one's queue](another-amy-puts-work-on-this-ones-queue.md) |
| 43 | [The building blocks are drawn once](the-building-blocks-are-drawn-once.md) |
| 44 | [The window is designed once](the-window-is-designed-once.md) |
| 45 | [A renderer is chosen by name](a-renderer-is-chosen-by-name.md) |
| 46 | [The work is listed everywhere](the-work-is-listed-everywhere.md) |
| 47 | [What needs you is counted everywhere](what-needs-you-is-counted-everywhere.md) |
| 48 | [A record is seen everywhere](a-record-is-seen-everywhere.md) |
| 49 | [The workflows are seen everywhere](the-workflows-are-seen-everywhere.md) |
| 50 | [The window takes plugins](the-window-takes-plugins.md) |
| 51 | [A page is drawn only where it can be](a-page-is-drawn-only-where-it-can-be.md) |
| 52 | [A conversation before the work](a-conversation-before-the-work.md) |
| 53 | [The chat is one button away](the-chat-is-one-button-away.md) |
| 54 | [Grooming happens in the window](grooming-happens-in-the-window.md) |
| 55 | [The workplace opens where you work](the-workplace-opens-where-you-work.md) |
| 56 | [A line opens in your editor](a-line-opens-in-your-editor.md) |
| 57 | [Looks are configuration](looks-are-configuration.md) |
| 58 | [The canvas can be seen another way](the-canvas-can-be-seen-another-way.md) |
| 59 | [A skill ladder for your own steps](a-skill-ladder-for-your-own-steps.md) |
| 60 | [Compatibility is a capability, not a version](compatibility-is-a-capability-not-a-version.md) |
| 61 | [Work that is over goes away](work-that-is-over-goes-away.md) |
| 62 | [An escalation can be withdrawn](an-escalation-can-be-withdrawn.md) |
| 63 | [A skill for the half-step](a-skill-for-the-half-step.md) |
| 64 | [A review thread can be replied to](a-review-thread-can-be-replied-to.md) |
| 65 | [A child carries its roots](a-child-carries-its-roots.md) |
| 66 | [An answered thread closes by policy](an-answered-thread-closes-by-policy.md) |
| 67 | [A strong model reads the review first](a-strong-model-reads-the-review-first.md) |
| 68 | [The review is remembered across rounds](the-review-is-remembered-across-rounds.md) |
| 69 | [A picture is a comment too](a-picture-is-a-comment-too.md) |
| 70 | [A review finding outlives the review](a-review-finding-outlives-the-review.md) |
| 71 | [The performance guard can fail](the-performance-guard-can-fail.md) |
| 72 | [One real ticket walks the lifecycle](one-real-ticket-walks-the-lifecycle.md) |
| 73 | [A decision is asked of a port](a-decision-is-asked-of-a-port.md) |
| 74 | [A decision model runs on this machine](a-decision-model-runs-on-this-machine.md) |
| 75 | [A threshold is measured, not guessed](a-threshold-is-measured-not-guessed.md) |
| 76 | [Any decision model is a plugin](any-decision-model-is-a-plugin.md) |
| 77 | [A skill turn is refused unless the harness can load it](a-skill-turn-is-refused-unless-the-harness-can-load-it.md) |
| 78 | [A discovery timeout keeps the loop going](a-discovery-timeout-keeps-the-loop-going.md) |
| 79 | [A wait fits inside its deadline](a-wait-fits-inside-its-deadline.md) |
| 80 | [A records directory holds only records](a-records-directory-holds-only-records.md) |
| 81 | [The work phase reads its project's brief](the-work-phase-reads-its-projects-brief.md) |
| 82 | [The review is handed the unit's work id](the-review-is-handed-the-unit-work-id.md) |
| 83 | [A failed update does not hold the daemon](a-failed-update-does-not-hold-the-daemon.md) |
| 84 | [The chat climbs its own ladder](the-chat-climbs-its-own-ladder.md) |
| 85 | [A diverged branch is merged, not refused](a-diverged-branch-is-merged-not-refused.md) |
| 86 | [A run handed tools is held to them](a-run-handed-tools-is-held-to-them.md) |
| 87 | [Linear is read through its MCP server](linear-is-read-through-its-mcp-server.md) |
| 88 | [A take says what it found](a-take-says-what-it-found.md) |
| 89 | [A reply is said where the config names it](a-reply-is-said-where-the-config-names-it.md) |

Not a plan yet, for want of a credential: recording a real Claude Code 2.1.325 stream to replace the stand-in fixture (S8 of "Claude says its limit while it runs"). It needs an authenticated `claude` on the machine that records it.
