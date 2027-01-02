import { DeclaredFailure, renderBrief, type OperationContext } from "@amykit/core";
import {
  capabilityOf,
  type BriefCheckResult,
  type BriefMount,
  type BriefRuntime,
  type BriefSectionsResult,
  type BriefShowResult,
  type BriefWriteResult,
} from "../../../runtime.js";
import { asksForABrief, briefMoved, checkBrief, sectionsOf, withSection } from "../model.js";

/** The brief's rules: what is declared, what is refused, what changed and what revision that makes. */
export class BriefService {
  constructor(private readonly context: OperationContext) {}

  private runtime(): BriefRuntime {
    return capabilityOf(this.context, "brief", "brief") as BriefRuntime;
  }

  /** The assembled mount, or the failure the operation's contract declares. */
  private async mount(code: "brief.unavailable" | "brief.missing", id?: string): Promise<Extract<BriefMount, { ok: true }>> {
    const mounted = await this.runtime().mount();
    if (mounted.ok) return mounted;
    if (code === "brief.missing") {
      throw new DeclaredFailure("brief.missing", `there is no brief \`${id ?? ""}\`: ${mounted.why}`, {
        ...(id === undefined ? {} : { id }),
        found: false,
        sections: [],
      });
    }
    throw new DeclaredFailure("brief.unavailable", mounted.why);
  }

  /** A workflow that declares no brief has no sections to answer and no check to run. */
  private refusingNoBrief(mounted: Extract<BriefMount, { ok: true }>): Extract<BriefMount, { ok: true }> {
    if (asksForABrief(mounted.briefs)) return mounted;
    throw new DeclaredFailure(
      "brief.unavailable",
      `the ${mounted.profile} workflow declares no brief: there are no sections to answer and no check to run`,
    );
  }

  async sections(): Promise<BriefSectionsResult> {
    const mounted = this.refusingNoBrief(await this.mount("brief.unavailable"));
    return {
      phases: mounted.briefs.map((one) => ({
        phase: one.phase,
        workflow: one.workflow,
        sections: [...(one.declaration?.sections ?? [])],
        check: one.declaration?.check !== undefined,
      })),
      sections: sectionsOf(mounted.briefs).map((one) => ({ phase: one.phase, section: one.section })),
    };
  }

  async show(input: { id: string }): Promise<BriefShowResult> {
    const mounted = await this.mount("brief.missing", input.id);
    const record = await mounted.store.get(input.id);
    if (!record) return { id: input.id, found: false, sections: [] };
    const view = renderBrief(record);
    return {
      id: record.id,
      found: true,
      sections: record.sections.map((one) => one.name),
      content: view.text,
      text: view.text,
      revision: view.revision,
      explains: [...record.explains],
      updatedAt: record.updatedAt,
    };
  }

  async write(input: { id: string; section: string; body?: string; from?: string; explains?: string }): Promise<BriefWriteResult> {
    const mounted = this.refusingNoBrief(await this.mount("brief.unavailable"));
    const declared = sectionsOf(mounted.briefs).map((one) => one.section);
    const id = input.id;
    if (!declared.includes(input.section)) {
      throw new DeclaredFailure(
        "brief.write_refused",
        `\`${input.section}\` is not a section this workflow's brief declares — it asks for ${declared.map((name) => `\`${name}\``).join(", ")}`,
      );
    }
    const body = (await this.answerOf(input)).replace(/\s+$/, "");
    if (body.trim() === "") {
      throw new DeclaredFailure(
        "brief.write_refused",
        `the answer to \`${input.section}\` is empty: a blank section is one the brief does not answer`,
      );
    }
    const stored = await mounted.store.get(id);
    // SF_FALSIFIER=drop_brief_explains: explaining work ids are not kept from the stored brief.
    const keptExplains = process.env.SF_FALSIFIER === "drop_brief_explains" ? [] : stored?.explains ?? [];
    const explains = input.explains !== undefined
      ? input.explains.split(",").map((one) => one.trim()).filter((one) => one !== "")
      : keptExplains;
    const sections = withSection(mounted.briefs, stored, input.section, body);
    if (stored && !briefMoved(stored, sections, explains)) {
      return { id: stored.id, section: input.section, written: false, revision: stored.revision };
    }
    const written = await mounted.store.write({ id, sections, explains, at: new Date().toISOString() });
    return { id: written.id, section: input.section, written: true, revision: written.revision };
  }

  /** The answer as it was written: a body argument, a file `--from` names, or standard input. */
  private async answerOf(input: { body?: string; from?: string }): Promise<string> {
    if (input.from !== undefined) {
      if (input.body !== undefined) {
        throw new DeclaredFailure(
          "brief.write_refused",
          "a body and `--from` were both given: `--from <file>` is how the answer arrives",
        );
      }
      const runtime = this.runtime();
      const read = runtime.readFile === undefined
        ? { refused: `could not read \`${input.from}\`: the runtime cannot read a file` }
        : await runtime.readFile(input.from);
      if ("refused" in read) throw new DeclaredFailure("brief.write_refused", read.refused);
      return read.body;
    }
    if (input.body === undefined || input.body === "-") {
      return this.runtime().readStdin === undefined ? "" : await this.runtime().readStdin!();
    }
    return input.body;
  }

  async check(input: { id: string }): Promise<BriefCheckResult> {
    const mounted = this.refusingNoBrief(await this.mount("brief.unavailable"));
    const result = await checkBrief(mounted.briefs, input.id, await mounted.store.get(input.id), mounted.offered);
    return {
      id: input.id,
      ok: result.refusals.length === 0,
      missing: result.refusals.filter((r) => r.section !== undefined).map((r) => r.section!),
      problems: result.refusals.map((r) => r.rule),
      revision: result.revision,
      refusals: result.refusals.map((r) => ({
        phase: r.phase,
        workflow: r.workflow,
        ...(r.section !== undefined ? { section: r.section } : {}),
        rule: r.rule,
      })),
      next: result.next === null ? null : { phase: result.next.phase, section: result.next.section },
    };
  }
}
