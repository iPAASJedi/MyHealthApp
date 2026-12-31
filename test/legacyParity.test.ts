import { test } from "node:test";
import assert from "node:assert/strict";
import { LegacyMatcher } from "../src/matching/legacyMatcher.js";
import { reg, seedPatients } from "./matchHelpers.js";

// Parity tests for the discovery golden cases (docs/agenticrig/MYHLTH-5/discovery.md section 3).
// They describe LegacyMatcher as it is today, weaknesses included. They pass now and must keep
// passing (AC17): LegacyMatcher stays unchanged for comparison.
const m = new LegacyMatcher();
const patients = seedPatients();
const find = (c: Parameters<typeof reg>[0]) => m.findMatch(reg(c), patients);

test("parity: G1 initial 'jon' with padded family name matches SYN-000004 by R1", () => {
  const r = find({ givenName: "jon", familyName: " WHITFIELD", birthDate: "1957-01-22", postalCode: "00000" });
  assert.equal(r?.patient.id, "SYN-000004");
  assert.equal(r?.rule, "R1_NAME_DOB_INITIAL");
});

test("parity: G2 Priya Raman-Iyer matches SYN-000005 by R2 (postal code)", () => {
  const r = find({ givenName: "Priya", familyName: "Raman-Iyer", birthDate: "1991-11-30", postalCode: "60137" });
  assert.equal(r?.patient.id, "SYN-000005");
  assert.equal(r?.rule, "R2_DOB_POSTAL_GIVEN");
});

test("parity: G3 unknown person is null", () => {
  assert.equal(find({ givenName: "Zed", familyName: "Nobody", birthDate: "2000-01-01", postalCode: "99999" }), null);
});

// MYHLTH-6 AC5: changed on purpose. G4 used to assert null (a former family name was not recognised).
test("AC5: parity: G4 former family name Lopez is now recognised: SYN-000003 by R3", () => {
  const r = find({ givenName: "Maria", familyName: "Lopez", birthDate: "1984-09-03", postalCode: "60699" });
  assert.equal(r?.patient.id, "SYN-000003");
  assert.equal(r?.rule, "R3_FORMER_NAME_DOB_GIVEN");
});

test("parity: G5 Daniela Kowalski resolves to Daniel (SYN-000008)", () => {
  assert.equal(find({ givenName: "Daniela", familyName: "Kowalski", birthDate: "2001-08-08", postalCode: "60616" })?.patient.id, "SYN-000008");
});

test("parity: G6 Aiden Okafor resolves to Ava (SYN-000001), the first record", () => {
  const r = find({ givenName: "Aiden", familyName: "Okafor", birthDate: "2019-04-12", sex: "male", postalCode: "60601", phone: "555-0101" });
  assert.equal(r?.patient.id, "SYN-000001");
  assert.equal(r?.rule, "R1_NAME_DOB_INITIAL");
});

test("parity: G7 Daniel Kowalski resolves to SYN-000008 by R1", () => {
  const r = find({ givenName: "Daniel", familyName: "Kowalski", birthDate: "2001-08-08", sex: "male", postalCode: "60616", phone: "555-0108" });
  assert.equal(r?.patient.id, "SYN-000008");
  assert.equal(r?.rule, "R1_NAME_DOB_INITIAL");
});

test("parity: G8 Daniela (female, same phone) still resolves to Daniel: sex and phone are ignored", () => {
  assert.equal(find({ givenName: "Daniela", familyName: "Kowalski", birthDate: "2001-08-08", sex: "female", postalCode: "60616", phone: "555-0108" })?.patient.id, "SYN-000008");
});

test("parity: G9 Samuel Nguyn is caught only through R2 when the postal code agrees", () => {
  const r = find({ givenName: "Samuel", familyName: "Nguyn", birthDate: "1972-06-15", sex: "male", postalCode: "60201" });
  assert.equal(r?.patient.id, "SYN-000006");
  assert.equal(r?.rule, "R2_DOB_POSTAL_GIVEN");
});

test("parity: G10 Samuel Nguyn with another postal code is null (a duplicate would be created)", () => {
  assert.equal(find({ givenName: "Samuel", familyName: "Nguyn", birthDate: "1972-06-15", sex: "male", postalCode: "99999" }), null);
});

test("parity: G11 Robert Chen with a conflicting phone still matches SYN-000010", () => {
  assert.equal(find({ givenName: "Robert", familyName: "Chen", birthDate: "1965-12-01", sex: "male", postalCode: "60657", phone: "555-0199" })?.patient.id, "SYN-000010");
});

test("parity: G12 Priya Raman with a different birth date is null", () => {
  assert.equal(find({ givenName: "Priya", familyName: "Raman", birthDate: "1991-03-11", sex: "female", postalCode: "60137", phone: "555-0105" }), null);
});

test("parity: G13 padded, mixed-case Grace O'Brien matches SYN-000007", () => {
  assert.equal(find({ givenName: "  grace ", familyName: "O'BRIEN ", birthDate: "1948-02-29", sex: "female" })?.patient.id, "SYN-000007");
});

test("parity: G14 Jonathan Whitfeld matches SYN-000004 only through R2", () => {
  const r = find({ givenName: "Jonathan", familyName: "Whitfeld", birthDate: "1957-01-22", sex: "male", postalCode: "60540" });
  assert.equal(r?.patient.id, "SYN-000004");
  assert.equal(r?.rule, "R2_DOB_POSTAL_GIVEN");
});
