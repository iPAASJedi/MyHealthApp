import { test } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { createApp } from "../src/app.js";
import { EnhancedMatcher } from "../src/matching/enhancedMatcher.js";
import type { DecisionMatcher, MatchDecision } from "../src/matching/matcher.js";
import { InMemoryPatientRepository } from "../src/patients/repository.js";
import { seedPatients } from "./matchHelpers.js";
import { post } from "./helpers.js";

type Logged = { event: string; fields: Record<string, unknown> };

/** Start the app with its own repository, so each test is independent. */
async function start(matcher: DecisionMatcher = new EnhancedMatcher()) {
  const patients = new InMemoryPatientRepository(seedPatients());
  const logs: Logged[] = [];
  const logger = { info: (event: string, fields: Record<string, unknown>) => void logs.push({ event, fields: { ...fields } }) };
  // `logger` is part of the planned AppDeps; cast keeps this file loadable before the build stage.
  const app = createApp({ patients, matcher, logger } as Parameters<typeof createApp>[0]);
  const server = app.listen(0);
  await new Promise((r) => server.once("listening", r));
  const { port } = server.address() as AddressInfo;
  return { url: `http://127.0.0.1:${port}/patients`, patients, logs, close: () => new Promise<void>((r) => server.close(() => r())) };
}

const danielBody = { givenName: "Daniel", familyName: "Kowalski", birthDate: "2001-08-08", sex: "male", postalCode: "60616", phone: "555-0108" };
const typoBody = { givenName: "Samuel", familyName: "Nguyn", birthDate: "1972-06-15", sex: "male", postalCode: "60201", phone: "555-0106" };

test("AC1: POST an exact registration returns 200 matched with the existing patient and creates nothing", async () => {
  const api = await start();
  try {
    const before = api.patients.all().length;
    const r = await post(api.url, danielBody);
    assert.equal(r.status, 200);
    const body = await r.json();
    assert.equal(body.outcome, "matched");
    assert.equal(body.rule, "N1_EXACT_NAME_DOB_SEX");
    assert.equal(body.patient.id, "SYN-000008");
    assert.equal(api.patients.all().length, before);
  } finally { await api.close(); }
});

test("AC2: POST Daniela (female) returns 200 matched with SYN-000009", async () => {
  const api = await start();
  try {
    const r = await post(api.url, { ...danielBody, givenName: "Daniela", sex: "female" });
    assert.equal(r.status, 200);
    assert.equal((await r.json()).patient.id, "SYN-000009");
  } finally { await api.close(); }
});

test("AC4: POST twins with sex omitted returns 202 review listing both ids, creating nothing", async () => {
  const api = await start();
  try {
    const before = api.patients.all().length;
    const { sex: _omit, ...noSex } = danielBody;
    const r = await post(api.url, noSex);
    assert.equal(r.status, 202);
    const body = await r.json();
    assert.equal(body.outcome, "review");
    assert.deepEqual(body.candidateIds, ["SYN-000008", "SYN-000009"]);
    assert.equal(api.patients.all().length, before);
  } finally { await api.close(); }
});

test("AC5: POST a one-character family-name typo is not a 200 match", async () => {
  const api = await start();
  try {
    const r = await post(api.url, typoBody);
    assert.notEqual(r.status, 200);
    assert.notEqual((await r.json()).outcome, "matched");
  } finally { await api.close(); }
});

test("AC12: review returns 202 with outcome, rule and candidate ids only, and nothing is created", async () => {
  const api = await start();
  try {
    const before = api.patients.all().length;
    const r = await post(api.url, typoBody);
    assert.equal(r.status, 202);
    const body = await r.json();
    assert.deepEqual(body, { outcome: "review", rule: "N7_FAMILY_NAME_TYPO", candidateIds: ["SYN-000006"] });
    assert.equal(api.patients.all().length, before);
  } finally { await api.close(); }
});

test("AC12: the review body contains no candidate name, birth date or phone", async () => {
  const api = await start();
  try {
    const text = await (await post(api.url, typoBody)).text();
    for (const secret of ["Samuel", "Nguyen", "Nguyn", "1972", "555-0106", "60201"]) {
      assert.ok(!text.includes(secret), `body leaked ${secret}`);
    }
  } finally { await api.close(); }
});

