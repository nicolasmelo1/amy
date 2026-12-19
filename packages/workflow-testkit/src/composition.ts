/**
 * The composition checks a workflow's own suite runs. They live in the core,
 * which is the one projection the command line, this kit and a later canvas
 * read, so a rule is written once and every surface agrees with it.
 */

export { compositionCheck } from "@amykit/core";
export type { CompositionCheck, CompositionDiagnostic, OperationFixtures } from "@amykit/core";
