import { test } from "node:test";
import assert from "node:assert/strict";
import { LegacyMatcher } from "../src/matching/legacyMatcher.js";
import { InMemoryPatientRepository } from "../src/patients/repository.js";
import { DATA_FILE } from "./helpers.js";

const patients = InMemoryPatientRepository.fromFile(DATA_FILE).all();
const m = new LegacyMatcher();

test("R1 matches family name, birth date and given-name initial, ignoring case and spaces", () => {
  const r = m.findMatch({ givenName: "jon", familyName: " WHITFIELD", birthDate: "1957-01-22", postalCode: "00000" }, patients);
  assert.equal(r?.patient.id, "SYN-000004");
  assert.equal(r?.rule, "R1_NAME_DOB_INITIAL");
});

test("R2 matches birth date, postal code and given name when the family name differs", () => {
  const r = m.findMatch({ givenName: "Priya", familyName: "Raman-Iyer", birthDate: "1991-11-30", postalCode: "60137" }, patients);
  assert.equal(r?.patient.id, "SYN-000005");
  assert.equal(r?.rule, "R2_DOB_POSTAL_GIVEN");
});

test("no match when nothing lines up", () => {
  assert.equal(m.findMatch({ givenName: "Zed", familyName: "Nobody", birthDate: "2000-01-01", postalCode: "99999" }, patients), null);
});

// Characterisation of current behaviour (see legacy/registration_match.sql). These document the
// legacy rules as they are; a spec that changes matching must change these tests on purpose.
test("legacy: a former family name is not recognised", () => {
  assert.equal(m.findMatch({ givenName: "Maria", familyName: "Lopez", birthDate: "1984-09-03", postalCode: "60699" }, patients), null);
});

test("legacy: same-initial twins born the same day resolve to the first record", () => {
  const r = m.findMatch({ givenName: "Daniela", familyName: "Kowalski", birthDate: "2001-08-08", postalCode: "60616" }, patients);
  assert.equal(r?.patient.id, "SYN-000008");
});
