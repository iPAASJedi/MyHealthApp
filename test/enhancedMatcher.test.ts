import { test } from "node:test";
import assert from "node:assert/strict";
import { EnhancedMatcher, RULE_IDS } from "../src/matching/enhancedMatcher.js";
import { LegacyMatcher } from "../src/matching/legacyMatcher.js";
import { toDecisionMatcher, type MatchCandidate, type MatchDecision } from "../src/matching/matcher.js";
import type { Patient } from "../src/domain/patient.js";
import { orderings, patient, reg, seedPatients, summarise } from "./matchHelpers.js";

const m = new EnhancedMatcher();
const decide = (c: MatchCandidate, patients: Patient[] = seedPatients()): MatchDecision => m.decide(c, patients);

function expectMatched(d: MatchDecision, id: string, rule?: string) {
  assert.equal(d.outcome, "matched", `expected matched, got ${JSON.stringify(summarise(d))}`);
  if (d.outcome !== "matched") return;
  assert.equal(d.patient.id, id);
  if (rule) assert.equal(d.rule, rule);
}
function expectReview(d: MatchDecision, ids: string[], rule?: string) {
  assert.equal(d.outcome, "review", `expected review, got ${JSON.stringify(summarise(d))}`);
  if (d.outcome !== "review") return;
  assert.deepEqual(d.candidateIds, [...ids].sort());
  if (rule) assert.equal(d.rule, rule);
}
function expectNoMatch(d: MatchDecision) {
  assert.equal(d.outcome, "no_match", `expected no_match, got ${JSON.stringify(summarise(d))}`);
}

const daniel = { givenName: "Daniel", familyName: "Kowalski", birthDate: "2001-08-08", phone: "555-0108" } as const;
const daniela = { givenName: "Daniela", familyName: "Kowalski", birthDate: "2001-08-08", phone: "555-0108" } as const;

// ---- AC1, AC16 ----
test("AC1: exact name, birth date, sex and agreeing phone is an automatic match (rule N1)", () => {
  expectMatched(decide(reg({ ...daniel, sex: "male" })), "SYN-000008", "N1_EXACT_NAME_DOB_SEX");
});

test("AC1: a match against only one other person does not need a twin to be present", () => {
  expectMatched(decide(reg({ givenName: "Thomas", familyName: "Mbeki", birthDate: "1980-07-04", sex: "male", phone: "555-0112" })), "SYN-000012", "N1_EXACT_NAME_DOB_SEX");
});

test("AC1: equal sex 'other' on both sides counts as equal (design step 2)", () => {
  const pts = [patient({ id: "TEST-000001", givenName: "Sam", familyName: "Rivera", birthDate: "2000-10-10", sex: "other" })];
  expectMatched(decide(reg({ givenName: "Sam", familyName: "Rivera", birthDate: "2000-10-10", sex: "other" }), pts), "TEST-000001");
});

test("AC16: case and spacing variants of an exact match still match", () => {
  expectMatched(decide(reg({ givenName: "  grace ", familyName: "O'BRIEN ", birthDate: "1948-02-29", sex: "female", phone: "555-0107" })), "SYN-000007", "N1_EXACT_NAME_DOB_SEX");
});

test("AC16: inner whitespace runs are collapsed before comparing", () => {
  expectMatched(decide(reg({ givenName: "Grace", familyName: "O'Brien", birthDate: "1948-02-29", sex: "female" }), [patient({ id: "TEST-000002", givenName: "Grace", familyName: "O'Brien", birthDate: "1948-02-29", sex: "female" })]), "TEST-000002");
  expectMatched(decide(reg({ givenName: "Maria  Elena", familyName: "Lopez", birthDate: "1984-09-03", sex: "female" }), [patient({ id: "TEST-000003", givenName: "Maria Elena", familyName: "Lopez", birthDate: "1984-09-03", sex: "female" })]), "TEST-000003");
});

// ---- AC2, AC3: twins and siblings ----
test("AC2: Daniela is matched to Daniela only; sex separates the twins", () => {
  const d = decide(reg({ ...daniela, sex: "female" }));
  expectMatched(d, "SYN-000009", "N1_EXACT_NAME_DOB_SEX");
});

