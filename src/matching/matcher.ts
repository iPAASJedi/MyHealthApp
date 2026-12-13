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
