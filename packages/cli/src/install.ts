import fs from "node:fs";
import path from "node:path";
import { CommandResult, CommandRunner, RunOptions } from "@amykit/core";

/**
 * The package manager name for display or non-Windows execution.
 */
export function packageManager(platform: string = process.platform): string {
  return platform === "win32" ? "npm.cmd" : "npm";
}

function findWindowsNpmCli(
  env: NodeJS.ProcessEnv = process.env,
  execPath: string = process.execPath,
  exists: (file: string) => boolean = fs.existsSync,
): string | undefined {
  const fromEnv = env.npm_execpath?.trim();
  if (fromEnv && /npm-cli\.js$/i.test(fromEnv) && exists(fromEnv)) return fromEnv;

  const nodeDir = path.dirname(execPath);
  const directCandidates = [
    path.join(nodeDir, "node_modules", "npm", "bin", "npm-cli.js"),
    path.join(nodeDir, "..", "lib", "node_modules", "npm", "bin", "npm-cli.js"),
  ];
  for (const candidate of directCandidates) {
    if (exists(candidate)) return candidate;
  }

  const rawPath = env.PATH ?? env.Path ?? "";
  for (const entry of rawPath.split(path.delimiter).filter(Boolean)) {
    const candidate = path.join(entry, "node_modules", "npm", "bin", "npm-cli.js");
    if (exists(candidate)) return candidate;
  }
  return undefined;
}

type NpmInvocation =
  | { ok: true; command: string; args: string[]; displayCommand: string }
  | { ok: false; error: string; displayCommand: string };

interface NpmResolveOptions {
  platform?: string;
  env?: NodeJS.ProcessEnv;
  execPath?: string;
  exists?: (file: string) => boolean;
}

/**
 * Resolves how to invoke npm safely on the current platform.
 *
 * On macOS and Linux, spawns `npm` directly with the exact same arguments as before.
 * On Windows, resolves `npm-cli.js` and invokes it via `process.execPath` without a shell,
 * avoiding Node's `spawn EINVAL` on `.cmd` shims and eliminating cmd.exe argument injection.
 */
function resolveNpmInvocation(
  args: readonly string[],
  options: NpmResolveOptions = {},
): NpmInvocation {
  const platform = options.platform ?? process.platform;
  const displayCommand = shellCommand("npm", args, platform);
  if (platform !== "win32") {
    return { ok: true, command: "npm", args: [...args], displayCommand };
  }
  const execPath = options.execPath ?? process.execPath;
  const npmCli = findWindowsNpmCli(options.env ?? process.env, execPath, options.exists ?? fs.existsSync);
  if (!npmCli) {
    return {
      ok: false,
      displayCommand,
      error: "Could not find npm (npm-cli.js) on this machine. Install Node.js with npm (https://nodejs.org) or ensure npm is on your PATH.",
    };
  }
  return { ok: true, command: execPath, args: [npmCli, ...args], displayCommand };
}

/** Single entry point for running npm across all amy commands. */
export async function runNpm(
  runner: CommandRunner,
  args: readonly string[],
  options?: RunOptions,
  resolveOptions?: NpmResolveOptions,
): Promise<CommandResult> {
  const invocation = resolveNpmInvocation(args, resolveOptions);
  if (!invocation.ok) {
    return { ok: false, exitCode: 127, stdout: "", stderr: invocation.error };
  }
  return runner.run(invocation.command, invocation.args, options);
}

export function shellCommand(command: string, args: readonly string[], platform: string = process.platform): string {
  return [command, ...args].map((value) => shellQuote(value, platform)).join(" ");
}

function shellQuote(value: string, platform: string): string {
  if (platform === "win32") {
    const escaped = value.replaceAll("^", "^^").replace(/["&|<>%!()]/gu, "^$&");
    return /[\s"%!...&|<>^()]/u.test(value) ? `"${escaped}"` : escaped;
  }
  return /^[A-Za-z0-9_./:@=-]+$/.test(value) ? value : `'${value.replaceAll("'", "'\"'\"'")}'`;
}

/**
 * What every install into amy's own root says: no audit or funding noise,
 * and a package given as a path installed as a copy with its dependencies
 * rather than a link. Every workflow imports the core it is declared with,
 * and a link resolves that import from wherever the path lies, where there
 * is none.
 */
export const PLUGINS_ROOT_FLAGS = ["--no-audit", "--no-fund", "--install-links"] as const;

export interface InstallOutcome {
  ok: boolean;
  /** What was run, so a failure can be retried by hand. */
  command: string;
  output: string;
}

/**
 * Installs packages into amy's own npm root — `<home>/plugins`.
 *
 * A plugin is resolved by name at run time, but not by walking up from this
 * file: amy's loader resolves through that root explicitly, so the packages
 * belong to amy's state directory rather than to a global prefix every other
 * tool on the machine shares. A plugin installed here is one `npm install -g`
 * never has to be asked about, and `npm prefix -g` can point anywhere without
 * amy caring.
 *
 * Ten minutes rather than the runner's default, because a cold npm cache on a
 * slow connection is not a hang, and killing it half way leaves a root
 * somebody has to repair by hand.
 */
export async function installIntoPluginsRoot(
  runner: CommandRunner,
  root: string,
  packages: readonly string[],
): Promise<InstallOutcome> {
  const args = ["install", "--prefix", root, ...PLUGINS_ROOT_FLAGS, "--", ...packages];
  const command = shellCommand(packageManager(), args);

  const result = await runNpm(runner, args, { timeoutMs: 10 * 60 * 1000 });

  return {
    ok: result.ok,
    command,
    // Both streams: npm says the interesting part on stderr about half the
    // time, and a summary that drops the line that mattered is worse than
    // the noise.
    output: [result.stdout, result.stderr].filter(Boolean).join("\n").trim(),
  };
}

/**
 * The manifest a plugin root resolves through, written before its first
 * install.
 *
 * npm reads the `package.json` it finds at the prefix; without one it walks
 * up looking for the nearest project, which on a scratch machine could be
 * anything. This makes the root a real, private npm root from the moment
 * amy needs it, and re-writing it loses nothing: it never carries anything
 * but amy's own word `private`.
 */
export function ensurePluginsRoot(root: string): string {
  const manifest = path.join(root, "package.json");
  if (!fs.existsSync(manifest)) {
    fs.mkdirSync(root, { recursive: true });
    fs.writeFileSync(manifest, `${JSON.stringify({ name: "amy-plugins", private: true }, null, 2)}\n`, "utf-8");
  }
  return root;
}