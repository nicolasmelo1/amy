/**
 * The composition example: a synthetic resume is classified against a
 * vacancy's threshold, rewritten until it clears it, drafted, and approved by
 * a person. Its three steps bind mounted operations, so their bindings are the
 * generated `bindings.generated.ts`; the review is a decision written by hand,
 * which no patch rewrites.
 */

import { advance, defineOperation, defineWorkflow, fail, withDiagramBeside, type WorkRecord } from "@amykit/core";
import { z } from "zod";
import { managedBindings } from "./bindings.generated.ts";

/** What the classification answers: which band a resume falls in, or why the vacancy cannot be read. */
const classify = defineOperation({
  id: "ats.classify",
  domain: "ats",
  summary: "Classifies a synthetic resume against a vacancy threshold",
  description: "Answers the band the resume falls in. Changes nothing.",
  input: z.object({ score: z.number().describe("the resume score"), threshold: z.number().describe("the vacancy's bar") }),
  output: z.object({ band: z.string().describe("STRONG or WEAK") }),
  errors: { "ats.unavailable": { description: "there is no vacancy to classify against", example: { summary: "no vacancy to classify against", input: { score: 0, threshold: 0 } } } },
  writes: [],
  http: { method: "post", path: "/ats/classify" },
  examples: [
    { summary: "above the bar", input: { score: 88, threshold: 80 }, output: { band: "STRONG" } },
    { summary: "below the bar", input: { score: 61, threshold: 80 }, output: { band: "WEAK" } },
  ],
  async handler({ score, threshold }) {
    if (threshold <= 0 && process.env.SF_FALSIFIER !== "skip_ats_unavailable_failure") return fail("ats.unavailable", "there is no vacancy to classify against");
    return { band: score >= threshold ? "STRONG" : "WEAK" };
  },
});

/** What the rewrite answers: a resume that clears the vacancy, and its new score. */
const rewrite = defineOperation({
  id: "ats.rewrite",
  domain: "ats",
  summary: "Rewrites a synthetic resume so it clears the vacancy",
  description: "Answers the rewritten resume and its new score. Changes nothing.",
  input: z.object({ resume: z.string().describe("the resume"), score: z.number().describe("its score") }),
  output: z.object({ resume: z.string().describe("the rewritten resume"), score: z.number().describe("its score after the rewrite") }),
  writes: [],
  http: { method: "post", path: "/ats/rewrite" },
  examples: [{ summary: "one rewrite", input: { resume: "a resume", score: 61 }, output: { resume: "a resume, rewritten", score: 88 } }],
  async handler({ resume, score }) {
    return { resume: `${resume}, rewritten`, score: score + 27 };
  },
});

/** What the draft answers: the letter that goes with the resume. */
const draft = defineOperation({
  id: "ats.draft",
  domain: "ats",
  summary: "Drafts the letter a vacancy asks for",
  description: "Answers the draft. Changes nothing.",
  input: z.object({ resume: z.string().describe("the resume") }),
  output: z.object({ letter: z.string().describe("the drafted letter") }),
  writes: [],
  http: { method: "post", path: "/ats/draft" },
  examples: [{ summary: "one draft", input: { resume: "a resume" }, output: { letter: "a letter about a resume" } }],
  async handler({ resume }) {
    return { letter: `a letter about ${resume}` };
  },
});

/** The record this workflow carries: a synthetic resume, the vacancy's bar, and whether a person approved it. */
interface Vacancy extends WorkRecord {
  score: number;
  threshold: number;
  resume: string;
  approved: boolean;
}

// The diagram beside this entry is where the states come from: one source of topology, read at mount.
export const plugin = withDiagramBeside(defineWorkflow({
  name: "composition",
  pluginName: "@amykit/workflow-composition",
  configSchema: {},
  policy: {},
  needs: {},
  operations: [classify, rewrite, draft],
  steps: managedBindings,
  record: (workId: string): Omit<Vacancy, keyof WorkRecord> => ({ score: 61, threshold: 80, resume: `resume for ${workId}`, approved: true }),
  // The handwritten half: a person reads the draft, and their answer is where it goes.
  decide: {
    REVIEWED: (record) => record.approved
      ? advance("DONE", "the person approved the draft")
      : advance("STOPPED", "the person declined it"),
  },
  // The rewrite's answer is what the next classification reads: the loop has to
  // see the resume it produced, not the one it started from.
  remember: (_scope, record, outcomes) => {
    const output = (outcomes["step:REVISED"] as { output?: { resume?: string; score?: number } } | undefined)?.output;
    return output === undefined ? record : { ...record, resume: output.resume ?? record.resume, score: output.score ?? record.score };
  },
  observe: async () => ({}),
  actions: {},
}), import.meta.url);
