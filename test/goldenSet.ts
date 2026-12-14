import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { Patient } from "../src/domain/patient.js";
import type { MatchCandidate } from "../src/matching/matcher.js";

export interface GoldenPair {
  name: string;
  label: "same" | "different";
  tags: string[];
  mustMatch: boolean;
  existing: Patient[];
  targetId?: string;
  registration: MatchCandidate;
}

/** Load test/fixtures/golden-pairs.json, resolving each pair's existing ids to full patients. */
export function loadGolden(): { pairs: GoldenPair[] } {
  const file = fileURLToPath(new URL("./fixtures/golden-pairs.json", import.meta.url));
  const raw = JSON.parse(readFileSync(file, "utf8")) as {
    patients: Patient[];
    pairs: { name: string; label: "same" | "different"; tags?: string[]; mustMatch?: boolean; existing: string[]; targetId?: string; registration: MatchCandidate }[];
  };
  const byId = new Map(raw.patients.map((p) => [p.id, p]));
  return {
    pairs: raw.pairs.map((p) => ({
      name: p.name,
      label: p.label,
      tags: p.tags ?? [],
      mustMatch: p.mustMatch ?? false,
      targetId: p.targetId,
      registration: p.registration,
      existing: p.existing.map((id) => {
        const found = byId.get(id);
        if (!found) throw new Error(`golden pair "${p.name}" references unknown patient ${id}`);
        return structuredClone(found);
      }),
    })),
  };
}
