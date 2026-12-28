import { defineOperation } from "@amykit/core";
import { z } from "zod";
import { ContractService } from "../services/contract.js";

const input = z.object({
    check: z.boolean().default(false).describe("say whether the contract builds, and refuse one that does not")
  });
const output = z.object({
    built: z.boolean().describe("whether the contract built"),
    lines: z.array(z.string()).describe("the document, or what the check said")
  });

export const getContract = defineOperation({
  id: "contract.read",
  domain: "contract",
  summary: "This install's whole contract, amy's services and every mounted plugin's operations, as an OpenAPI document",
  description: "Builds the OpenAPI document from the services and every operation the install mounts, or says whether it builds. Never writes.",
  input,
  output,
  errors: {},
  writes: [],
  mount: true,
  localOnly: false,
  http: { method: "get", path: "/v1/contract" },
  cli: { words: ["contract"] },
  examples: [{ summary: "a call", input: {"check": true}, output: {"built": true, "lines": ["the contract builds: 27 operation(s)"]} }],
  async handler(input, context) {
    return await new ContractService(context).run<z.output<typeof output>>("contract.read", input as Record<string, unknown>);
  },
});
