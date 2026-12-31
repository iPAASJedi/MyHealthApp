import { test } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { createApp } from "../src/app.js";
import { EnhancedMatcher } from "../src/matching/enhancedMatcher.js";
import { LegacyMatcher } from "../src/matching/legacyMatcher.js";
import type { MatchDecision } from "../src/matching/matcher.js";
import { InMemoryPatientRepository } from "../src/patients/repository.js";
import { loadGolden } from "./goldenSet.js";
import { orderings, patient, reg, seedPatients } from "./matchHelpers.js";
import { post } from "./helpers.js";

// MYHLTH-6: former family names. All data is synthetic.
type Logged = { event: string; fields: Record<string, unknown> };

async function start(matcher: EnhancedMatcher | LegacyMatcher = new EnhancedMatcher()) {
  const patients = new InMemoryPatientRepository(seedPatients());
  const logs: Logged[] = [];
  const logger = { info: (event: string, fields: Record<string, unknown>) => void logs.push({ event, fields: { ...fields } }) };
  const app = createApp({ patients, matcher, logger });
  const server = app.listen(0);
  await new Promise((r) => server.once("listening", r));
  const { port } = server.address() as AddressInfo;
  return { url: `http://127.0.0.1:${port}/patients`, patients, logs, close: () => new Promise<void>((r) => server.close(() => r())) };
}

const maria = { givenName: "Maria", familyName: "Lopez", birthDate: "1984-09-03", sex: "female", phone: "555-0103", postalCode: "60699" };
const matcher = new EnhancedMatcher();
const decide = (c: Parameters<typeof reg>[0], pts = seedPatients()): MatchDecision => matcher.decide(reg(c), pts);

test("AC1: POST Maria Lopez (former name) returns 200 matched to SYN-000003 and creates no duplicate", async () => {
  const api = await start();
  try {
    const before = api.patients.all().length;
    const r = await post(api.url, maria);
    assert.equal(r.status, 200);
    const body = await r.json();
    assert.equal(body.outcome, "matched");
    assert.equal(body.patient.id, "SYN-000003");
    assert.equal(api.patients.all().length, before);
  } finally { await api.close(); }
});

test("AC1: over the legacy matcher the same request also returns 200 SYN-000003 with rule R3 and no duplicate", async () => {
  const api = await start(new LegacyMatcher());
  try {
    const before = api.patients.all().length;
    const r = await post(api.url, maria);
    assert.equal(r.status, 200);
    const body = await r.json();
    assert.equal(body.patient.id, "SYN-000003");
    assert.equal(body.rule, "R3_FORMER_NAME_DOB_GIVEN");
    assert.equal(api.patients.all().length, before);
  } finally { await api.close(); }
});

test("AC2: a former name returns rule N2 and the current name returns rule N1", async () => {
  const api = await start();
  try {
    const former = await (await post(api.url, maria)).json();
    assert.equal(former.rule, "N2_FORMER_NAME_DOB_SEX");
    const current = await (await post(api.url, { ...maria, familyName: "Lopez-Reyes" })).json();
    assert.equal(current.outcome, "matched");
    assert.equal(current.patient.id, "SYN-000003");
    assert.equal(current.rule, "N1_EXACT_NAME_DOB_SEX");
  } finally { await api.close(); }
});

test("AC3: one registration.decided entry has requestId, status, outcome and rule; no log holds patient fields", async () => {
  const api = await start();
  try {
    const r = await post(api.url, maria);
    const rid = r.headers.get("x-request-id");
    await r.text();
    assert.ok(rid);
    const decided = api.logs.filter((l) => l.event === "registration.decided");
    assert.equal(decided.length, 1);
    assert.equal(decided[0]!.fields.requestId, rid);
    assert.equal(decided[0]!.fields.status, 200);
    assert.equal(decided[0]!.fields.outcome, "matched");
    assert.equal(decided[0]!.fields.rule, "N2_FORMER_NAME_DOB_SEX");
    const everything = JSON.stringify(api.logs);
    for (const secret of ["Maria", "Lopez", "1984-09-03", "555-0103", "SYN-000003", "60699"]) {
      assert.ok(!everything.includes(secret), `log output contains ${secret}`);
    }
  } finally { await api.close(); }
});

// AC6 outline: one test per example row.
for (const [given, birth, sex] of [
  ["Maria", "1984-09-04", "female"],
  ["Maria", "1984-09-02", "female"],
  ["Maria", "1984-09-03", "male"],
  ["Mario", "1984-09-03", "female"],
] as const) {
  test(`AC6: Lopez registration with given ${given}, born ${birth}, sex ${sex} is not matched and SYN-000003 is not merged`, async () => {
    const d = decide({ givenName: given, familyName: "Lopez", birthDate: birth, sex });
    assert.notEqual(d.outcome, "matched");
    const api = await start();
    try {
      const r = await post(api.url, { ...maria, givenName: given, birthDate: birth, sex });
      assert.notEqual(r.status, 200);
      const body = await r.json();
      assert.notEqual(body.outcome, "matched");
      assert.notEqual(body.patient?.id, "SYN-000003");
    } finally { await api.close(); }
  });
}

test("AC7: a former-name match with a conflicting phone is 202 review N4 with candidate SYN-000003 and nothing created", async () => {
  const api = await start();
  try {
    const before = api.patients.all().length;
    const r = await post(api.url, { ...maria, phone: "555-0199" });
    assert.equal(r.status, 202);
    assert.deepEqual(await r.json(), { outcome: "review", rule: "N4_PHONE_CONFLICT", candidateIds: ["SYN-000003"] });
    assert.equal(api.patients.all().length, before);
  } finally { await api.close(); }
});

