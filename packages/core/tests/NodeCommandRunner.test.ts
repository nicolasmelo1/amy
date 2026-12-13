import { describe, it, expect } from "vitest";
import { NodeCommandRunner } from "../src/NodeCommandRunner.js";

const notOnWindows = process.platform !== "win32";

describe("NodeCommandRunner", () => {
  it("reports what a command printed and how it exited", async () => {
    const result = await new NodeCommandRunner().run("sh", ["-c", "echo hello; exit 0"]);

    expect(result).toMatchObject({ ok: true, exitCode: 0, stdout: "hello" });
  });

  it("keeps stderr apart from stdout", async () => {
    const result = await new NodeCommandRunner().run("sh", ["-c", "echo out; echo err 1>&2; exit 3"]);

    expect(result.stdout).toBe("out");
    expect(result.stderr).toBe("err");
    expect(result.exitCode).toBe(3);
    expect(result.ok).toBe(false);
  });

  it("keeps stdout whole when asked not to trim it", async () => {
    const result = await new NodeCommandRunner().run("sh", ["-c", "printf '  hello  \\n'"], { trim: false });

    expect(result.stdout).toBe("  hello  \n");
  });

  it("pipes stdin when it is given", async () => {
    const result = await new NodeCommandRunner().run("cat", [], { stdin: "from stdin" });

    expect(result.stdout).toBe("from stdin");
  });

  it("says so when the command does not exist, rather than hanging", async () => {
    const result = await new NodeCommandRunner().run("amy-no-such-command", []);

    expect(result.ok).toBe(false);
    expect(result.stderr).toContain("could not start");
  });

  it("gives up on a command that outruns its timeout", async () => {
    const result = await new NodeCommandRunner().run("sleep", ["30"], { timeoutMs: 50 });

    expect(result.ok).toBe(false);
    expect(result.stderr).toContain("timed out");
  });

  it("kills nothing when nothing is running", () => {
    expect(new NodeCommandRunner().killAll()).toBe(0);
  });

  it.runIf(notOnWindows)("ends a child that is still running, and says how many", async () => {
    // This is what makes the handbrake a handbrake. Refusing to start the
    // next thing while a half-hour agent call keeps going is not stopping.
    const runner = new NodeCommandRunner();
    const running = runner.run("sleep", ["30"]);

    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(runner.killAll()).toBe(1);

    const result = await running;
    expect(result.ok).toBe(false);
  });

  it.runIf(notOnWindows)("stops counting a child once it has finished", async () => {
    const runner = new NodeCommandRunner();

    await runner.run("sh", ["-c", "exit 0"]);

    expect(runner.killAll()).toBe(0);
  });

  it.runIf(notOnWindows)("ends every child, not just the first", async () => {
    const runner = new NodeCommandRunner();
    const running = [runner.run("sleep", ["30"]), runner.run("sleep", ["30"])];

    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(runner.killAll()).toBe(2);

    await Promise.all(running);
  });

  it.runIf(notOnWindows)("gives the child the environment it is given, and nothing else of this process's", async () => {
    // An environment built for one profile leaves out the keys it does not
    // mean, and it must stay that way: merged over this process's own, a key
    // the caller dropped came back into the child.
    const omitted = "AMY_TEST_OMITTED_BY_CALLER";
    process.env[omitted] = "from this process";
    try {
      const result = await new NodeCommandRunner().run(
        "sh",
        ["-c", 'printf "%s|%s" "${AMY_TEST_GIVEN_BY_CALLER:-absent}" "${AMY_TEST_OMITTED_BY_CALLER:-absent}"'],
        { env: { PATH: process.env.PATH ?? "", AMY_TEST_GIVEN_BY_CALLER: "from the caller" } },
      );

      expect(result.stdout).toBe("from the caller|absent");
    } finally {
      delete process.env[omitted];
    }
  });

  it.runIf(notOnWindows)("hands the child this process's environment when the caller gives none", async () => {
    const inherited = "AMY_TEST_INHERITED";
    process.env[inherited] = "from this process";
    try {
      const result = await new NodeCommandRunner().run("sh", ["-c", 'printf "%s" "$AMY_TEST_INHERITED"']);

      expect(result.stdout).toBe("from this process");
    } finally {
      delete process.env[inherited];
    }
  });
});
