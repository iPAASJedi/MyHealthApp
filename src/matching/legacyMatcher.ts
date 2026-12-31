import type { Patient } from "../domain/patient.js";
import type { MatchCandidate, MatchResult, Matcher } from "./matcher.js";

const norm = (s: string) => s.trim().toUpperCase();

/**
 * Port of legacy/registration_match.sql (sp_find_patient_match), behaviour unchanged:
 *   R1: same family name + same birth date + same first letter of given name
 *   R2: same birth date + same postal code + same given name
 *   R3: (MYHLTH-6, ADR 0004; deliberate divergence from the SQL) a former family name of exactly one
 *       patient equals the request's family name + same birth date + same whole given name
 * Other known weaknesses are documented in the SQL file and kept on purpose until a spec changes them.
 */
export class LegacyMatcher implements Matcher {
  findMatch(c: MatchCandidate, patients: Patient[]): MatchResult | null {
    const r1 = patients.find(
      (p) => norm(p.familyName) === norm(c.familyName) && p.birthDate === c.birthDate && norm(p.givenName)[0] === norm(c.givenName)[0],
    );
    if (r1) return { patient: r1, rule: "R1_NAME_DOB_INITIAL" };
    const r2 = patients.find(
      (p) => p.birthDate === c.birthDate && p.postalCode === c.postalCode && norm(p.givenName) === norm(c.givenName),
    );
    if (r2) return { patient: r2, rule: "R2_DOB_POSTAL_GIVEN" };
    // R3 only merges when exactly one patient qualifies; ambiguity falls through (duplicate, not a wrong merge).
    const r3 = patients.filter(
      (p) =>
        p.birthDate === c.birthDate &&
        norm(p.givenName) === norm(c.givenName) &&
        p.formerFamilyNames.some((f) => norm(f) === norm(c.familyName)),
    );
    if (r3.length === 1) return { patient: r3[0]!, rule: "R3_FORMER_NAME_DOB_GIVEN" };
    return null;
  }
}
