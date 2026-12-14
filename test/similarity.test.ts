import { test } from "node:test";
import assert from "node:assert/strict";
import { editDistance, normalizeName, normalizePhone } from "../src/matching/similarity.js";

test("AC16: normalizeName trims, collapses inner spaces and upper-cases", () => {
  assert.equal(normalizeName("  grace "), "GRACE");
  assert.equal(normalizeName("O'BRIEN "), normalizeName("o'brien"));
  assert.equal(normalizeName("Lopez   Reyes"), "LOPEZ REYES");
});

test("AC16: normalizeName keeps apostrophes and hyphens (proposed, design Q-D3)", () => {
  assert.notEqual(normalizeName("O'Brien"), normalizeName("OBrien"));
  assert.notEqual(normalizeName("Lopez-Reyes"), normalizeName("Lopez Reyes"));
});

test("AC16: normalizeName treats composed and decomposed accents as equal (NFC)", () => {
  assert.equal(normalizeName("José"), normalizeName("José"));
});

test("AC9: normalizePhone keeps digits only", () => {
  assert.equal(normalizePhone("555-0110"), "5550110");
  assert.equal(normalizePhone(" 555 0110 "), "5550110");
  assert.equal(normalizePhone("555-0110"), normalizePhone("555 0110"));
});

test("AC9: normalizePhone returns null for missing, empty and digit-free values", () => {
  assert.equal(normalizePhone(undefined), null);
  assert.equal(normalizePhone(""), null);
  assert.equal(normalizePhone("   "), null);
  assert.equal(normalizePhone("n/a"), null);
});

test("AC21: editDistance boundaries 0, 1 and 2", () => {
  assert.equal(editDistance("Whitfield", "Whitfield"), 0);
  assert.equal(editDistance("Whitfield", "Whitfeld"), 1); // deletion
  assert.equal(editDistance("Whitfield", "Whitfeeld"), 1); // substitution
  assert.equal(editDistance("Whitfield", "Whitfelt"), 2);
  assert.equal(editDistance("Whitfield", "Smith") > 2, true);
});

test("AC21: editDistance counts an adjacent transposition as 1", () => {
  assert.equal(editDistance("Whitfield", "Whitfeild"), 1);
  assert.equal(editDistance("ab", "ba"), 1);
  assert.equal(editDistance("Nguyen", "Nguyne"), 1);
});

test("AC21: editDistance handles empty strings and is symmetric", () => {
  assert.equal(editDistance("", ""), 0);
  assert.equal(editDistance("", "abc"), 3);
  assert.equal(editDistance("abc", ""), 3);
  assert.equal(editDistance("Nguyen", "Nguyn"), editDistance("Nguyn", "Nguyen"));
  assert.equal(editDistance("kitten", "sitting"), 3);
});
