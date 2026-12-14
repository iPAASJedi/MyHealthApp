import type { Patient } from "../domain/patient.js";
import type { DecisionMatcher, MatchCandidate, MatchDecision } from "./matcher.js";
import { editDistance, normalizeName, normalizePhone } from "./similarity.js";

export const RULE_IDS = [
  "N0_NO_CANDIDATE",
  "N1_EXACT_NAME_DOB_SEX",
  "N2_FORMER_NAME_DOB_SEX",
  "N4_PHONE_CONFLICT",
  "N5_TIE",
  "N6_SEX_UNRESOLVED",
  "N7_FAMILY_NAME_TYPO",
] as const;
export type RuleId = (typeof RULE_IDS)[number];

type FamilyMatch = "current" | "former" | "typo";
type SexMatch = "equal" | "differ" | "unknown";

interface Survivor {
  patient: Patient;
  family: FamilyMatch;
  strong: boolean;
  sex: SexMatch;
}

const noMatch = (): MatchDecision => ({ outcome: "no_match", rule: "N0_NO_CANDIDATE" });

function sexMatch(a: string, b: string): SexMatch {
  if (a === "unknown" || b === "unknown") return "unknown";
  return a === b ? "equal" : "differ";
}

/**
 * Matches only on unambiguous evidence. A registration is merged automatically only when exactly one patient
 * with the same birth date is plausible and that patient is a strong match; everything else goes to review.
 * Pure: no I/O, no mutation, independent of patient order.
 */
export class EnhancedMatcher implements DecisionMatcher {
  decide(c: MatchCandidate, patients: Patient[]): MatchDecision {
    const family = normalizeName(c.familyName);
    const given = normalizeName(c.givenName);
    const sex = c.sex ?? "unknown";

    const survivors: Survivor[] = [];
    for (const p of patients) {
      if (p.birthDate !== c.birthDate) continue;

      const current = normalizeName(p.familyName);
      let fam: FamilyMatch | null = null;
      if (current === family) fam = "current";
      else if (p.formerFamilyNames.some((f) => normalizeName(f) === family)) fam = "former";
      else if (editDistance(current, family) === 1) fam = "typo";
      if (!fam) continue;

      const pg = normalizeName(p.givenName);
      const givenExact = pg === given;
      if (!givenExact && editDistance(pg, given) !== 1) continue;

      const s = sexMatch(sex, p.sex);
      if (s === "differ") continue;
      if (!givenExact && s === "equal") continue;
      if (fam === "typo" && !givenExact) continue;

      survivors.push({ patient: p, family: fam, strong: fam !== "typo" && givenExact && s === "equal", sex: s });
    }

    if (survivors.length === 0) return noMatch();
    const ids = survivors.map((s) => s.patient.id).sort();

    if (survivors.length === 1) {
      const only = survivors[0]!;
      if (only.strong) {
        const a = normalizePhone(c.phone);
        const b = normalizePhone(only.patient.phone);
        if (a !== null && b !== null && a !== b) return { outcome: "review", rule: "N4_PHONE_CONFLICT", candidateIds: ids };
        return {
          outcome: "matched",
          rule: only.family === "current" ? "N1_EXACT_NAME_DOB_SEX" : "N2_FORMER_NAME_DOB_SEX",
          patient: only.patient,
        };
      }
      return { outcome: "review", rule: only.family === "typo" ? "N7_FAMILY_NAME_TYPO" : "N6_SEX_UNRESOLVED", candidateIds: ids };
    }

    const sexUnresolved = survivors.every((s) => !s.strong && s.sex === "unknown");
    return { outcome: "review", rule: sexUnresolved ? "N6_SEX_UNRESOLVED" : "N5_TIE", candidateIds: ids };
  }
}
