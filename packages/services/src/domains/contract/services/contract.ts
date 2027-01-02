import { DeclaredFailure, fail, type Failure, type OperationContext } from "@amykit/core";
import type { ServicesRuntime } from "../../../runtime.js";
import { installContract } from "../model.js";

export interface ContractReadResult {
  readonly valid: boolean;
  readonly operationCount: number;
  readonly documentJson?: string;
}

export class ContractService {
  constructor(private readonly context: OperationContext) {}

  async read(input: { check: boolean }): Promise<ContractReadResult | Failure> {
    const runtime = (this.context.host as ServicesRuntime | undefined)?.contract;
    let document: Record<string, unknown>;
    try {
      const installed = runtime === undefined ? { contributions: [] } : await runtime.install();
      document = installContract(
        installed.contributions,
        installed.profile === undefined ? {} : { profile: installed.profile },
      );
    } catch (error) {
      if (error instanceof DeclaredFailure) return fail(error.code, error.message, error.details);
      const message = error instanceof Error ? error.message : String(error);
      return fail("contract.unbuildable", message.startsWith("the contract does not build") ? message : `the contract does not build: ${message}`);
    }
    const paths = Object.values((document.paths ?? {}) as Record<string, Record<string, unknown>>);
    const operationCount = paths.reduce((count, methods) => count + Object.keys(methods).length, 0);
    return input.check ? { valid: true, operationCount } : { valid: true, operationCount, documentJson: JSON.stringify(document, null, 2) };
  }
}
