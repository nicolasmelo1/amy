---
base: 8addef90007bc1450123b4b821442c76c25df2d9
sources:
  - { id: S1, kind: friction, ref: "packages/cli/src/index.ts", said: "every built-in command does its work inside its commander handler, so the server, the SDK and an agent driving the command line would each reach a different copy of the same rule" }
  - { id: S2, kind: reference, ref: "docs/design/amy-speaks-in-domains.md", said: "no door is written by hand: the command line, the server's routes and the SDK are generated from the contract, so an operation is written once, in its domain" }
  - { id: S3, kind: decision, said: "every built-in that reads or changes amy's state moves into a domain of @amykit/services as operations, keeping its words. Decided 2026-11-04" }
  - { id: S30, kind: decision, said: "the built-ins this row moves: status, look, tick, run, brief (show, sections, write, check), budget, add, update, doctor, skills, plugin list, config explain, workflow (new, add, check, patch, list), queue prune, queue recover, start, stop, contract, mount-check and discover" }
  - { id: S31, kind: decision, said: "inventory read at main on 2026-12-26: init is setup today, serve and ui are not commands yet, and setup's start is the setup workflow's own operation (S21). Decided 2026-12-26" }
  - { id: S32, kind: decision, said: "remove and workflow export are not moved here: the registry gives [remove] to removeWorkflow and [workflow, export] to getWorkflowDiagram, both of the-workflows-are-seen-everywhere row. Decided 2026-12-26" }
  - { id: S4, kind: decision, said: "what stays in packages/cli is the host: the generator and only what is critical or could leak: daemon and after-daemon, the two commands the-workflows-are-seen-everywhere delivers, and the hidden commands. Decided 2026-11-04" }
  - { id: S10, kind: decision, said: "setup's start operation and update are operations so the window can onboard a person and update the install; serve and ui, when the-window-is-served lands them, so a window can start a server or another renderer. Decided 2026-11-04" }
  - { id: S11, kind: decision, said: "setup, update, serve, ui, start and stop are local-only: they write the install or start a process, so they are never routed over TCP and never offered to a paired device" }
  - { id: S12, kind: decision, said: "setup's questions become its input fields: an agent passes them as flags, and a window draws them as its onboarding, both through the same operation" }
  - { id: S5, kind: decision, said: "start and stop are operations too, like serve and ui: start releases the handbrake and starts the daemon, stop --all ends it and holds the next run, each in its operation" }
  - { id: S6, kind: decision, said: "the-command-line-holds-no-rule, a check over the TS compiler's view of packages/cli, runs in npm test and refuses a commander command outside the host list, and any import of a port or a store outside the host commands" }
  - { id: S7, kind: decision, said: "it also refuses a string literal under packages/cli equal to an operation id the contract declares: a door that names one operation is a door written for it by hand" }
  - { id: S8, kind: reference, ref: "plans/an-escalation-brings-its-evidence.md", said: "amy show and amy ask arrive before this row as hand-written commands; they move here with the rest" }
  - { id: S13, kind: reference, ref: "docs/design/every-endpoint-is-named-before-it-is-built.md", said: "the registry landed before this row naming every endpoint amy offers but none of the built-ins it moves: S85 of the note promised them, and which commit adds them as planned is open" }
  - { id: S14, kind: decision, said: "the handbrake is read and set through the StopSwitch the host hands invoke, never PAUSED by path, so a loop elsewhere pauses by the same operation once its switch is an adapter; pid and signal stay the host's. Decided 2026-11-05" }
  - { id: S15, kind: reference, ref: "docs/design/every-endpoint-is-named-before-it-is-built.md", said: "a plugin's operation input is accepted only as a root object of string, number, integer, boolean, enum or array-of-those fields, a #/$defs ref followed once; everything else is refused at mount, and the command line reads this one rule" }
  - { id: S16, kind: code, ref: "packages/cli/src/index.ts", symbol: [confirmDeletion, ask], said: "built-in spellings the generator cannot produce: confirmDeletion asks [y/N] before deleting state and answers no without a terminal, and the skills ask chooses harnesses with [a] or numbers and writes every harness found without a terminal" }
  - { id: S17, kind: decision, said: "every built-in's input is inside the shared accepted set; each spelling S16 and the open decisions S24 to S27 name is decided in this plan before its command moves, and none moves with it open. Decided 2026-11-08" }
  - { id: S18, kind: decision, said: "setup's operation takes only fields amy defines; a plugin's settings are reached through amy setup <plugin>, never as setup's input. Decided 2026-11-08" }
  - { id: S19, kind: decision, said: "default subcommands and optional positionals are settled, not open: the generator reads cli.default (declare in operations/commands.ts) and cli.positional (declareInput in operations/argv.ts), so workflow list and brief show keep isDefault and update [package] keeps its optional positional. Decided 2026-12-26" }
  - { id: S9, kind: decision, said: "each command's gate assertions keep passing on the installed executable with no change to their scripts, so the move is proven to change nothing a person or agent types" }
  - { id: S20, kind: decision, said: "the registry and the-workflows-are-seen-everywhere keep [remove] and [workflow, export], and that row delivers getHandbrake and setHandbrake (pause, resume)" }
  - { id: S33, kind: decision, said: "this row moves neither, leaves amy remove and amy workflow export hand-written until that row lands, and its start and stop reach the handbrake only through the StopSwitch the host hands invoke. Decided 2026-12-26" }
  - { id: S21, kind: decision, said: "a workflow's start is an operation derived from what the workflow declares: its input, a ConfigSchema, and the command word. A core helper builds it so the workflow's package declares it like any other operation" }
  - { id: S34, kind: decision, said: "any workflow declaring an input gets the same start and generated command; setup is the first, with plugin, harness, workflow, channels and settings as input and setup as its word. Decided 2026-12-26" }
  - { id: S22, kind: decision, said: "a workflow's start input may hold one record field, settings by plugin and field, which the accepted set admits for a workflow's start and the generator spells --<field>.<key> <value>; setup's is its first use. Decided 2026-12-26" }
  - { id: S23, kind: decision, said: "workflow check takes a mode field, walk or compose: --compose selects the composition check and --json becomes the envelope every generated command carries. workflow export is not moved here (S20). Decided 2026-12-26" }
  - { id: S24, kind: decision, said: "mount-check and discover are operations too, hidden through hidden: true in their cli binding, which the binding gains; daemon and after-daemon stay host. Decided 2026-12-26" }
  - { id: S25, kind: decision, said: "no exception is written for setup, doctor and update: the rule for an operation whose machine does not assemble lives in @amykit/core, so any later command declaring it gets the same context" }
  - { id: S35, kind: decision, said: "an operation without mount: true runs before anything mounts, reads config, profiles and the npm root through repositories, and asking for a port there is refused by name. Decided 2026-12-26" }
  - { id: S26, kind: decision, said: "the terminal questions live in the contract: confirmDeletion and the skills ask answer a declared error whose details carry the question and the choices, re-invoked with the answer in the field each command already has. Decided 2026-12-26" }
  - { id: S36, kind: decision, said: "a door with a terminal asks and re-invokes, one without it answers as today, so the API, the SDK and the command line see the same question and the same answer" }
  - { id: S27, kind: decision, said: "the host declares the workflow group holding amy workflow export, and register reuses a group that already exists instead of creating another (groupAt), so generated subcommands sit beside export with help and default unchanged. Decided 2026-12-26" }
  - { id: S28, kind: decision, said: "setup is the one workflow that ships with the command and comes pre-configured: @amykit/workflow-setup and the plugins its profile mounts are @amykit/cli dependencies, mounted as a profile and removable like any other. Decided 2026-12-26" }
  - { id: S37, kind: decision, said: "the bundled workflows' start operations and commands are offered before any config is read; that is the exception to nothing-is-installed-by-default, and the bundled set is the CLI's rule, not setup's" }
  - { id: S29, kind: decision, said: "a command's words are a path: a workflow's declared start words may sit under a command that already exists, so a workflow declaring workflow new is amy workflow new. Decided 2026-12-26" }
  - { id: S38, kind: decision, said: "register merges groups across the host, the services and every mounted plugin, so workflows of amy itself add subcommands to amy's own commands as they land" }
