import type { OperationContext } from "@amykit/core";
import {
  capabilityOf,
  type WorkflowAddResult,
  type WorkflowCheckResult,
  type WorkflowListResult,
  type WorkflowNewResult,
  type WorkflowPatchResult,
} from "../../../runtime.js";

export class WorkflowsService {
  constructor(private readonly context: OperationContext) {}

  async create(input: { name: string; from?: string }): Promise<WorkflowNewResult> {
    const runtime = capabilityOf(this.context, "workflows", "workflows.new");
    return await runtime.create({ name: input.name, dir: input.from });
  }

  async add(input: { spec: string; into: string }): Promise<WorkflowAddResult> {
    const runtime = capabilityOf(this.context, "workflows", "workflows.add");
    return await runtime.add({ spec: input.spec, profile: input.into });
  }

  async check(input: { name: string; mode?: "walk" | "compose" }): Promise<WorkflowCheckResult> {
    const runtime = capabilityOf(this.context, "workflows", "workflows.check");
    const mode = input.mode ?? "walk";
    const result = await runtime.check({ name: input.name, mode });
    return {
      ...result,
      mode,
    };
  }

  async patch(input: { name: string; file: string; apply: boolean; revision?: string }): Promise<WorkflowPatchResult> {
    const runtime = capabilityOf(this.context, "workflows", "workflows.patch");
    return await runtime.patch({ name: input.name, file: input.file, apply: input.apply, revision: input.revision });
  }

  async list(): Promise<WorkflowListResult> {
    const runtime = capabilityOf(this.context, "workflows", "workflows.list");
    return await runtime.list();
  }
}