test("AC2: Daniel is matched to Daniel only, and Daniela is never listed", () => {
  const d = decide(reg({ ...daniel, sex: "male" }));
  expectMatched(d, "SYN-000008");
  assert.ok(!JSON.stringify(summarise(d)).includes("SYN-000009"));
});

test("AC2: a registration for Daniela with sex male does not match Daniela (sex differs)", () => {
  const d = decide(reg({ ...daniela, sex: "male" }));
  assert.notEqual(d.outcome, "matched");
  assert.ok(!(d.outcome === "matched" && d.patient.id === "SYN-000009"));
  if (d.outcome === "review") assert.ok(!d.candidateIds.includes("SYN-000009"));
});

test("AC2: Daniela against a repository holding only Daniel is not matched (legacy wrongly merges)", () => {
  const onlyDaniel = seedPatients().filter((p) => p.id === "SYN-000008");
  const d = decide(reg({ ...daniela, sex: "female" }), onlyDaniel);
  expectNoMatch(d);
});

test("AC3: Aiden Okafor is matched to Aiden only; Ava is never returned", () => {
  const d = decide(reg({ givenName: "Aiden", familyName: "Okafor", birthDate: "2019-04-12", sex: "male", phone: "555-0101", postalCode: "60601" }));
  expectMatched(d, "SYN-000002", "N1_EXACT_NAME_DOB_SEX");
});

test("AC3: Ava Okafor is matched to Ava only", () => {
  expectMatched(decide(reg({ givenName: "Ava", familyName: "Okafor", birthDate: "2019-04-12", sex: "female", phone: "555-0101", postalCode: "60601" })), "SYN-000001");
});

test("AC3: Aiden against a repository holding only Ava is not matched (legacy wrongly merges)", () => {
  const onlyAva = seedPatients().filter((p) => p.id === "SYN-000001");
  expectNoMatch(decide(reg({ givenName: "Aiden", familyName: "Okafor", birthDate: "2019-04-12", sex: "male", phone: "555-0101", postalCode: "60601" }), onlyAva));
});

test("AC3: equal sex with a different given name (Hannah, Hanna) is not a candidate (design step 3)", () => {
  const pts = [patient({ id: "TEST-000108", givenName: "Hanna", familyName: "Berg", birthDate: "1975-03-03", sex: "female" })];
  expectNoMatch(decide(reg({ givenName: "Hannah", familyName: "Berg", birthDate: "1975-03-03", sex: "female" }), pts));
});

// ---- AC4: sex unknown ----
test("AC4: twins with no sex supplied go to review listing both (rule N6)", () => {
  expectReview(decide(reg({ ...daniel })), ["SYN-000008", "SYN-000009"], "N6_SEX_UNRESOLVED");
});

test("AC4: sex 'unknown' given explicitly behaves the same as sex omitted", () => {
  expectReview(decide(reg({ ...daniel, sex: "unknown" })), ["SYN-000008", "SYN-000009"], "N6_SEX_UNRESOLVED");
});

test("AC4: a single candidate with sex unknown is review, not matched (A4, proposed)", () => {
  expectReview(decide(reg({ givenName: "Robert", familyName: "Chen", birthDate: "1965-12-01", phone: "555-0110" })), ["SYN-000010"], "N6_SEX_UNRESOLVED");
});

test("AC4: an existing record with sex unknown cannot support an automatic match", () => {
  const pts = [patient({ id: "TEST-000004", givenName: "Robin", familyName: "Hale", birthDate: "1990-01-01", sex: "unknown" })];
  expectReview(decide(reg({ givenName: "Robin", familyName: "Hale", birthDate: "1990-01-01", sex: "male" }), pts), ["TEST-000004"], "N6_SEX_UNRESOLVED");
});

// ---- AC5, AC6, AC21: typos ----
test("AC5: one-character family-name typo is review, never matched (rule N7)", () => {
  expectReview(decide(reg({ givenName: "Samuel", familyName: "Nguyn", birthDate: "1972-06-15", sex: "male", phone: "555-0106" })), ["SYN-000006"], "N7_FAMILY_NAME_TYPO");
});

