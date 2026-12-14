# 1. Three-outcome matching decision with a fixed rule set

Status: Proposed
Date: 2026-12-14
Work item: MYHLTH-5

## Context
`Matcher.findMatch` returns `{ patient, rule } | null`. `src/app.ts:33` treats any non-null result as a match. A "review" result that reused this type would be returned as a 200 match, which is the wrong-merge failure the story exists to remove (FR-2, FR-3, NFR-1). `LegacyMatcher` and its tests must stay unchanged (FR-9, AC17). Twins and siblings share name stems, birth date, phone and postal code, so only sex and exact given name can separate them (A5).

## Decision
1. Keep `Matcher` and `LegacyMatcher` as they are. Add a second interface, `DecisionMatcher.decide(candidate, patients): MatchDecision`, where `MatchDecision` is a union of `matched` (one patient), `review` (candidate ids only) and `no_match`, each with a `rule` id. `EnhancedMatcher` implements only `DecisionMatcher`. It does not implement `findMatch`, so it cannot be passed to code that treats null as "create".
2. The app accepts either kind through `toDecisionMatcher`, which wraps a legacy `findMatch` result as `matched` or `no_match`.
3. Automatic match is allowed only when, among all patients with the same birth date, exactly one is not excluded, that one has an exact normalised given name, family name (current or former) and birth date, a known and equal sex, and no conflicting phone. Everything else that is not excluded is `review`. Ties are never broken. Rule ids are the fixed set N0 to N7 (see design section 3).
4. Family-name tolerance is Damerau-Levenshtein distance 1, review only. It never produces `matched`.
5. `POST /patients` returns 202 `{ outcome: "review", rule, candidateIds }` for review. No record is created or merged.

## Alternatives considered
- Extend `MatchResult` with an optional `review` flag: callers that forget the flag merge. Rejected as unsafe.
- Change `Matcher.findMatch` to the new union: edits `LegacyMatcher`, breaks AC17.
- Return `null` for review and let the app re-query: loses candidates and invites the same truthiness bug.
- Score-based matching with a threshold: harder to audit, and a threshold can merge twins. Rejected for a safety-critical flow.

## Consequences
- Good: a review result cannot be mistaken for a match by the type system; order-independent and auditable by rule id.
- Bad: two matcher interfaces to maintain until `LegacyMatcher` is retired. API clients must handle 202. Review cases have no queue yet, so a clerk cannot continue a review registration (spec Q1, Q2).
