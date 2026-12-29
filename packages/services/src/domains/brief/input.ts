import { z } from "zod";

export const briefInput = z.object({
  id: z.string().describe("the brief id, as the workflow named it"),
});

export const briefLines = (what: string) => z.object({ lines: z.array(z.string()).describe(what) });