test("AC5: a typo is review whatever the phone says (agreeing, missing, conflicting)", () => {
  for (const phone of ["555-0106", undefined, "555-0199"]) {
    const d = decide(reg({ givenName: "Samuel", familyName: "Nguyn", birthDate: "1972-06-15", sex: "male", phone }));
    assert.equal(d.outcome, "review", `phone ${phone}`);
  }
});

test("AC5: a typo with equal postal code is still review (postal code is not evidence)", () => {
  const d = decide(reg({ givenName: "Samuel", familyName: "Nguyn", birthDate: "1972-06-15", sex: "male", postalCode: "60201" }));
  assert.equal(d.outcome, "review");
});

test("AC6: family-name typo with a different birth date is no match, and not a candidate", () => {
  const d = decide(reg({ givenName: "Samuel", familyName: "Nguyn", birthDate: "1972-06-16", sex: "male", phone: "555-0106" }));
  expectNoMatch(d);
  assert.equal(d.rule, "N0_NO_CANDIDATE");
});

test("AC6: birth dates one day, one month and one year apart are all different (boundaries)", () => {
  for (const birthDate of ["1972-06-14", "1972-06-16", "1972-05-15", "1972-07-15", "1971-06-15", "1973-06-15"]) {
    expectNoMatch(decide(reg({ givenName: "Samuel", familyName: "Nguyen", birthDate, sex: "male", phone: "555-0106" })));
  }
});

// AC21 outline. Source of truth is the distance rule (limit 1). The spec row "Whitfeeld = no match" is
// arithmetically distance 1 (see design Q-D1); it is tested as review below and the true distance-2
// name "Whitfelt" stands in for the "no match" row. Awaiting the spec owner.
const whitfield = { givenName: "Jonathan", birthDate: "1957-01-22", sex: "male", phone: "555-0104" } as const;
for (const [family, outcome] of [
  ["Whitfield", "matched"],
  ["Whitfeld", "review"],
  ["Whitfeild", "review"],
  ["Whitfeeld", "review"],
  ["Whitfelt", "no_match"],
  ["Smith", "no_match"],
] as const) {
  test(`AC21: family name ${family} gives ${outcome}`, () => {
    const d = decide(reg({ ...whitfield, familyName: family }));
    assert.equal(d.outcome, outcome);
    if (outcome === "matched") expectMatched(d, "SYN-000004");
    if (outcome === "review") expectReview(d, ["SYN-000004"], "N7_FAMILY_NAME_TYPO");
  });
}

test("AC21: a typo in both given and family name is not a candidate (design step 3)", () => {
  expectNoMatch(decide(reg({ givenName: "Jonathon", familyName: "Whitfeld", birthDate: "1957-01-22", sex: "male", phone: "555-0104" })));
});

// ---- AC7: former names ----
test("AC7: a registration under a former family name matches (rule N2)", () => {
  expectMatched(decide(reg({ givenName: "Maria", familyName: "Lopez", birthDate: "1984-09-03", sex: "female", phone: "555-0103" })), "SYN-000003", "N2_FORMER_NAME_DOB_SEX");
});

test("AC7: the current family name still matches with rule N1", () => {
  expectMatched(decide(reg({ givenName: "Maria", familyName: "Lopez-Reyes", birthDate: "1984-09-03", sex: "female", phone: "555-0103" })), "SYN-000003", "N1_EXACT_NAME_DOB_SEX");
});

test("AC7: a former name with a different birth date is no match", () => {
  expectNoMatch(decide(reg({ givenName: "Maria", familyName: "Lopez", birthDate: "1984-09-04", sex: "female", phone: "555-0103" })));
});

test("AC7: a former name with a different sex is not matched", () => {
  const d = decide(reg({ givenName: "Maria", familyName: "Lopez", birthDate: "1984-09-03", sex: "male", phone: "555-0103" }));
  assert.notEqual(d.outcome, "matched");
});

test("AC7: a typo of a former name is not a candidate (only the current name allows a typo)", () => {
  expectNoMatch(decide(reg({ givenName: "Maria", familyName: "Lopes", birthDate: "1984-09-03", sex: "female", phone: "555-0103" })));
});

