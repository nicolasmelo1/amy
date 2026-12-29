import { z } from "zod";

export const queueLines = (what: string) =>
  z.object({ lines: z.array(z.string()).describe(what) });
