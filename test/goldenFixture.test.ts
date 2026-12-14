import { test } from "node:test";
import assert from "node:assert/strict";
import { loadGolden } from "./goldenSet.js";

// These tests check the golden-set fixture itself (AC18 size, AC20 content). They do not call a matcher.
const golden = loadGolden();

test("AC18: the golden set has at least 40 labelled pairs, both labels well represented (proposed size)", () => {
  assert.ok(golden.pairs.length >= 40, `only ${golden.pairs.length} pairs`);
  assert.ok(golden.pairs.filter((p) => p.label === "same").length >= 15);
  assert.ok(golden.pairs.filter((p) => p.label === "different").length >= 15);
  for (const p of golden.pairs) assert.ok(p.label === "same" || p.label === "different", p.name);
});

test("AC18: every 'same' pair names a target that is among its existing patients", () => {
  for (const p of golden.pairs.filter((x) => x.label === "same")) {
    assert.ok(p.targetId && p.existing.some((e) => e.id === p.targetId), p.name);
  }
});

test("AC20: the golden set holds Daniel/Daniela Kowalski and Ava/Aiden Okafor labelled 'different person'", () => {
  const find = (given: string, family: string, existingId: string) =>
    golden.pairs.find((p) => p.registration.givenName === given && p.registration.familyName === family && p.existing.length === 1 && p.existing[0]!.id === existingId);
  assert.equal(find("Daniela", "Kowalski", "SYN-000008")?.label, "different");
  assert.equal(find("Aiden", "Okafor", "SYN-000001")?.label, "different");
});

test("AC20: the golden set holds family-name typo pairs labelled 'same person', and covers the named categories", () => {
  assert.ok(golden.pairs.some((p) => p.label === "same" && p.tags.includes("typo")));
  for (const tag of ["twin", "sibling", "typo", "former-name", "missing-phone", "conflicting-phone"]) {
    assert.ok(golden.pairs.some((p) => p.tags.includes(tag)), `no pair tagged ${tag}`);
  }
});

test("AC20: every patient id in the golden set starts with SYN- or TEST-, and every phone is in the 555 range", () => {
  for (const p of golden.pairs) {
    for (const e of p.existing) assert.match(e.id, /^(SYN|TEST)-\d{6}$/, p.name);
    if (p.targetId) assert.match(p.targetId, /^(SYN|TEST)-\d{6}$/, p.name);
    for (const phone of [p.registration.phone, ...p.existing.map((e) => e.phone)]) {
      if (phone) assert.match(phone, /^555[- ]\d{4}$/, p.name);
    }
  }
});