// ---- AC8, AC9: phone ----
test("AC8: conflicting phone on an otherwise exact match is review (rule N4)", () => {
  expectReview(decide(reg({ givenName: "Robert", familyName: "Chen", birthDate: "1965-12-01", sex: "male", phone: "555-0199" })), ["SYN-000010"], "N4_PHONE_CONFLICT");
});

test("AC8: phones that differ only in spaces or dashes agree (A3)", () => {
  expectMatched(decide(reg({ givenName: "Robert", familyName: "Chen", birthDate: "1965-12-01", sex: "male", phone: "555 0110" })), "SYN-000010", "N1_EXACT_NAME_DOB_SEX");
});

test("AC9: missing phone does not block an exact unique match", () => {
  expectMatched(decide(reg({ givenName: "Robert", familyName: "Chen", birthDate: "1965-12-01", sex: "male" })), "SYN-000010", "N1_EXACT_NAME_DOB_SEX");
});

test("AC9: an empty or blank phone counts as missing", () => {
  for (const phone of ["", "   "]) {
    expectMatched(decide(reg({ givenName: "Robert", familyName: "Chen", birthDate: "1965-12-01", sex: "male", phone })), "SYN-000010");
  }
});

test("AC9: a patient record without a phone is neutral", () => {
  const pts = [patient({ id: "TEST-000005", givenName: "Hannah", familyName: "Berg", birthDate: "1975-03-03", sex: "female" })];
  expectMatched(decide(reg({ givenName: "Hannah", familyName: "Berg", birthDate: "1975-03-03", sex: "female", phone: "555-0150" }), pts), "TEST-000005");
});

// ---- AC10, AC11 ----
test("AC10: a different birth date is never an automatic match", () => {
  const d = decide(reg({ givenName: "Priya", familyName: "Raman", birthDate: "1991-03-11", sex: "female", phone: "555-0105" }));
  expectNoMatch(d);
});

test("AC10: day and month swapped is a different birth date, not a match", () => {
  expectNoMatch(decide(reg({ givenName: "Priya", familyName: "Raman", birthDate: "1991-30-11", sex: "female", phone: "555-0105" })));
});

test("AC11: an unknown person is no match with rule N0", () => {
  const d = decide(reg({ givenName: "Zoe", familyName: "Tester", birthDate: "2000-01-01", sex: "female", phone: "555-0150", postalCode: "60601" }));
  expectNoMatch(d);
  assert.equal(d.rule, "N0_NO_CANDIDATE");
});

test("AC11: an empty repository gives no match", () => {
  expectNoMatch(decide(reg({ givenName: "Zoe", familyName: "Tester", birthDate: "2000-01-01", sex: "female" }), []));
});

test("AC11: same birth date but a different name is no match", () => {
  expectNoMatch(decide(reg({ givenName: "Jonathan", familyName: "Smith", birthDate: "1957-01-22", sex: "male" })));
  expectNoMatch(decide(reg({ givenName: "Peter", familyName: "Whitfield", birthDate: "1957-01-22", sex: "male" })));
});

// ---- AC12: shape of a review decision ----
test("AC12: a review decision carries candidate ids and a rule and no patient data", () => {
  const d = decide(reg({ givenName: "Samuel", familyName: "Nguyn", birthDate: "1972-06-15", sex: "male", phone: "555-0106" }));
  assert.equal(d.outcome, "review");
  assert.deepEqual(Object.keys(d).sort(), ["candidateIds", "outcome", "rule"]);
  if (d.outcome === "review") assert.ok(d.candidateIds.every((id) => typeof id === "string"));
});

// ---- AC13: rule identifiers ----
test("AC13: RULE_IDS is the fixed documented set", () => {
  assert.deepEqual([...RULE_IDS].sort(), [
    "N0_NO_CANDIDATE", "N1_EXACT_NAME_DOB_SEX", "N2_FORMER_NAME_DOB_SEX",
    "N4_PHONE_CONFLICT", "N5_TIE", "N6_SEX_UNRESOLVED", "N7_FAMILY_NAME_TYPO",
  ]);
});

