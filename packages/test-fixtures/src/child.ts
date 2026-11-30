import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import type { CommandResult } from "@amykit/core";

/**
 * A child that answers a runner the way the CLI would.
 *
 * A host's runner starts children, and that is how a watched agent run is
 * ended, so a stand-in host needs one. It reads the prompt it was handed, asks
 * the runner what it would have answered for that prompt, and prints it.
 */
class PrintedChild extends EventEmitter {
  readonly stdout = new PassThrough();
  readonly stderr = new PassThrough();
  readonly stdin = new PassThrough();
  private answered = false;

  constructor(private readonly start: (prompt: string) => Promise<CommandResult>) {
    super();
    let prompt = "";
    this.stdin.setEncoding("utf8");
    this.stdin.on("data", (chunk: string) => {
      prompt += chunk;
    });
    this.stdin.on("error", () => {});
    this.stdin.on("end", () => void this.answer(prompt));
    this.stdin.resume();
  }

  kill(signal: string = "SIGTERM"): boolean {
    if (!this.answered) {
      this.answered = true;
      this.emit("close", null, signal);
    }
    return true;
  }

  private async answer(prompt: string): Promise<void> {
    if (this.answered) return;
    this.answered = true;
    const result = await this.start(prompt);
    this.stdout.end(result.stdout ?? "");
    this.stderr.end(result.stderr ?? "");
    this.emit("close", result.exitCode, null);
  }
}

/** The child `runner.spawn` answers with: one prompt in, one answer, one close. */
export function printingChild(start: (prompt: string) => Promise<CommandResult>): ChildProcessWithoutNullStreams {
  return new PrintedChild(start) as unknown as ChildProcessWithoutNullStreams;
}
