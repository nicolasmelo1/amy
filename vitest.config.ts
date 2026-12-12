import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const here = dirname(fileURLToPath(import.meta.url));

// Resolved to source rather than to dist, so a test run does not depend on a
// build having happened first. `tsc --build` is what checks the published
// shape.
export default defineConfig({
  test: {
    // The suite is larger and runs files in parallel; a test that touches the
    // filesystem can wait behind another worker on a loaded machine.
    testTimeout: 30_000,
    include: ["packages/*/tests/**/*.test.ts", "plugins/*/tests/**/*.test.ts", "examples/*/tests/**/*.test.ts", "scripts/docs/tests/**/*.test.ts", "scripts/plans/tests/**/*.test.ts", "scripts/tests/**/*.test.ts"],
    // fast-check runs from a fixed seed, so a property a plan cites is
    // deterministic. See CONTRIBUTING.md, on `property:` proofs.
    setupFiles: ["scripts/git.setup.ts", "scripts/properties.setup.ts"],
    // Every temporary directory a test makes lands in one per run, removed
    // when the run ends. See scripts/tmp.setup.ts.
    globalSetup: ["scripts/tmp.setup.ts"],

    // Named explicitly, or the default pattern walks
    // `.software-factory/mutations` as well, where the repositories are
    // deliberately broken.
    benchmark: { include: ["packages/*/tests/**/*.bench.ts", "plugins/*/tests/**/*.bench.ts"] },
    coverage: {
      provider: "v8",
      include: ["packages/*/src/**/*.ts", "packages/*/src/**/*.tsx", "plugins/*/src/**/*.ts", "examples/*/src/**/*.ts"],
      // Barrels re-export and nothing else, so covering them measures nothing.
      exclude: ["packages/*/src/index.ts", "plugins/*/src/index.ts", "examples/*/src/index.ts", "packages/test-fixtures/**"],
      reporter: ["text-summary"],
      // Set just under what the suite achieves today, so coverage can only be
      // ratcheted up. Raise these when they stop hurting, never lower them.
      thresholds: {
        statements: 87,
        branches: 83,
        functions: 85,
        lines: 89,
      },
    },
  },
  // A view is JSX compiled against amy's own runtime, never React's.
  oxc: { jsx: { runtime: "automatic", importSource: "@amykit/ui" } },
  resolve: {
    alias: {
      "@amykit/core": resolve(here, "packages/core/src/index.ts"),
      "@amykit/workflow-ticket-to-qa": resolve(here, "examples/workflow-ticket-to-qa/src/index.ts"),
      "@amykit/workflow-note-to-plan": resolve(here, "examples/workflow-note-to-plan/src/index.ts"),
      "@amykit/workflow-pull-request": resolve(here, "examples/workflow-pull-request/src/index.ts"),
      "@amykit/workflow-testkit": resolve(here, "packages/workflow-testkit/src/index.ts"),
      "@amykit/model-specs": resolve(here, "packages/model-specs/src/index.ts"),
      "@amykit/plugin-file-queue": resolve(here, "plugins/file-queue/src/index.ts"),
      "@amykit/plugin-file-worktree": resolve(here, "plugins/file-worktree/src/index.ts"),
      "@amykit/plugin-file-log": resolve(here, "plugins/file-log/src/index.ts"),
      "@amykit/plugin-file-store": resolve(here, "plugins/file-store/src/index.ts"),
      "@amykit/plugin-file-brief-store": resolve(here, "plugins/file-brief-store/src/index.ts"),
      "@amykit/plugin-file-notes": resolve(here, "plugins/file-notes/src/index.ts"),
      "@amykit/plugin-plan-check": resolve(here, "plugins/plan-check/src/index.ts"),
      "@amykit/plugin-serial-engine": resolve(here, "plugins/serial-engine/src/index.ts"),
      "@amykit/plugin-concurrent-engine": resolve(here, "plugins/concurrent-engine/src/index.ts"),
      "@amykit/plugin-linear": resolve(here, "plugins/linear/src/index.ts"),
      "@amykit/plugin-github": resolve(here, "plugins/github/src/index.ts"),
      "@amykit/plugin-claude": resolve(here, "plugins/claude/src/index.ts"),
      "@amykit/plugin-command-gate": resolve(here, "plugins/command-gate/src/index.ts"),
      "@amykit/plugin-notify-fanout": resolve(here, "plugins/notify-fanout/src/index.ts"),
      "@amykit/plugin-notify-hermes": resolve(here, "plugins/notify-hermes/src/index.ts"),
      "@amykit/plugin-notify-inbox": resolve(here, "plugins/notify-inbox/src/index.ts"),
      "@amykit/plugin-slack": resolve(here, "plugins/slack/src/index.ts"),
      "@amykit/agent-kit": resolve(here, "packages/agent-kit/src/index.ts"),
      "@amykit/plugin-codex": resolve(here, "plugins/codex/src/index.ts"),
      "@amykit/plugin-hermes-agent": resolve(here, "plugins/hermes-agent/src/index.ts"),
      "@amykit/plugin-agent-relay": resolve(here, "plugins/agent-relay/src/index.ts"),
      "@amykit/plugin-ui-stub": resolve(here, "plugins/ui-stub/src/index.ts"),
      "@amykit/workflow-feature-grooming": resolve(here, "examples/workflow-feature-grooming/src/index.ts"),
      "@amykit/plugin-prove": resolve(here, "plugins/prove/src/index.ts"),
      "@amykit/plugin-agent-browser": resolve(here, "plugins/agent-browser/src/index.ts"),
      "@amykit/plugin-agent-desktop": resolve(here, "plugins/agent-desktop/src/index.ts"),
      "@amykit/plugin-terminal": resolve(here, "plugins/terminal/src/index.ts"),
      "@amykit/cli": resolve(here, "packages/cli/src/index.ts"),
      // The runtimes before the package: an alias matches by prefix, so
      // `@amykit/ui` alone would swallow `@amykit/ui/jsx-runtime`.
      "@amykit/ui/jsx-runtime": resolve(here, "packages/ui/src/jsx-runtime.ts"),
      "@amykit/ui/jsx-dev-runtime": resolve(here, "packages/ui/src/jsx-dev-runtime.ts"),
      "@amykit/ui/frame": resolve(here, "packages/ui/src/frame/index.ts"),
      "@amykit/ui-conformance": resolve(here, "packages/ui-conformance/src/index.ts"),
      "@amykit/ui": resolve(here, "packages/ui/src/index.ts"),
      "@amykit/test-fixtures": resolve(here, "packages/test-fixtures/src/index.ts"),
      "@amykit/services": resolve(here, "packages/services/src/index.ts")
    },
  },
});