test("AC13: every decision carries a rule from the fixed set, matched with N1 or N2", () => {
  const cases: MatchCandidate[] = [
    reg({ ...daniel, sex: "male" }),
    reg({ ...daniela, sex: "female" }),
    reg({ ...daniel }),
    reg({ givenName: "Samuel", familyName: "Nguyn", birthDate: "1972-06-15", sex: "male" }),
    reg({ givenName: "Maria", familyName: "Lopez", birthDate: "1984-09-03", sex: "female" }),
    reg({ givenName: "Robert", familyName: "Chen", birthDate: "1965-12-01", sex: "male", phone: "555-0199" }),
    reg({ givenName: "Zoe", familyName: "Tester", birthDate: "2000-01-01", sex: "female" }),
  ];
  const seen = new Set<string>();
  for (const c of cases) {
    const d = decide(c);
    assert.ok((RULE_IDS as readonly string[]).includes(d.rule), `rule ${d.rule}`);
    if (d.outcome === "matched") assert.match(d.rule, /^N[12]_/);
    if (d.outcome === "no_match") assert.equal(d.rule, "N0_NO_CANDIDATE");
    seen.add(d.rule);
  }
  assert.ok(seen.size >= 5, `expected a variety of rules, saw ${[...seen]}`);
});

// ---- AC14: ties ----
test("AC14: two patients that both qualify for an automatic match go to review (rule N5)", () => {
  const twins = [
    patient({ id: "TEST-000103", givenName: "Omar", familyName: "Reed", birthDate: "1985-05-05", sex: "male", phone: "555-0202" }),
    patient({ id: "TEST-000104", givenName: "Omar", familyName: "Reed", birthDate: "1985-05-05", sex: "male", phone: "555-0202" }),
  ];
  const c = reg({ givenName: "Omar", familyName: "Reed", birthDate: "1985-05-05", sex: "male", phone: "555-0202" });
  for (const order of orderings(twins)) expectReview(decide(c, order), ["TEST-000103", "TEST-000104"], "N5_TIE");
});

test("AC14: a current-name and a former-name candidate tie goes to review (spec SME question 1)", () => {
  const pts = [
    patient({ id: "TEST-000201", givenName: "Nora", familyName: "Hale", birthDate: "1993-07-07", sex: "female" }),
    patient({ id: "TEST-000202", givenName: "Nora", familyName: "Fields", birthDate: "1993-07-07", sex: "female", formerFamilyNames: ["Hale"] }),
  ];
  for (const order of orderings(pts)) {
    expectReview(decide(reg({ givenName: "Nora", familyName: "Hale", birthDate: "1993-07-07", sex: "female" }), order), ["TEST-000201", "TEST-000202"], "N5_TIE");
  }
});

test("AC14: an exact candidate plus a typo candidate is review for both, never matched", () => {
  const pts = [
    patient({ id: "TEST-000301", givenName: "Ivan", familyName: "Petrov", birthDate: "1969-09-09", sex: "male" }),
    patient({ id: "TEST-000302", givenName: "Ivan", familyName: "Petrow", birthDate: "1969-09-09", sex: "male" }),
  ];
  for (const order of orderings(pts)) {
    expectReview(decide(reg({ givenName: "Ivan", familyName: "Petrov", birthDate: "1969-09-09", sex: "male" }), order), ["TEST-000301", "TEST-000302"]);
  }
});

test("AC14: candidate ids in a review are sorted whatever the repository order", () => {
  for (const order of orderings(seedPatients())) {
    const d = decide(reg({ ...daniel }), order);
    assert.equal(d.outcome, "review");
    if (d.outcome === "review") assert.deepEqual(d.candidateIds, ["SYN-000008", "SYN-000009"]);
  }
});

