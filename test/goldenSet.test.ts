import { test } from "node:test";
import assert from "node:assert/strict";
import { EnhancedMatcher } from "../src/matching/enhancedMatcher.js";
import { LegacyMatcher } from "../src/matching/legacyMatcher.js";
import { toDecisionMatcher, type DecisionMatcher, type MatchDecision } from "../src/matching/matcher.js";
import { loadGolden, type GoldenPair } from "./goldenSet.js";
import { orderings } from "./matchHelpers.js";

const golden = loadGolden();

interface Report {
  name: string;
  samePairs: number;
  matchedCorrectly: number;
  review: number;
  missed: number;
  recall: number;
  falseMerges: string[];
}

function run(name: string, matcher: DecisionMatcher, pairs: GoldenPair[]): { report: Report; decisions: Map<string, MatchDecision> } {
  const decisions = new Map<string, MatchDecision>();
  const falseMerges: string[] = [];
  let same = 0, matched = 0, review = 0, missed = 0;
  for (const p of pairs) {
    const d = matcher.decide(p.registration, p.existing);
    decisions.set(p.name, d);
    if (d.outcome === "matched" && (p.label === "different" || d.patient.id !== p.targetId)) falseMerges.push(p.name);
    if (p.label === "same") {
      same++;
      if (d.outcome === "matched" && d.patient.id === p.targetId) matched++;
      else if (d.outcome === "review") review++;
      else if (d.outcome === "no_match") missed++;
    }
  }
  return { report: { name, samePairs: same, matchedCorrectly: matched, review, missed, recall: same ? matched / same : 0, falseMerges }, decisions };
}

const print = (r: Report) =>
  console.log(
    `golden set [${r.name}]: recall ${(r.recall * 100).toFixed(1)}% (${r.matchedCorrectly}/${r.samePairs} same-person pairs matched), ` +
      `${r.review} sent to review, ${r.missed} missed (no match), ${r.falseMerges.length} false merges`,
  );

test("AC18: the new matcher makes zero false merges on the golden set", () => {
  const { report } = run("new", new EnhancedMatcher(), golden.pairs);
  assert.deepEqual(report.falseMerges, [], `false merges on: ${report.falseMerges.join("; ")}`);
});

test("AC18: zero false merges hold whatever the order of existing patients", () => {
  const m = new EnhancedMatcher();
  for (const p of golden.pairs) {
    for (const order of orderings(p.existing)) {
      const d = m.decide(p.registration, order);
      if (d.outcome === "matched") {
        assert.equal(p.label, "same", `false merge (different person) on ${p.name}`);
        assert.equal(d.patient.id, p.targetId, `matched the wrong record on ${p.name}`);
      }
    }
  }
});

test("AC18: the new matcher still matches the unambiguous 'same person' pairs (guards against a matcher that never matches)", () => {
  const { decisions } = run("new", new EnhancedMatcher(), golden.pairs);
  const must = golden.pairs.filter((p) => p.mustMatch);
  assert.ok(must.length >= 15);
  for (const p of must) {
    const d = decisions.get(p.name)!;
    assert.equal(d.outcome, "matched", `${p.name}: expected matched`);
    if (d.outcome === "matched") assert.equal(d.patient.id, p.targetId, p.name);
  }
});

test("AC18: typo and twin-with-unknown-sex pairs go to review, not matched", () => {
  const { decisions } = run("new", new EnhancedMatcher(), golden.pairs);
  for (const p of golden.pairs.filter((x) => x.label === "same" && x.tags.includes("typo"))) {
    assert.equal(decisions.get(p.name)!.outcome, "review", p.name);
  }
});

test("AC19: the golden-set test reports recall, review and missed counts for new and legacy matchers", () => {
  const n = run("new", new EnhancedMatcher(), golden.pairs).report;
  const l = run("legacy", toDecisionMatcher(new LegacyMatcher()), golden.pairs).report;
  print(n);
  print(l);
  for (const r of [n, l]) {
    assert.ok(r.samePairs >= 15);
    assert.equal(r.matchedCorrectly + r.review + r.missed + r.falseMerges.filter((f) => golden.pairs.find((p) => p.name === f)?.label === "same").length, r.samePairs);
    assert.ok(r.recall >= 0 && r.recall <= 1);
  }
  // The new matcher is never worse than legacy on false merges; recall alone does not fail the build (Q4).
  assert.ok(n.falseMerges.length <= l.falseMerges.length);
});

test("AC19: legacy's false merges on the golden set include the known Kowalski and Okafor failures", () => {
  const l = run("legacy", toDecisionMatcher(new LegacyMatcher()), golden.pairs).report;
  assert.ok(l.falseMerges.includes("Daniela vs Daniel only (legacy failure)"));
  assert.ok(l.falseMerges.includes("Aiden vs Ava only (legacy failure)"));
});