test("AC12: resubmitting a review registration still creates nothing", async () => {
  const api = await start();
  try {
    const before = api.patients.all().length;
    await post(api.url, typoBody);
    const r = await post(api.url, typoBody);
    assert.equal(r.status, 202);
    assert.equal(api.patients.all().length, before);
  } finally { await api.close(); }
});

test("AC6: typo with a different birth date creates a new record (201)", async () => {
  const api = await start();
  try {
    const r = await post(api.url, { ...typoBody, birthDate: "1972-06-16" });
    assert.equal(r.status, 201);
    assert.equal((await r.json()).outcome, "created");
  } finally { await api.close(); }
});

test("AC10: a different birth date creates a new record: 201 created, count +1", async () => {
  const api = await start();
  try {
    const before = api.patients.all().length;
    const r = await post(api.url, { givenName: "Priya", familyName: "Raman", birthDate: "1991-03-11", sex: "female", postalCode: "60137", phone: "555-0105" });
    assert.equal(r.status, 201);
    const body = await r.json();
    assert.equal(body.outcome, "created");
    assert.match(body.patient.id, /^SYN-\d{6}$/);
    assert.notEqual(body.patient.id, "SYN-000005");
    assert.equal(api.patients.all().length, before + 1);
  } finally { await api.close(); }
});

test("AC11: an unknown person returns 201 created and the record is stored", async () => {
  const api = await start();
  try {
    const before = api.patients.all().length;
    const r = await post(api.url, { givenName: "Zoe", familyName: "Tester", birthDate: "2000-01-01", sex: "female", postalCode: "60601", phone: "555-0150" });
    assert.equal(r.status, 201);
    const body = await r.json();
    assert.equal(body.outcome, "created");
    assert.equal(api.patients.get(body.patient.id)?.familyName, "Tester");
    assert.equal(api.patients.all().length, before + 1);
  } finally { await api.close(); }
});

test("AC15: an invalid registration gets 422 listing birthDate and familyName, echoing nothing, and the matcher is not called", async () => {
  let calls = 0;
  const spy: DecisionMatcher = { decide: () => { calls++; return { outcome: "no_match", rule: "N0_NO_CANDIDATE" }; } };
  const api = await start(spy);
  try {
    const before = api.patients.all().length;
    const r = await post(api.url, { givenName: "Daniel", familyName: "", birthDate: "2001-8-8", sex: "male", postalCode: "60616", phone: "555-0108" });
    assert.equal(r.status, 422);
    const text = await r.text();
    const body = JSON.parse(text);
    assert.equal(body.error, "validation");
    assert.deepEqual([...body.fields].sort(), ["birthDate", "familyName"]);
    assert.ok(!text.includes("2001-8-8"));
    assert.ok(!text.includes("Daniel"));
    assert.ok(!text.includes("555-0108"));
    assert.equal(calls, 0);
    assert.equal(api.patients.all().length, before);
  } finally { await api.close(); }
});

test("AC15: the matcher is called once for a valid registration, after validation", async () => {
  let calls = 0;
  const spy: DecisionMatcher = { decide: () => { calls++; return { outcome: "no_match", rule: "N0_NO_CANDIDATE" }; } };
  const api = await start(spy);
  try {
    assert.equal((await post(api.url, danielBody)).status, 201);
    assert.equal(calls, 1);
  } finally { await api.close(); }
});

test("design: a matcher outcome the app does not know fails closed with 500 and creates nothing", async () => {
  const bad = { decide: () => ({ outcome: "maybe", rule: "N0_NO_CANDIDATE" }) as unknown as MatchDecision };
  const api = await start(bad);
  try {
    const before = api.patients.all().length;
    const r = await post(api.url, danielBody);
    assert.equal(r.status, 500);
    assert.deepEqual(await r.json(), { error: "internal" });
    assert.equal(api.patients.all().length, before);
  } finally { await api.close(); }
});

test("design: a matcher that throws gives 500 without echoing the error or creating a record", async () => {
  const boom = { decide: () => { throw new Error("secret detail Kowalski"); } };
  const api = await start(boom);
  try {
    const before = api.patients.all().length;
    const r = await post(api.url, danielBody);
    assert.equal(r.status, 500);
    const text = await r.text();
    assert.deepEqual(JSON.parse(text), { error: "internal" });
    assert.ok(!text.includes("Kowalski"));
    assert.equal(api.patients.all().length, before);
  } finally { await api.close(); }
});

