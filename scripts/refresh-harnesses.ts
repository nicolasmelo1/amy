// Deterministic harness version refresher for Codex, Claude Code, and Hermes.
//
//   tsx scripts/refresh-harnesses.ts --check   report harnesses behind latest
//   tsx scripts/refresh-harnesses.ts --update  bump version pins in place
import fs from "node:fs";
import path from "node:path";

const repo = path.resolve(import.meta.dirname, "..");

export interface HarnessRelease {
  readonly name: string;
  readonly current: string;
  readonly latest: string;
}

/** Extracts `major.minor` from a semver string (e.g. `0.177.1` -> `0.177`). */
export function majorMinorOf(version: string): string {
  const match = /^v?(\d+\.\d+)/.exec(version.trim());
  if (!match) throw new Error(`Invalid semver version: ${version}`);
  return match[1]!;
}

/** Updates the Codex protocol minor pin in `plugins/codex/src/plugin.ts`. */
export function bumpCodexPluginPin(source: string, latestVersion: string): string {
  const mm = majorMinorOf(latestVersion);
  const escaped = mm.replace(".", "\\.");
  return source
    .replace(/expected codex-cli \d+\.\d+\.x/, `expected codex-cli ${mm}.x`)
    .replace(/\/\^codex-cli \d+\\\.\d+\\\.\\d\+\(\?:\\s\|\$\)\//, `/^codex-cli ${escaped}\\.\\d+(?:\\s|$)/`);
}

/** Updates the Codex protocol minor pin in test/stand-in files. */
export function bumpCodexTestPin(source: string, currentMajorMinor: string, latestVersion: string): string {
  const mm = majorMinorOf(latestVersion);
  return source
    .replaceAll(`codex-cli ${currentMajorMinor}.`, `codex-cli ${mm}.`)
    .replaceAll(`Codex CLI ${currentMajorMinor}.x`, `Codex CLI ${mm}.x`);
}

async function fetchJson<T>(url: string, headers: Record<string, string> = {}): Promise<T> {
  const res = await fetch(url, { headers: { "user-agent": "amy-contracts-refresh", ...headers } });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res.json() as Promise<T>;
}

async function latestGithubRelease(ownerRepo: string): Promise<string> {
  const token = process.env.GITHUB_TOKEN;
  const headers: Record<string, string> = token ? { authorization: `Bearer ${token}` } : {};
  const releases = await fetchJson<{ tag_name: string; prerelease?: boolean }[]>(
    `https://api.github.com/repos/${ownerRepo}/releases?per_page=10`,
    headers,
  );
  const stable = releases.find((r) => !r.prerelease) ?? releases[0];
  if (!stable) throw new Error(`No releases found for ${ownerRepo}`);
  return stable.tag_name.replace(/^(?:rust-)?v/, "");
}

/** Parses the latest CLI release version from the Antigravity changelog HTML. */
export function parseAntigravityCliVersion(html: string): string {
  const match = /id="rel-cli-(\d+\.\d+\.\d+)"/.exec(html);
  if (!match) throw new Error("No rel-cli version found in Antigravity changelog");
  return match[1]!;
}

async function latestAntigravityVersion(): Promise<string> {
  const res = await fetch("https://antigravity.google/docs/changelog/?tab=cli", {
    headers: { "user-agent": "amy-contracts-refresh" },
  });
  if (!res.ok) throw new Error(`antigravity changelog: HTTP ${res.status}`);
  return parseAntigravityCliVersion(await res.text());
}

async function latestNpmVersion(pkg: string): Promise<string> {
  const data = await fetchJson<{ version: string }>(`https://registry.npmjs.org/${pkg}/latest`);
  return data.version;
}

function readCurrentCodexPin(): string {
  const source = fs.readFileSync(path.join(repo, "plugins/codex/src/plugin.ts"), "utf8");
  const match = /expected codex-cli (\d+\.\d+)\.x/.exec(source);
  return match ? `${match[1]}.x` : "unknown";
}

async function main(): Promise<void> {
  const mode = process.argv.includes("--update") ? "update" : "check";
  const [codexLatest, claudeLatest, hermesLatest, antigravityLatest] = await Promise.all([
    latestGithubRelease("openai/codex"),
    latestNpmVersion("@anthropic-ai/claude-code"),
    latestGithubRelease("NousResearch/hermes-agent"),
    latestAntigravityVersion(),
  ]);

  const codexCurrent = readCurrentCodexPin();
  const codexTarget = `${majorMinorOf(codexLatest)}.x`;
  const report: HarnessRelease[] = [
    { name: "codex", current: codexCurrent, latest: codexLatest },
    { name: "claude-code", current: "unpinned", latest: claudeLatest },
    { name: "hermes-agent", current: "unpinned", latest: hermesLatest },
    { name: "antigravity", current: "unpinned", latest: antigravityLatest },
  ];

  for (const item of report) {
    console.log(`${item.name}: current=${item.current} latest=${item.latest}`);
  }

  if (mode === "update" && codexCurrent !== codexTarget) {
    const currentMm = majorMinorOf(codexCurrent);
    const pluginPath = path.join(repo, "plugins/codex/src/plugin.ts");
    fs.writeFileSync(pluginPath, bumpCodexPluginPin(fs.readFileSync(pluginPath, "utf8"), codexLatest));
    const standIns = [
      "plugins/codex/tests/plugin.test.ts",
      "plugins/codex/tests/usage.test.ts",
      "scripts/docs/sources/packages.ts",
      "packages/cli/src/add.ts",
      "packages/cli/tests/add.test.ts",
      "packages/cli/tests/assemble.test.ts",
      ".software-factory/evidence/ticket-to-qa/bin/codex.ts",
      ".software-factory/evidence/plugin-agent-relay-scenario.sh",
    ];
    for (const rel of standIns) {
      const full = path.join(repo, rel);
      fs.writeFileSync(full, bumpCodexTestPin(fs.readFileSync(full, "utf8"), currentMm, codexLatest));
    }
    console.log(`Updated Codex pin: ${codexCurrent} -> ${codexTarget}`);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  await main();
}
