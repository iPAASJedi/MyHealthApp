import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import type { Patient } from "../src/domain/patient.js";
import type { MatchCandidate, MatchDecision } from "../src/matching/matcher.js";

/** A fresh copy of the 12 synthetic seed patients (SYN-000001 .. SYN-000012). */
export function seedPatients(): Patient[] {
  const file = fileURLToPath(new URL("../data/synthetic-patients.json", import.meta.url));
  return (JSON.parse(readFileSync(file, "utf8")) as { patients: Patient[] }).patients;
}

export function seedById(id: string): Patient {
  const p = seedPatients().find((x) => x.id === id);
  if (!p) throw new Error(`no seed patient ${id}`);
  return p;
}

/** Build a registration candidate. Postal code defaults to a value no seed patient uses. */
export function reg(c: Partial<MatchCandidate> & Pick<MatchCandidate, "givenName" | "familyName" | "birthDate">): MatchCandidate {
  return { postalCode: "60000", ...c };
}

/** Build a synthetic patient (TEST- ids). */
export function patient(p: Partial<Patient> & Pick<Patient, "id" | "givenName" | "familyName" | "birthDate">): Patient {
  return { sex: "unknown", postalCode: "60000", formerFamilyNames: [], ...p };
}

/** Order-independent summary of a decision: outcome, rule and sorted ids. */
export function summarise(d: MatchDecision) {
  if (d.outcome === "matched") return { outcome: d.outcome, rule: d.rule, ids: [d.patient.id] };
  if (d.outcome === "review") return { outcome: d.outcome, rule: d.rule, ids: [...d.candidateIds] };
  return { outcome: d.outcome, rule: d.rule, ids: [] as string[] };
}

/** Deterministic orderings of a list: as given, reversed, and a few seeded shuffles. */
export function orderings<T>(items: T[]): T[][] {
  const out: T[][] = [items.slice(), items.slice().reverse()];
  let state = 12345;
  const rnd = () => (state = (state * 1103515245 + 12345) % 2147483648) / 2147483648;
  for (let k = 0; k < 5; k++) {
    const a = items.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(rnd() * (i + 1));
      [a[i], a[j]] = [a[j]!, a[i]!];
    }
    out.push(a);
  }
  return out;
}
