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
// MYHLTH-6 AC4/AC5: changed on purpose. This test used to assert null ("a former family name is not recognised").
test("AC5: legacy: a former family name is now recognised (R3) and returns SYN-000003", () => {
  const r = m.findMatch({ givenName: "Maria", familyName: "Lopez", birthDate: "1984-09-03", postalCode: "60699" }, patients);
  assert.equal(r?.patient.id, "SYN-000003");
  assert.equal(r?.rule, "R3_FORMER_NAME_DOB_GIVEN");
});

test("AC4: R3 ignores case and padding on given and former family name", () => {
  const r = m.findMatch({ givenName: "  maria ", familyName: " LOPEZ ", birthDate: "1984-09-03", postalCode: "60699" }, patients);
  assert.equal(r?.patient.id, "SYN-000003");
  assert.equal(r?.rule, "R3_FORMER_NAME_DOB_GIVEN");
});

test("AC4: R3 needs the same birth date (one day either side is null)", () => {
  for (const birthDate of ["1984-09-02", "1984-09-04"]) {
    assert.equal(m.findMatch({ givenName: "Maria", familyName: "Lopez", birthDate, postalCode: "60699" }, patients), null, birthDate);
  }
});

test("AC4: R3 needs the whole given name, not the initial (Mario is null)", () => {
  assert.equal(m.findMatch({ givenName: "Mario", familyName: "Lopez", birthDate: "1984-09-03", postalCode: "60699" }, patients), null);
});

test("AC4: R3 needs a unique qualifier; two patients with the same former name, given name and birth date give null", () => {
  const twin = { ...patients.find((p) => p.id === "SYN-000003")!, id: "TEST-000401" };
  assert.equal(m.findMatch({ givenName: "Maria", familyName: "Lopez", birthDate: "1984-09-03", postalCode: "60699" }, [...patients, twin]), null);
  assert.equal(m.findMatch({ givenName: "Maria", familyName: "Lopez", birthDate: "1984-09-03", postalCode: "60699" }, [twin, ...patients]), null);
});

test("AC4: R1 and R2 still win over R3 (current name keeps rule R1)", () => {
  const r = m.findMatch({ givenName: "Maria", familyName: "Lopez-Reyes", birthDate: "1984-09-03", postalCode: "60699" }, patients);
  assert.equal(r?.patient.id, "SYN-000003");
  assert.equal(r?.rule, "R1_NAME_DOB_INITIAL");
});

test("AC4: a patient with no former names gets no R3 hit (Samuel Lopez is null)", () => {
  assert.equal(m.findMatch({ givenName: "Samuel", familyName: "Lopez", birthDate: "1972-06-15", postalCode: "99999" }, patients), null);
});

test("legacy: same-initial twins born the same day resolve to the first record", () => {
  const r = m.findMatch({ givenName: "Daniela", familyName: "Kowalski", birthDate: "2001-08-08", postalCode: "60616" }, patients);
  assert.equal(r?.patient.id, "SYN-000008");
});