test("AC8: a name that is one patient's current name and another's former name is review N5, in any repository order", () => {
  const pts = [
    patient({ id: "TEST-000201", givenName: "Nora", familyName: "Hale", birthDate: "1993-07-07", sex: "female" }),
    patient({ id: "TEST-000202", givenName: "Nora", familyName: "Fields", birthDate: "1993-07-07", sex: "female", formerFamilyNames: ["Hale"] }),
  ];
  for (const order of orderings(pts)) {
    const d = decide({ givenName: "Nora", familyName: "Hale", birthDate: "1993-07-07", sex: "female" }, order);
    assert.equal(d.outcome, "review");
    if (d.outcome === "review") {
      assert.equal(d.rule, "N5_TIE");
      assert.deepEqual([...d.candidateIds].sort(), ["TEST-000201", "TEST-000202"]);
    }
  }
});

test("AC8: over HTTP the tie returns 202 with both candidate ids and creates nothing", async () => {
  const patients = new InMemoryPatientRepository([
    patient({ id: "TEST-000202", givenName: "Nora", familyName: "Fields", birthDate: "1993-07-07", sex: "female", formerFamilyNames: ["Hale"] }),
    patient({ id: "TEST-000201", givenName: "Nora", familyName: "Hale", birthDate: "1993-07-07", sex: "female" }),
  ]);
  const server = createApp({ patients, matcher: new EnhancedMatcher() }).listen(0);
  await new Promise((r) => server.once("listening", r));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/patients`;
  try {
    const r = await post(url, { givenName: "Nora", familyName: "Hale", birthDate: "1993-07-07", sex: "female", postalCode: "60000" });
    assert.equal(r.status, 202);
    const body = await r.json();
    assert.equal(body.rule, "N5_TIE");
    assert.deepEqual([...body.candidateIds].sort(), ["TEST-000201", "TEST-000202"]);
    assert.equal(patients.all().length, 2);
  } finally { await new Promise<void>((r) => server.close(() => r())); }
});

test("AC9: a padded, mixed-case former-name registration matches SYN-000003 with rule N2", async () => {
  const api = await start();
  try {
    const r = await post(api.url, { ...maria, givenName: "  maria ", familyName: " LOPEZ " });
    assert.equal(r.status, 200);
    const body = await r.json();
    assert.equal(body.outcome, "matched");
    assert.equal(body.patient.id, "SYN-000003");
    assert.equal(body.rule, "N2_FORMER_NAME_DOB_SEX");
  } finally { await api.close(); }
});

test("AC10: a typo of a former name (Lopes) is 201 created with rule N0_NO_CANDIDATE", async () => {
  const api = await start();
  try {
    const before = api.patients.all().length;
    const r = await post(api.url, { ...maria, familyName: "Lopes" });
    assert.equal(r.status, 201);
    const body = await r.json();
    assert.equal(body.outcome, "created");
    assert.equal(body.rule, "N0_NO_CANDIDATE");
    assert.notEqual(body.patient.id, "SYN-000003");
    assert.equal(api.patients.all().length, before + 1);
  } finally { await api.close(); }
});

test("AC11: Samuel Lopez (SYN-000006 has no former names) is 201 created", async () => {
  const api = await start();
  try {
    const r = await post(api.url, { givenName: "Samuel", familyName: "Lopez", birthDate: "1972-06-15", sex: "male", postalCode: "60201" });
    assert.equal(r.status, 201);
    const body = await r.json();
    assert.equal(body.outcome, "created");
    assert.notEqual(body.patient.id, "SYN-000006");
  } finally { await api.close(); }
});

test("AC12: the golden set has zero false merges including former-name pairs, and every former-name 'same' pair matches its target", () => {
  const golden = loadGolden();
  const former = golden.pairs.filter((p) => p.tags.includes("former-name"));
  const sames = former.filter((p) => p.label === "same");
  assert.ok(sames.length >= 3, "expected the Lopez, Kelly and Hale former-name pairs");
  assert.ok(former.some((p) => p.label === "different"), "expected labelled 'different' former-name pairs");
  for (const p of golden.pairs) {
    for (const order of orderings(p.existing)) {
      const d = matcher.decide(p.registration, order);
      if (d.outcome === "matched") {
        assert.equal(p.label, "same", `false merge (different person) on ${p.name}`);
        assert.equal(d.patient.id, p.targetId, `wrong record on ${p.name}`);
      }
    }
  }
  for (const p of sames) {
    const d = matcher.decide(p.registration, p.existing);
    assert.equal(d.outcome, "matched", `${p.name}: expected matched`);
    if (d.outcome === "matched") assert.equal(d.patient.id, p.targetId, p.name);
  }
});

test("AC13: a former-name registration without birthDate is 422 with fields [birthDate] and echoes nothing", async () => {
  const api = await start();
  try {
    const before = api.patients.all().length;
    const { birthDate: _omit, ...noBirth } = maria;
    const r = await post(api.url, noBirth);
    assert.equal(r.status, 422);
    const text = await r.text();
    assert.deepEqual(JSON.parse(text), { error: "validation", fields: ["birthDate"] });
    for (const secret of ["Lopez", "Maria", "555-0103", "60699"]) assert.ok(!text.includes(secret), `body leaked ${secret}`);
    assert.equal(api.patients.all().length, before);
  } finally { await api.close(); }
});
