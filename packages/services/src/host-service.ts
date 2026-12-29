import type { OperationContext } from "@amykit/core";
import { hostOf } from "./host.js";

/** A domain's door to the host: the operation's id and its input, nothing else. */
export class HostService {
  constructor(private readonly context: OperationContext) {}

  async run<O>(id: string, input: Record<string, unknown>): Promise<O> {
    return await hostOf(this.context, id).call<O>(id, input);
  }
}