touches:
  - packages/cli/src/*.ts
  - packages/cli/src/operations/*.ts
  - packages/cli/src/operations/commands.ts
  - packages/core/src/*.ts
  - packages/core/tests/*.ts
  - packages/cli/tests/*.ts
  - packages/cli/tests/command-surface.test.ts
  - packages/cli/tests/broken-install.test.ts
  - packages/cli/tests/lifecycle-operations.test.ts
  - packages/services/src/*.ts
  - packages/services/src/domains/*
  - packages/services/tests/*.ts
  - packages/services/openapi.json
  - packages/services/surface.yaml
  - packages/workflow-setup/src/*.ts
  - packages/workflow-setup/README.md
  - packages/services/tests/example/packages/services/openapi.json
  - docs/index.md
  - registry/cli.json
  - registry/core.json
  - registry/services.json
  - registry/workflow-setup.json
  - packages/cli/src/command-rule.ts
  - packages/cli/src/index.ts
  - packages/cli/src/operations/answer.ts
  - packages/cli/src/operations/present.ts
  - packages/cli/src/operations/contract.ts
  - packages/services/src/domains/work/index.ts
  - packages/services/src/domains/plugins/index.ts
  - packages/services/src/domains/machine/index.ts
  - packages/services/src/domains/install/index.ts
  - packages/services/src/domains/status/index.ts
  - packages/services/src/domains/workflows/index.ts
  - packages/services/src/domains/work/services/work.ts
  - packages/services/src/domains/plugins/services/plugins.ts
  - packages/services/src/domains/machine/operations/check-mount.ts
  - packages/services/src/domains/install/operations/update-install.ts
  - packages/services/src/domains/status/services/status.ts
  - packages/services/src/domains/workflows/operations/check-workflow.ts
  - packages/workflow-setup/src/settings.ts
  - scripts/duplication-baseline.json
  - packages/services/tests/work-fidelity.test.ts
  - packages/workflow-setup/tests/settings.test.ts
  - packages/cli/tests/queue-parity.test.ts
  - packages/cli/tests/domains-parity.test.ts
  - scripts/plans/tests/contributed.test.ts
  - docs/design/the-command-line-holds-no-rule.md
  - docs/reference/cli.md
  - docs/reference/configuration.md
  - docs/start/installation.md
  - packages/cli/src/operations/argv.ts
  - packages/services/src/index.ts
  - packages/services/src/runtime.ts
  - packages/services/src/domains/brief/model.ts
  - packages/services/src/domains/brief/services/brief.ts
  - packages/services/src/domains/work/poke.ts
  - packages/core/src/workflow-start.ts
  - packages/workflow-setup/src/start.ts
  - packages/services/tests/brief-fidelity.test.ts
  - packages/cli/tests/skills-cli.test.ts
  - packages/cli/tests/setup-dotted.test.ts
  - packages/cli/tests/workflow-check-mode.test.ts
  - packages/cli/tests/command-line-holds-no-rule.test.ts
  - packages/cli/tests/run-limits.test.ts
  - docs/development/shared-runtime-extraction.md
  - docs/manifest.json

  - packages/services/src/domains/work/operations/run-work.ts
  - packages/services/src/domains/workflows/services/workflows.ts
  - examples/a-whole-project/tests/project.test.ts
  - plugins/prove/tests/scenario.test.ts
  - packages/services/src/domains/contract/model.ts
  - packages/services/src/domains/contract/services/contract.ts
  - packages/core/src/operation.ts
deviations:
  - ".github/workflows/release.yml: bump sf toolchain to 0.4.5 matching catalog.lock.json"
  - ".github/workflows/software-factory.yml: bump sf toolchain to 0.4.5 matching catalog.lock.json"
  - "CONTRIBUTING.md: bump sf toolchain to 0.4.5 matching catalog.lock.json"
  - "docs/development/contributing.md: bump sf toolchain to 0.4.5 matching catalog.lock.json"
  - "examples/workflow-composition/tests/walkthrough.test.ts: pass --compose to workflow check as the sole composition selector"
criteria:
  - { id: A1, done: true, statement: "a commander command added under packages/cli outside the host list fails the build, naming the command", proof: "test:packages/cli/tests/command-line-holds-no-rule.test.ts#commander", sources: [S2, S4, S6] }
  - { id: A2, done: true, statement: "a port imported by anything under packages/cli but a host command fails the build, naming the file", proof: "test:packages/cli/tests/command-line-holds-no-rule.test.ts#port", sources: [S1, S6] }
  - { id: A3, done: true, statement: "an operation id written as a literal under packages/cli fails the build, naming the id and the file", proof: "test:packages/cli/tests/command-line-holds-no-rule.test.ts#literal", sources: [S2, S7] }
  - { id: A4, done: true, statement: "every built-in in the list is an operation in packages/services/openapi.json, with its words in its cli binding", proof: "test:packages/services/tests/contract.test.ts#lists", sources: [S3, S8, S10, S30, S31] }
  - { id: A8, done: true, statement: "every operation this row moves is delivered in surface.yaml, and the surface gate is green", proof: "test:packages/services/tests/the-surface-delivers-this-row.test.ts#delivers", sources: [S3, S13, S20, S32] }
  - { id: A9, done: true, statement: "the handbrake is reached only through the StopSwitch the host hands invoke, and a path to PAUSED under packages/services fails the build", proof: "test:packages/cli/tests/command-line-holds-no-rule.test.ts#PAUSED", sources: [S14, S20, S33] }
  - { id: A7, done: true, statement: "update, start and stop are local-only in the services contract, and setup's start operation is local-only on the workflow and writes the same install with every answer as a flag as the questions did", proof: "test:packages/services/tests/contract.test.ts#local-only", sources: [S5, S10, S11, S12, S21, S28, S37] }
  - { id: A5, done: true, statement: "amy stop --all ends the running daemon and holds the next amy run, and amy start releases it and starts the daemon, both through their operations", proof: "test:packages/cli/tests/lifecycle-operations.test.ts#holds", sources: [S5] }
  - { id: A6, done: true, statement: "the ticket-to-qa and errand gates pass on the installed executable with their scripts unchanged", proof: "test:packages/cli/tests/command-surface.test.ts#ticket-to-qa", falsifiers: [misspell_a_generated_word], sources: [S9] }
  - { id: A10, done: true, statement: "every built-in moved into the contract has an input inside the shared accepted set, and none is refused at mount by it, but a workflow start's one record field, spelled --<field>.<key> <value>", proof: "test:packages/services/tests/contract.test.ts#moved", sources: [S15, S17, S22] }
  - { id: A11, done: true, statement: "no command carries a fallback of its own for a machine that does not mount: the rule lives in @amykit/core, and setup, doctor and update declare mount: false and read config, profiles and the npm root through repositories", proof: "test:packages/core/tests/operation.test.ts#without", sources: [S17, S25] }
  - { id: A12, done: true, statement: "setup's input lists only fields amy defines, and no plugin's configSchema field is one of them", proof: "test:packages/services/tests/contract.test.ts#plugin", sources: [S12, S18] }
  - { id: A13, done: true, statement: "every built-in keeps the flags, positionals and defaults a person types today: setup's --harness, --workflow, --channels and --<plugin>.<field>, update's optional [package], brief show and workflow list as defaults, mount-check and discover hidden", proof: "test:packages/cli/tests/command-surface.test.ts#flags", sources: [S3, S19, S21, S22, S24, S27, S28] }
  - { id: A14, done: true, statement: "every built-in writes the same files and directories, starts and stops the same processes and exits with the same codes as today", proof: "test:packages/cli/tests/command-surface.test.ts#files", sources: [S3, S9, S14] }
  - { id: A15, done: true, statement: "every built-in's refusals keep their message and exit code: an input the schema refuses, a missing profile, and a machine that does not mount", proof: "test:packages/cli/tests/command-surface.test.ts#refusal", sources: [S3, S9, S15] }
  - { id: A16, done: true, statement: "setup, doctor and update run on an install with no config, a config that does not parse or a plugin that does not mount, with today's output and exit code, through their operations", proof: "test:packages/cli/tests/broken-install.test.ts#broken", sources: [S3, S25, S35] }
  - { id: A17, done: true, statement: "the skills question lives in the contract: skills with no flag answers a declared error naming the harnesses, all or harness answers as today, and remove's question follows when it moves", proof: "test:packages/services/tests/contract.test.ts#skills", sources: [S16, S26, S36] }
  - { id: A18, done: true, statement: "a workflow declaring an input and a command word has its start operation from the core helper and its command drawn by the generator, with the schema's flags and its record field spelled --<field>.<key>", proof: "test:packages/cli/tests/command-surface.test.ts#draws", sources: [S21, S22, S28, S29, S34, S38] }
  - { id: A19, done: true, statement: "workflow check is the one spelling that changes: --json becomes the envelope and --compose selects the composition check", proof: "test:packages/cli/tests/command-surface.test.ts#envelope", sources: [S23] }
  - { id: A20, done: true, statement: "a workflow's words may nest under a group that already exists, and nothing in packages/cli names that workflow", proof: "test:packages/cli/tests/command-surface.test.ts#nests", sources: [S27, S29, S38] }
  - { id: A21, done: true, statement: "a pass keeps its transition, its work id, its parked or failed reason and its discovery miss through the domain result", proof: "test:packages/services/tests/work-fidelity.test.ts#tick_details", falsifiers: [discard_tick_transition_details], sources: [S2, S9] }
  - { id: A22, done: true, statement: "a run stops when nothing is due instead of spending its whole ceiling", proof: "test:packages/services/tests/work-fidelity.test.ts#idle_termination", falsifiers: [skip_idle_termination], sources: [S2, S9] }
  - { id: A23, done: true, statement: "an installation that was refused is never reported as added", proof: "test:packages/services/tests/work-fidelity.test.ts#fabricated", falsifiers: [fabricate_successful_installation], sources: [S2, S9] }
  - { id: A24, done: true, statement: "a failed mount check answers a declared failure and never zero", proof: "test:packages/services/tests/work-fidelity.test.ts#zero", falsifiers: [zero_on_failed_mount], sources: [S2, S9] }
  - { id: A25, done: true, statement: "update keeps its three failure exits, 1 recoverable, 2 busy and 3 incomplete", proof: "test:packages/services/tests/work-fidelity.test.ts#busy", falsifiers: [collapse_update_exit], sources: [S3, S9] }
  - { id: A26, done: true, statement: "status keeps its records and phases in the structured result every door reads", proof: "test:packages/services/tests/work-fidelity.test.ts#records", falsifiers: [drop_status_records_and_phases], sources: [S2, S9] }
  - { id: A27, done: true, statement: "a green composition keeps its diagnostics in the structured result", proof: "test:packages/services/tests/work-fidelity.test.ts#diagnostics", falsifiers: [drop_composition_diagnostics], sources: [S2, S23] }
  - { id: A28, done: true, statement: "the budget's ceiling, spend and remaining all come from the same window", proof: "test:packages/services/tests/work-fidelity.test.ts#budget_window", falsifiers: [wrong_budget_window], sources: [S2, S9] }
  - { id: A29, done: true, statement: "setup's flat settings record is normalized once, outside the command line, into plugin and field", proof: "test:packages/workflow-setup/tests/settings.test.ts#flat_settings", falsifiers: [misread_setup_settings], sources: [S21, S22, S34] }
  - { id: A30, done: true, statement: "a --json invocation prints exactly one JSON document on its channel", proof: "test:packages/cli/tests/domains-parity.test.ts#document", falsifiers: [duplicate_json_output], sources: [S2, S9] }
  - { id: A31, done: true, statement: "the command line and a headless caller perform the same queue effects from the same policy", proof: "test:packages/cli/tests/queue-parity.test.ts#identical", falsifiers: [diverge_cli_from_headless], sources: [S1, S2, S14] }
  - { id: A32, done: true, statement: "a run whose max is not a whole safe number of moves is refused by its input before any session, pass or persistence, and zero still means no moves", proof: "test:packages/cli/tests/run-limits.test.ts#refused_before_execution", falsifiers: [skip_run_max_validation], sources: [S2, S9] }
  - { id: A33, done: true, statement: "a run interrupted after producing effects reports its actual processed count, steps and stop reason through invoke, JSON and human lines; a paused-before run stays work.paused, and a stopped failed move exits 1", proof: "test:packages/cli/tests/run-limits.test.ts#interrupted_run", falsifiers: [report_requested_max_on_interrupt, print_requested_max_in_run_presentation, refuse_interrupted_run], sources: [S2, S9] }
  - { id: A34, done: true, statement: "a profile-scoped contract keeps amy's built-ins and pre-mount operations usable beside the profile's mounted plugins, marks another profile's operations unusable, and preserves fingerprints and local-only exposure", proof: "test:packages/cli/tests/scoped-contract.test.ts#scoped_usability", falsifiers: [hide_builtin_operations, hide_premount_operations], sources: [S1, S2, S23] }
  - { id: A35, done: true, statement: "a run given max zero opens its session and takes no pass, preserving zero as no moves", proof: "test:packages/cli/tests/run-limits.test.ts#zero", sources: [S2, S9] }
  - { id: A36, done: true, statement: "work.look decides the poke order and the gave-up release in the work domain over queue and store adapters the host supplies, and the CLI capability only reaches the file queue and store", proof: "test:packages/services/tests/work-fidelity.test.ts#gave-up", falsifiers: [skip_look_record_release], sources: [S1, S2, S9] }
  - { id: A37, done: true, statement: "brief.sections, brief.show, brief.write and brief.check decide section declaration, blank refusal, explains keeping, change detection, revision and check judging in the brief domain over storage and file/stdin adapters the host supplies", proof: "test:packages/services/tests/brief-fidelity.test.ts#grooming", falsifiers: [drop_brief_explains], sources: [S1, S2, S9] }
  - { id: A38, done: true, statement: "setup accepts --slack.token abc and --slack.token=abc beside the generic --settings.slack.token, normalizes once outside the CLI, and persists the parsed settings", proof: "test:packages/cli/tests/setup-dotted.test.ts#persists", falsifiers: [drop_bare_record_spelling], sources: [S9, S22, S29] }
  - { id: A39, done: true, statement: "skills with no flag answers the declared question naming the harnesses, a terminal asks and the door re-invokes with the answer in the field the contract names, and the choices stay in the contract", proof: "test:packages/cli/tests/skills-cli.test.ts#re-invokes", falsifiers: [never_ask_in_terminal], sources: [S16, S26, S36, S30] }
  - { id: A40, done: true, statement: "without a terminal the skills command writes every harness found as it did before, with the old notice, and no prompt", proof: "test:packages/cli/tests/skills-cli.test.ts#non-interactive", falsifiers: [keep_question_without_terminal], sources: [S9, S16, S36] }
  - { id: A41, done: true, statement: "skills keeps the effects of --harness, --all, --dir and --recorded, writing the files those flags choose", proof: "test:packages/cli/tests/skills-cli.test.ts#--recorded", sources: [S9, S16] }
  - { id: A42, done: true, statement: "--json answers the skills question as the declared error envelope without prompting, consistent with A30", proof: "test:packages/cli/tests/skills-cli.test.ts#--json", sources: [S16, S26, S30] }
  - { id: A43, done: true, statement: "skills --harness <unknown> is the declared skills.install_failed refusal with exit 1 in human and JSON output, while unexpected installation errors remain internal", proof: "test:packages/cli/tests/skills-cli.test.ts#machine", falsifiers: [plain_skills_harness_error], sources: [S14, S15, S36] }
  - { id: A44, done: true, statement: "workflow check takes the input mode field walk or compose defaulting to walk, and the CLI draws --compose as the declared boolean switch selecting compose while --json stays the envelope and composition diagnostics are preserved", proof: "test:packages/cli/tests/workflow-check-mode.test.ts#compose", falsifiers: [ignore_compose_switch], sources: [S19, S23, S27] }
  - { id: A45, done: true, statement: "the command architecture rule refuses a standalone export registration, and accepts workflow export as the host's only export spelling", proof: "test:packages/cli/tests/command-line-holds-no-rule.test.ts#refuses", sources: [S2, S4, S6, S27] }
  - { id: A46, done: true, statement: "the command architecture rule resolves a command name held in a statically resolvable const and refuses it when it is outside the host list, keeping generated registrations and the declared host exceptions", proof: "test:packages/cli/tests/command-line-holds-no-rule.test.ts#follows", falsifiers: [ignore_indirect_command_names], sources: [S2, S4, S6, S27] }
crosses:
  - { mechanism: status, answer: works, proof: "A4" }
  - { mechanism: install-and-update, answer: works, proof: "A6" }
  - { mechanism: workflow-tooling, answer: works, proof: "A6" }
  - { mechanism: profiles-and-state, answer: works, proof: "A5" }
  - { mechanism: mount-and-capabilities, answer: n/a, why: "the host still assembles the machine as it does today and hands the mounted ports to invoke; nothing about what mounts changes" }
  - { mechanism: queue-and-store, answer: n/a, why: "poke and tick move into domains whose repositories reach the queue and store through the same ports, with claim and recovery unchanged" }
  - { mechanism: config, answer: n/a, why: "config.yaml is read and its template written exactly as today; only which package holds the code changes" }
  - { mechanism: record-migration, answer: n/a, why: "no record format changes: the move relocates code between packages and the stored records are read as they are" }
  - { mechanism: calls, answer: n/a, why: "workflow calls are untouched: the generic start operation starts a walk and changes no call or nesting" }
  - { mechanism: hooks, answer: n/a, why: "before, after and interrupt hooks stay in the workflow's plan; the start operation only begins the walk" }
  - { mechanism: diagram, answer: n/a, why: "no workflow.mmd changes: setup's diagram and every other workflow's stay as drawn" }
  - { mechanism: budget-and-evidence, answer: n/a, why: "the ceiling and the evidence rule are unchanged; the budget command only reads them through the same repository" }
  - { mechanism: attempts-and-waits, answer: n/a, why: "no attempt, wait or usage limit changes: nothing in the move writes a run's attempt accounting" }
  - { mechanism: checkouts-and-leases, answer: n/a, why: "no git tree, worktree or lease code changes: the move touches neither the checkout nor the lease path" }
  - { mechanism: process-locks, answer: n/a, why: "no lock is taken differently: the same file locks guard the same operations before and after the move" }
  - { mechanism: tracker-and-host-writes, answer: n/a, why: "tracker and code host writes keep their claims: only the package owning the command changes, not the operator policy" }
  - { mechanism: events-and-notifications, answer: n/a, why: "events are logged and told once as today; the move re-registers no event or notifier path" }
guarantee:
  - { holds: "every rule the command line runs is the one the server and the SDK run", not_against: "daemon and after-daemon, the host commands, which run the machine itself and hold no rule a client could call" }
  - { holds: "a built-in's input is spelled by the same generator and the same accepted set as a plugin's", not_against: "setup's one settings map (S22), which the accepted set admits by name" }
cut:
  - "a plugin's settings as setup's input: they belong to amy setup <plugin> (S18)"
  - "renaming a command while it moves: refused, the move is proven by nothing typed changing (S9)"
exit: "packages/cli holds the generator, the host commands the plan names and, until the-workflows-are-seen-everywhere lands, amy remove and amy workflow export; every other built-in is an operation in the contract, and both lifecycle gates pass with their scripts unchanged"
---
# The command line holds no rule

The built-in commands did their work inside the command line, so every other door would need its own copy. They are operations in the services' domains, and the command line keeps only its host commands and the generator that draws the rest.

## What moved

Every built-in in the list is an operation in `@amykit/services`, with its typing words in its cli binding and its row delivered in `surface.yaml`. The services reach the handbrake through the StopSwitch the host hands invoke; no path under `packages/services` names `PAUSED`.

## What the host keeps

The host list is `daemon`, `after-daemon`, `remove` and `workflow export`; `packages/cli/src/command-rule.ts` refuses any other commander command, a port import outside the host's modules, an operation id written as a literal, and a path to `PAUSED` under the services. The generator merges groups with the host's and the services', spells a workflow start's record field as `--<field>.<key>`, and draws hidden commands and defaults.

## What it costs

`update`, `start` and `stop` are local-only; `setup`, `doctor` and `update` read the install before anything mounts, so a config that does not parse is reported rather than crashing the door.
