import { defineOperation } from "@amykit/core";
import { z } from "zod";
import { ContractService } from "../services/contract.js";

const input = z.object({
  check: z.boolean().default(false).describe("say whether the contract builds, and refuse one that does not"),
});

const output = z.object({
  valid: z.boolean().describe("whether the OpenAPI document built cleanly"),
  operationCount: z.number().int().describe("the number of operations in the built contract"),
  documentJson: z.string().optional().describe("the serialized OpenAPI 3.1 document, omitted when --check is set"),
});

export const getContract = defineOperation({
  id: "contract.read",
  domain: "contract",
  summary: "This install's whole contract, amy's services and every mounted plugin's operations, as an OpenAPI document",
  description: "Builds the OpenAPI document from the services and every operation the install mounts, or says whether it builds. Never writes.",
  input,
  output,
  errors: {
    "contract.unbuildable": {
      description: "the install's config or one of its mounted plugins could not be read to build the contract",
      example: { summary: "an unreadable install", input: { check: true } },
    },
  },
  writes: [],
  mount: true,
  localOnly: false,
  http: { method: "get", path: "/v1/contract" },
  cli: { words: ["contract"], presentation: "contract" },
  examples: [{ summary: "a call", input: { check: true }, output: { valid: true, operationCount: 28 } }],
  async handler(parsed, context) {
    return await new ContractService(context).read(parsed);
  },
});