test("design: malformed JSON gives 400 bad_request without echoing the body", async () => {
  const api = await start();
  try {
    const r = await fetch(api.url, { method: "POST", headers: { "Content-Type": "application/json" }, body: '{"givenName": "Daniel", ' });
    assert.equal(r.status, 400);
    const text = await r.text();
    assert.deepEqual(JSON.parse(text), { error: "bad_request" });
    assert.ok(!text.includes("Daniel"));
  } finally { await api.close(); }
});

test("AC22: logs hold request ids and rule ids only, never patient data", async () => {
  const api = await start();
  const consoleCalls: string[] = [];
  const originals = { log: console.log, info: console.info, warn: console.warn, error: console.error, debug: console.debug };
  for (const k of Object.keys(originals) as (keyof typeof originals)[]) {
    console[k] = (...args: unknown[]) => void consoleCalls.push(args.map((a) => (typeof a === "string" ? a : JSON.stringify(a))).join(" "));
  }
  const responses: { status: number; requestId: string | null }[] = [];
  try {
    const submissions = [
      danielBody, // matched
      typoBody, // review
      { givenName: "Zoe", familyName: "Tester", birthDate: "2000-01-01", sex: "female", postalCode: "60601", phone: "555-0150" }, // created
    ];
    for (const s of submissions) {
      const r = await post(api.url, s);
      responses.push({ status: r.status, requestId: r.headers.get("x-request-id") });
      await r.text();
    }
  } finally {
    Object.assign(console, originals);
    await api.close();
  }
  assert.deepEqual(responses.map((r) => r.status), [200, 202, 201]);

  const decided = api.logs.filter((l) => l.event === "registration.decided");
  assert.equal(decided.length, 3, "one registration.decided line per request");
  assert.deepEqual(decided.map((l) => l.fields.outcome), ["matched", "review", "created"]);

  const allowed = new Set(["requestId", "status", "outcome", "rule", "candidateCount"]);
  for (const l of decided) {
    for (const k of Object.keys(l.fields)) assert.ok(allowed.has(k), `unexpected log field ${k}`);
    assert.equal(typeof l.fields.requestId, "string");
    assert.ok((l.fields.requestId as string).length > 0);
  }
  const ids = decided.map((l) => l.fields.requestId);
  assert.equal(new Set(ids).size, 3, "request ids are unique");
  assert.deepEqual(ids, responses.map((r) => r.requestId), "logged request id equals the X-Request-Id response header");

  const everything = JSON.stringify(api.logs) + consoleCalls.join("\n");
  for (const secret of ["Daniel", "Kowalski", "Samuel", "Nguyn", "Nguyen", "Zoe", "Tester", "2001-08-08", "1972-06-15", "2000-01-01", "555-0108", "555-0106", "555-0150", "60616", "60201", "60601"]) {
    assert.ok(!everything.includes(secret), `log output contains ${secret}`);
  }
  assert.ok(!/(SYN|TEST)-\d/.test(everything), "log output contains a patient id");
});

test("AC22: a client-supplied X-Request-Id is ignored; the server issues its own", async () => {
  const api = await start();
  try {
    const r = await fetch(api.url, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Request-Id": "client-chosen-id" },
      body: JSON.stringify(danielBody),
    });
    const id = r.headers.get("x-request-id");
    assert.ok(id && id !== "client-chosen-id");
    await r.text();
  } finally { await api.close(); }
});

test("AC22: invalid and failing requests are logged with a request id and no patient data", async () => {
  const api = await start();
  try {
    const r = await post(api.url, { givenName: "", familyName: "Kowalski", birthDate: "2001-8-8", postalCode: "60616" });
    assert.equal(r.status, 422);
    assert.ok(r.headers.get("x-request-id"));
    const text = JSON.stringify(api.logs);
    assert.ok(!text.includes("Kowalski") && !text.includes("2001-8-8"));
    assert.ok(api.logs.length >= 1, "invalid request is logged");
    assert.ok(api.logs.every((l) => typeof l.fields.requestId === "string"));
  } finally { await api.close(); }
});
