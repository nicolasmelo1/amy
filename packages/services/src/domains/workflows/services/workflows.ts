import type { OperationContext } from "@amykit/core";
import { hostOf } from "../../../host.js";

/** The host's capabilities for the workflows domain, read through the one door core hands every operation. */
export class WorkflowsService {
  constructor(private readonly context: OperationContext) {}

  async run<O>(id: string, input: Record<string, unknown>): Promise<O> {
    return await hostOf(this.context, id).call<O>(id, input);
  }
}
