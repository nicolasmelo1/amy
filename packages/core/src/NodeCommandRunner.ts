import {
  ChildProcess,
  ChildProcessWithoutNullStreams,
  spawn,
} from "node:child_process";
import { CommandResult, CommandRunner, RunOptions } from "./ports/CommandRunner.js";

const DEFAULT_TIMEOUT_MS = 30 * 60 * 1000;

/**
 * The environment a child is given: the caller's whole, or this process's own
 * when the caller built none. Laid over ours, a key a profile built elsewhere
 * left out came back in the child, which is the thing this keeps from happening.
 */
function environmentOf(given: Record<string, string> | undefined): NodeJS.ProcessEnv {
  if (process.env.SF_FALSIFIER === "merge_given_environment") {
    return { ...process.env, ...given };
  }
  return given ?? process.env;
}

export class NodeCommandRunner implements CommandRunner {
  /**
   * Every child still running.
   *
   * Tracked so a stop request can actually end the work in flight. Refusing
   * to start the next thing is not stopping: an agent call can run for half
   * an hour, and until it is killed nothing has stopped.
   */
  private readonly live = new Set<ChildProcess>();

  /** Ends every child still running, and says how many there were. */
  killAll(signal: NodeJS.Signals = "SIGTERM"): number {
    const running = [...this.live];
    for (const child of running) {
      child.kill(signal);
    }
    return running.length;
  }

  spawn(
    command: string,
    args: readonly string[],
    options: Pick<RunOptions, "cwd" | "env" | "detached"> = {},
  ): ChildProcessWithoutNullStreams {
    const child = spawn(command, [...args], {
      cwd: options.cwd,
      env: environmentOf(options.env),
      stdio: ["pipe", "pipe", "pipe"],
      detached: options.detached ?? false,
    });
    this.live.add(child);
    child.once("close", () => this.live.delete(child));
    return child;
  }

  run(
    command: string,
    args: readonly string[],
    options: RunOptions = {},
  ): Promise<CommandResult> {
    const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;

    return new Promise((resolve) => {
      const child = this.spawn(command, args, options);

      let stdout = "";
      let stderr = "";
      let settled = false;

      const settle = (exitCode: number | null, extra = ""): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve({
          ok: exitCode === 0,
          exitCode,
          stdout: options.trim === false ? stdout : stdout.trim(),
          stderr: (stderr + extra).trim(),
        });
      };

      child.stdout.on("data", (data: Buffer) => {
        stdout += data.toString();
      });
      child.stderr.on("data", (data: Buffer) => {
        stderr += data.toString();
      });

      child.on("error", (error) => settle(null, `\ncould not start ${command}: ${error.message}`));
      child.on("close", (code) => settle(code));

      const timer = setTimeout(() => {
        child.kill();
        settle(null, `\n${command} timed out after ${timeoutMs}ms`);
      }, timeoutMs);

      if (options.stdin !== undefined) {
        child.stdin.on("error", () => {});
        child.stdin.end(options.stdin);
      } else {
        child.stdin.end();
      }
    });
  }
}
