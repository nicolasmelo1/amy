import path from "node:path";

export interface MechanismCatalogEntry {
  readonly id: string;
  readonly paths: readonly string[];
  readonly obligations?: readonly string[];
}

export interface CrossingDeclaration {
  readonly mechanism: string;
  readonly answer: string;
  readonly proof?: string;
  readonly why?: string;
  readonly obligations?: Readonly<Record<string, string>>;
}

export interface FailureDeclaration {
  readonly step: string;
  readonly when: string;
  readonly goes_to: string;
  readonly criteria?: readonly string[];
}

export interface ObligationInput {
  readonly planFile: string;
  readonly touches: readonly string[];
  readonly criteria: readonly { readonly id: string; readonly proof?: string }[];
  readonly crosses: readonly CrossingDeclaration[];
  readonly failures: readonly FailureDeclaration[];
  readonly catalog: readonly MechanismCatalogEntry[];
}

const GENERIC_NA = /^(?:n\/a|none|na|not applicable|-|\.+)$/i;

function isValidJustification(text: string | undefined): boolean {
  if (!text) return false;
  const trimmed = text.trim();
  return trimmed.length >= 8 && !GENERIC_NA.test(trimmed);
}

function checkSingleObligation(
  planFile: string,
  mechanism: string,
  obligation: string,
  mapping: string | undefined,
  criterionProofs: ReadonlyMap<string, string>,
): string[] {
  if (!mapping || mapping.trim() === "") {
    return [`${planFile}: mechanism ${mechanism} requires obligation "${obligation}" to map to a criterion or justified n/a`];
  }
  if (mapping.startsWith("n/a:")) {
    return isValidJustification(mapping.slice(4))
      ? []
      : [`${planFile}: obligation "${obligation}" on ${mechanism} has an unexplained n/a justification`];
  }
  const problems: string[] = [];
  for (const ref of mapping.split(/[\s,]+/).filter(Boolean)) {
    if (!criterionProofs.has(ref)) {
      problems.push(`${planFile}: obligation "${obligation}" on ${mechanism} references unknown criterion ${ref}`);
    } else if (criterionProofs.get(ref) === "") {
      problems.push(`${planFile}: obligation "${obligation}" on ${mechanism} maps to criterion ${ref} which has no valid proof`);
    }
  }
  return problems;
}

function checkCrossingObligations(
  planFile: string,
  crossing: CrossingDeclaration,
  entry: MechanismCatalogEntry,
  criterionProofs: ReadonlyMap<string, string>,
): string[] {
  if (crossing.answer === "n/a") {
    return isValidJustification(crossing.why)
      ? []
      : [`${planFile}: n/a crossing for ${crossing.mechanism} requires a concrete justification in why`];
  }
  if (!entry.obligations || entry.obligations.length === 0) return [];
  const declared = crossing.obligations ?? {};
  return entry.obligations.flatMap((obligation) =>
    checkSingleObligation(planFile, crossing.mechanism, obligation, declared[obligation], criterionProofs),
  );
}

/** Validates mechanism crossings, applicable obligations, n/a justifications, and failure-to-criterion links. */
export function obligationProblems(input: ObligationInput): string[] {
  const problems: string[] = [];
  const criterionProofs = new Map(input.criteria.map((c) => [c.id, (c.proof ?? "").trim()]));
  const catalogById = new Map(input.catalog.map((m) => [m.id, m]));

  for (const failure of input.failures) {
    if (!failure.criteria || failure.criteria.length === 0) {
      problems.push(`${input.planFile}: failure "${failure.step}" must declare criteria linking it to executable acceptance criteria`);
      continue;
    }
    for (const id of failure.criteria) {
      if (!criterionProofs.has(id)) {
        problems.push(`${input.planFile}: failure "${failure.step}" references nonexistent criterion ${id}`);
      }
    }
  }

  for (const crossing of input.crosses) {
    const entry = catalogById.get(crossing.mechanism);
    if (!entry) continue;
    const touched = input.touches.some((file) => entry.paths.some((pattern) => path.posix.matchesGlob(file, pattern)));
    if (touched || crossing.answer === "n/a") {
      problems.push(...checkCrossingObligations(input.planFile, crossing, entry, criterionProofs));
    }
  }

  return problems;
}
