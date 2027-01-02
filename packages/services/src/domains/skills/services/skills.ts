import { fail, type Failure, type OperationContext } from "@amykit/core";
import { capabilityOf, type ServicesRuntime, type SkillsInstallResult } from "../../../runtime.js";

export class SkillsService {
  constructor(private readonly context: OperationContext) {}

  async install(input: {
    all: boolean;
    harness?: string;
    dir?: string;
    recorded: boolean;
  }): Promise<SkillsInstallResult | Failure> {
    if (!input.all && input.harness === undefined && input.dir === undefined && !input.recorded) {
      const runtime = (this.context.host as ServicesRuntime | undefined)?.skills;
      const detected = runtime ? await runtime.detectHarnesses() : [];
      const choices = ["all", ...detected.filter((name) => name !== "all")];
      return fail(
        "skills.harness_question",
        "amy skills needs a harness: pass --all, --harness <name>, --dir <path> or --recorded",
        {
          question: "Which harnesses should amy's skills be written to?",
          choices,
          harnesses: detected,
        },
      );
    }
    const runtime = capabilityOf(this.context, "skills", "skills.install");
    return await runtime.install(input);
  }
}
