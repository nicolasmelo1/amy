// A version bump rewrites every package.json, and the digests that pin proofs
// to a tree cover those manifests: gates whose activation names one and
// delivered plans whose proof evidence digests one. The bump changed no
// behaviour, yet the digest cannot tell — so the version pull request could
// never pass its own gate. This re-runs the proofs the bump invalidated, each
// stale gate's scenario through `sf seal` and each stale plan's proof gate.
//
// Run by `npm run release:version`, after the bump and the regeneration it
// does. Needs `npm run build` first, like the generators beside it.
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const repo = process.cwd();

function run(command: string, args: readonly string[]): void {
  const result = spawnSync(command, [...args], { cwd: repo, stdio: "inherit" });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    console.error(`release evidence: \`${[command, ...args].join(" ")}\` exited ${result.status}`);
    process.exit(1);
  }
}

interface StaleGateFinding {
  readonly key?: string;
}

/** The gates whose manifest digest no longer matches the tree, asked of the rule that owns that question. */
function staleGates(): string[] {
  const result = spawnSync("sf", ["check", "--rule", "L3.GATE_HAS_FRESH_EVIDENCE", "--format", "json"], {
    cwd: repo,
    encoding: "utf8",
  });
  if (result.error) throw result.error;
  if (!result.stdout?.trim()) {
    console.error(`release evidence: sf check reported nothing (status ${result.status}): ${result.stderr}`);
    process.exit(1);
  }
  const report = JSON.parse(result.stdout) as { findings?: readonly StaleGateFinding[] };
  return (report.findings ?? []).flatMap((finding) => {
    const match = /^(.+):stale$/.exec(finding.key ?? "");
    return match === null ? [] : [match[1]!];
  });
}

function sha256(file: string): string {
  return `sha256:${crypto.createHash("sha256").update(fs.readFileSync(path.join(repo, file), "utf8")).digest("hex")}`;
}

interface ProofEvidence {
  readonly plan?: string;
  readonly evidenceDigests?: Readonly<Record<string, string>>;
}

/** The delivered notes whose proof evidence names a file whose content moved. */
function staleProofNotes(): string[] {
  const dir = path.join(repo, ".software-factory/proof-evidence");
  if (!fs.existsSync(dir)) return [];
  const notes: string[] = [];
  for (const name of fs.readdirSync(dir).filter((one) => one.endsWith(".json")).sort()) {
    const evidence = JSON.parse(fs.readFileSync(path.join(dir, name), "utf8")) as ProofEvidence;
    const stale = Object.entries(evidence.evidenceDigests ?? {}).some(
      ([file, recorded]) => fs.existsSync(path.join(repo, file)) && sha256(file) !== recorded,
    );
    if (!stale) continue;
    if (typeof evidence.plan !== "string") {
      console.error(`release evidence: .software-factory/proof-evidence/${name} is stale and names no plan`);
      process.exit(1);
    }
    notes.push(evidence.plan);
  }
  return notes;
}

const gates = staleGates();
for (const gate of gates) {
  const scenario = path.join(repo, ".software-factory/evidence", `${gate}-scenario.sh`);
  if (!fs.existsSync(scenario)) {
    console.error(`release evidence: gate \`${gate}\` is stale and has no scenario at ${path.relative(repo, scenario)}`);
    process.exit(1);
  }
  run(scenario, []);
  run("sf", ["seal", gate]);
}

const tsx = path.join(repo, "node_modules", ".bin", "tsx");
const notes = staleProofNotes();
for (const note of notes) run(tsx, ["scripts/run-proof-gate.ts", note]);

console.log(
  gates.length + notes.length === 0
    ? "release evidence: nothing was staled by the bump"
    : `release evidence: re-proven and sealed ${gates.length} gate(s) [${gates.join(", ")}] and ${notes.length} delivered plan(s) [${notes.join(", ")}]`,
);
