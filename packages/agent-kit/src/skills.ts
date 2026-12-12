import type { Registry } from "@amykit/core";

/**
 * Where a harness looks for installed skills on the host machine.
 *
 * Harness plugins contribute their own target so `amy skills` discovers
 * where to install skills from the mounted plugins rather than maintaining
 * a hardcoded list in the CLI.
 */
export interface SkillTarget {
  readonly name: string;
  readonly marker: (home: string) => string;
  readonly skills: (home: string) => string;
}

export const SKILL_TARGET_COLLECTION = "agent.skillTargets";

export function contributeSkillTarget(registry: Registry, target: SkillTarget): void {
  registry.contribute(SKILL_TARGET_COLLECTION, target.name, target);
}
