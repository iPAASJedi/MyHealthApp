import { test, after, before } from "node:test";
import assert from "node:assert/strict";
import { post, startApp } from "./helpers.js";

let api: Awaited<ReturnType<typeof startApp>>;
before(async () => { api = await startApp(); });
after(async () => { await api.close(); });

test("GET /health reports ok", async () => {
  const r = await fetch(`${api.url}/health`);
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { status: "ok", service: "myhealthapp" });
});

test("GET /patients/:id returns a synthetic patient", async () => {
  const r = await fetch(`${api.url}/patients/SYN-000004`);
  assert.equal(r.status, 200);
  assert.equal((await r.json()).familyName, "Whitfield");
});

test("GET /patients/:id returns 404 for an unknown id", async () => {
  assert.equal((await fetch(`${api.url}/patients/SYN-999999`)).status, 404);
});

test("POST /patients creates a new patient when nothing matches", async () => {
  const r = await post(`${api.url}/patients`, { givenName: "Lena", familyName: "Novak", birthDate: "1995-05-05", sex: "female", postalCode: "60610" });
  assert.equal(r.status, 201);
  const body = await r.json();
  assert.equal(body.outcome, "created");
  assert.match(body.patient.id, /^SYN-\d{6}$/);
});

test("POST /patients returns the existing record for an exact match", async () => {
  const r = await post(`${api.url}/patients`, { givenName: "Jonathan", familyName: "whitfield ", birthDate: "1957-01-22", sex: "male", postalCode: "60540" });
  assert.equal(r.status, 200);
  const body = await r.json();
  assert.equal(body.outcome, "matched");
  assert.equal(body.patient.id, "SYN-000004");
});

test("POST /patients rejects invalid input without echoing it back", async () => {
  const r = await post(`${api.url}/patients`, { givenName: "", familyName: "X", birthDate: "03/04/1990", postalCode: "1" });
  assert.equal(r.status, 422);
  const body = await r.json();
  assert.deepEqual(body.fields.sort(), ["birthDate", "givenName", "postalCode"]);
  assert.ok(!JSON.stringify(body).includes("03/04/1990"));
});
