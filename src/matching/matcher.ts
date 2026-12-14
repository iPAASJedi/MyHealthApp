import type { Patient } from "../domain/patient.js";

export type MatchCandidate = Pick<Patient, "givenName" | "familyName" | "birthDate" | "postalCode"> & Partial<Pick<Patient, "sex" | "phone">>;

export interface MatchResult {
  patient: Patient;
  /** Which rule produced the match, for audit and for the HIM team. */
  rule: string;
}

/** Decides whether a registration is an existing patient. */
export interface Matcher {
  findMatch(candidate: MatchCandidate, patients: Patient[]): MatchResult | null;
}

/** Three-outcome decision: uncertain cases are returned for human review, never merged. */
export type MatchDecision =
  | { outcome: "matched"; rule: string; patient: Patient }
  | { outcome: "review"; rule: string; candidateIds: string[] }
  | { outcome: "no_match"; rule: string };

export interface DecisionMatcher {
  decide(candidate: MatchCandidate, patients: Patient[]): MatchDecision;
}

/** Use `decide` when present; otherwise wrap `findMatch` (hit becomes matched, miss becomes no_match). */
export function toDecisionMatcher(m: Matcher | DecisionMatcher): DecisionMatcher {
  if ("decide" in m && typeof m.decide === "function") return m;
  const legacy = m as Matcher;
  return {
    decide(candidate, patients) {
      const r = legacy.findMatch(candidate, patients);
      return r ? { outcome: "matched", rule: r.rule, patient: r.patient } : { outcome: "no_match", rule: "LEGACY_NO_MATCH" };
    },
  };
}
