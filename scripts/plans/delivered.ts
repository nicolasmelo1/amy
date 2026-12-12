import yaml from "yaml";

/**
 * What a delivered plan still promises.
 *
 * A plan is delivered when it leaves `plans/` for `docs/design/`, and from
 * then on nothing asks whether it is done. So the move itself has to be
 * honest: every criterion ticked, and every tick backed by a proof that
 * exists. A criterion that cannot be proven yet belongs to a plan in
 * `plans/`, where the board keeps asking about it.
 */

export interface DeliveredInput {
  /** Each delivered note's text, keyed by its repository-relative path. */
  readonly notes: Readonly<Record<string, string>>;
  /** Every assertion some gate in the policy requires. */
  readonly requiredAssertions: ReadonlySet<string>;
  /** Whether a repository-relative path exists. */
  readonly exists: (path: string) => boolean;
}

/** One acceptance criterion: a checkbox, and every proof it cites. */
interface Criterion {
  readonly line: number;
  readonly ticked: boolean;
  readonly proofs: readonly string[];
}

const BOX = /^- \[( |x)\] /;
const PROOF_MARKER = /\(proof: ([^)]*)\)/g;
const PROOF = /\b(assertion|test|property|command|deferred|unspecified):(\S+)/g;
/** The same marker, unanchored and without `g`, for a yes-or-no test. */
const IS_PROOF = /\b(assertion|test|property|command|deferred|unspecified):\S+/;

export function deliveredPromises(input: DeliveredInput): string[] {
  const problems: string[] = [];

  for (const [note, text] of Object.entries(input.notes)) {
    const unreadable = unreadableDeclaration(text);
    if (unreadable) {
      problems.push(`${note}:1 has a declaration that does not parse (${unreadable}), so none of its promises can be checked — fix the YAML`);
      continue;
    }
    for (const criterion of criteriaIn(text)) {
      const at = `${note}:${criterion.line}`;
      if (!criterion.ticked) {
        problems.push(`${at} is delivered with a criterion still open — prove it and tick it, or move it to a plan in plans/`);
      }
      if (criterion.proofs.length === 0) {
        problems.push(`${at} names no proof, so nothing says it holds — cite the check that proves it`);
      }
      for (const proof of criterion.proofs) problems.push(...unprovenIn(at, proof, input));
    }
  }

  return problems;
}

/** What one proof marker cites that does not hold: a debt, an assertion nobody runs, a missing test. */
function unprovenIn(at: string, proof: string, input: DeliveredInput): string[] {
  const problems: string[] = [];
  for (const [, kind, target] of proof.matchAll(PROOF)) {
    const cited = target!.replace(/[,.;]+$/, "");
    if (kind === "deferred" || kind === "unspecified") {
      problems.push(`${at} cites a ${kind} proof, so it was delivered without one — build it, or move the criterion to a plan in plans/`);
    } else if (kind === "assertion" && !input.requiredAssertions.has(cited)) {
      problems.push(`${at} cites the assertion ${cited}, and no gate requires it, so nothing proves it`);
    } else if (kind === "test") {
      const hash = cited.lastIndexOf("#");
      const filePath = hash < 0 ? cited : cited.slice(0, hash);
      if (!input.exists(filePath)) {
        problems.push(`${at} cites ${filePath}, which does not exist`);
      }
    } else if (kind === "property") {
      problems.push(...unprovenProperty(at, cited, input));
    }
  }
  return problems;
}

/**
 * A `property:PATH#FALSIFIER` proof: the file has to exist here, and naming
 * the mutation it rejects is what makes it a property rather than a renamed
 * test. That the mutation actually fails it is
 * `L5.EVERY_PROPERTY_HAS_A_FALSIFIER`'s, which runs it.
 */
function unprovenProperty(at: string, cited: string, input: DeliveredInput): string[] {
  const hash = cited.lastIndexOf("#");
  const path = hash < 0 ? cited : cited.slice(0, hash);
  if (hash < 0 || hash === cited.length - 1) {
    return [`${at} cites the property ${path} with no falsifier, so nothing shows it can fail — name the mutation it rejects after #`];
  }
  return input.exists(path) ? [] : [`${at} cites ${path}, which does not exist`];
}

/**
 * Every criterion a plan carries: those its declaration lists, then each
 * checkbox and the indented lines under it, read as one block, so a
 * criterion with no proof never borrows the next one's.
 */
function criteriaIn(text: string): Criterion[] {
  const lines = text.split(/\r?\n/);
  const criteria: Criterion[] = declaredIn(lines);
  for (let index = 0; index < lines.length; index += 1) {
    const box = BOX.exec(lines[index]!);
    if (!box) continue;
    let end = index + 1;
    while (end < lines.length && /^\s+\S/.test(lines[end]!)) end += 1;
    const block = lines.slice(index, end).join(" ").replace(/\s+/g, " ");
    criteria.push({
      line: index + 1,
      ticked: box[1] === "x",
      proofs: [...block.matchAll(PROOF_MARKER)].map((match) => match[1]!),
    });
    index = end - 1;
  }
  return criteria;
}

/** The YAML between a plan's opening `---` and its closing one, if it opens with one. */
function declarationOf(lines: readonly string[]): { yaml: string; close: number } | undefined {
  if (lines[0]?.trim() !== "---") return undefined;
  const close = lines.findIndex((line, index) => index > 0 && line.trim() === "---");
  return close < 0 ? undefined : { yaml: lines.slice(1, close).join("\n"), close };
}

/** Why a plan's declaration does not parse, when it does not. */
function unreadableDeclaration(text: string): string | undefined {
  const declaration = declarationOf(text.split(/\r?\n/));
  if (!declaration) return undefined;
  try {
    yaml.parse(declaration.yaml);
    return undefined;
  } catch (error) {
    return error instanceof Error ? error.message.split("\n")[0] : String(error);
  }
}

/**
 * A declared criterion: `done: true` is a ticked box, and `proof:` counts only
 * when it carries a recognised marker — an empty or free-text proof proves
 * nothing, and must read as no proof rather than as one with nothing to check.
 */
function declaredIn(lines: readonly string[]): Criterion[] {
  const declaration = declarationOf(lines);
  if (!declaration) return [];
  const { close } = declaration;
  const parsed: unknown = yaml.parse(declaration.yaml);
  const items = (parsed as { criteria?: unknown } | null)?.criteria;
  if (!Array.isArray(items)) return [];
  return items.map((item: { id?: unknown; done?: unknown; proof?: unknown }) => {
    const id = String(item?.id ?? "");
    const at = lines.findIndex((line, index) => index < close && declaresId(line, id));
    return {
      line: (at < 0 ? 1 : at) + 1,
      ticked: item?.done === true,
      proofs: typeof item?.proof === "string" && IS_PROOF.test(item.proof) ? [item.proof] : [],
    };
  });
}

/** Whether a declaration line is the one an entry's `id` sits on. */
function declaresId(line: string, id: string): boolean {
  const at = line.indexOf("id:");
  if (at < 0 || id === "") return false;
  const value = line.slice(at + 3).trim().split(/[,}\s]/)[0]!.replace(/^["']|["']$/g, "");
  return value === id;
}