// ---- Order independence and purity (A8) ----
test("AC14: decisions do not depend on the order of patients (A8)", () => {
  const cases: MatchCandidate[] = [
    reg({ ...daniel, sex: "male" }),
    reg({ ...daniela, sex: "female" }),
    reg({ ...daniel }),
    reg({ givenName: "Aiden", familyName: "Okafor", birthDate: "2019-04-12", sex: "male", phone: "555-0101" }),
    reg({ givenName: "Samuel", familyName: "Nguyn", birthDate: "1972-06-15", sex: "male" }),
    reg({ givenName: "Maria", familyName: "Lopez", birthDate: "1984-09-03", sex: "female" }),
    reg({ givenName: "Zoe", familyName: "Tester", birthDate: "2000-01-01", sex: "female" }),
  ];
  for (const c of cases) {
    const expected = summarise(decide(c));
    for (const order of orderings(seedPatients())) assert.deepEqual(summarise(decide(c, order)), expected);
  }
});

test("AC1: deciding does not modify the patients or the candidate", () => {
  const pts = seedPatients();
  const before = structuredClone(pts);
  const c = reg({ ...daniel, sex: "male" });
  const cBefore = structuredClone(c);
  decide(c, pts);
  assert.deepEqual(pts, before);
  assert.deepEqual(c, cBefore);
});

// ---- toDecisionMatcher (AC17, AC19 plumbing) ----
test("AC19: toDecisionMatcher wraps LegacyMatcher: a hit becomes matched, a miss becomes no_match LEGACY_NO_MATCH", () => {
  const dm = toDecisionMatcher(new LegacyMatcher());
  const hit = dm.decide(reg({ givenName: "Jonathan", familyName: "Whitfield", birthDate: "1957-01-22" }), seedPatients());
  expectMatched(hit, "SYN-000004");
  const miss = dm.decide(reg({ givenName: "Zed", familyName: "Nobody", birthDate: "2000-01-01" }), seedPatients());
  expectNoMatch(miss);
  assert.equal(miss.rule, "LEGACY_NO_MATCH");
});

test("AC19: toDecisionMatcher returns a matcher that already has decide unchanged", () => {
  assert.equal(toDecisionMatcher(m), m);
});

test("AC17: LegacyMatcher still merges Daniel and Daniela Kowalski (documents the known weakness)", () => {
  const r = new LegacyMatcher().findMatch(reg({ ...daniela, sex: "female", postalCode: "60616" }), seedPatients());
  assert.equal(r?.patient.id, "SYN-000008");
});

// ---- AC23: performance ----
test("AC23: p95 matching time over 200 registrations against 1,000 patients is under 50 ms (proposed)", () => {
  const givens = ["Alex", "Blair", "Casey", "Drew", "Emery", "Finley", "Gray", "Harper", "Indigo", "Jules"];
  const families = ["Aldrin", "Bishop", "Carver", "Dunmore", "Ellery", "Foster", "Garrity", "Holt", "Ingram", "Jarvis"];
  const sexes = ["female", "male", "other", "unknown"] as const;
  const patients: Patient[] = [];
  for (let i = 0; i < 1000; i++) {
    patients.push(patient({
      id: `TEST-${String(100000 + i)}`,
      givenName: givens[i % 10]!,
      familyName: families[Math.floor(i / 10) % 10]!,
      birthDate: `19${String(50 + (i % 40))}-${String(1 + (i % 12)).padStart(2, "0")}-${String(1 + (i % 28)).padStart(2, "0")}`,
      sex: sexes[i % 4]!,
      phone: `555-${String(1000 + i)}`,
    }));
  }
  const times: number[] = [];
  for (let i = 0; i < 200; i++) {
    const p = patients[(i * 5) % 1000]!;
    const c = reg({
      givenName: p.givenName,
      familyName: i % 3 === 0 ? p.familyName.slice(1) : p.familyName,
      birthDate: i % 7 === 0 ? "2001-01-01" : p.birthDate,
      sex: p.sex,
      phone: p.phone,
    });
    const t0 = performance.now();
    const d = decide(c, patients);
    times.push(performance.now() - t0);
    assert.ok(["matched", "review", "no_match"].includes(d.outcome));
  }
  times.sort((a, b) => a - b);
  const p95 = times[Math.ceil(0.95 * times.length) - 1]!;
  assert.ok(p95 < 50, `p95 was ${p95.toFixed(2)} ms`);
});
