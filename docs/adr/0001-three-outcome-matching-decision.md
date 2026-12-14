# 1. Three-outcome matching decision with a fixed rule set

Status: Proposed
Date: 2026-12-14
Work item: MYHLTH-5

## Context
`Matcher.findMatch` returns `{ patient, rule } | null`. `src/app.ts` treats any non-null result as a match. A "review" result that reused this type would be returned as a match, which is the wrong-merge failure the story exists to remove (FR-2, FR-3, NFR-1). `LegacyMatcher` and its tests must stay unchanged (FR-9, AC17). Twins and siblings share family name, birth date, phone and postal code, so only sex and given name separate them (A5). Product-owner decisions (comment 10003) fix the response shapes (PO-Q2) and exclude former family names (PO-Q6).

## Decision
1. Keep `Matcher` and `LegacyMatcher` as they are. Add `DecisionMatcher.decide(candidate, patients): MatchDecision`, a union of `matched` (one patient), `review` (candidates, each `{ id, rule }`) and `no_match`, each with a `rule`. `EnhancedMatcher` implements only `DecisionMatcher`, so it cannot be passed to code that treats null as "create".
2. The app accepts either kind through `toDecisionMatcher`, which wraps a legacy result as `matched` or `no_match`.
3. A decision is `matched` only when exactly one patient with the same birth date is plausible and that patient has complete evidence (see ADR 0003). Every other non-empty plausible set is `review`. Ties are never broken. Rule names are a fixed set (design section 3.3).
4. Family-name tolerance is plain Levenshtein distance 1, review only, never `matched`. Former family names are not used (MYHLTH-6).
5. `POST /patients` returns `200 { outcome: "matched", id, rule }`, `200 { outcome: "review", candidates: [{ id, rule }] }` or `201 { outcome: "created", id }`. A review creates and merges nothing. Bodies carry ids and rule names only.

## Alternatives considered
- Extend `MatchResult` with an optional `review` flag: callers that forget the flag merge. Rejected as unsafe.
- Change `Matcher.findMatch` to the new union: edits `LegacyMatcher`, breaks AC17.
- Return `null` for review and re-query in the app: loses candidates and invites the same truthiness bug.
- Score-based matching with a threshold: harder to audit, and a threshold can merge twins.
- Return review as 202 (the earlier draft): overruled by PO-Q2.

## Consequences
- Good: the type system keeps review out of the matched path; decisions are order independent and auditable by rule name.
- Bad: two matcher interfaces until `LegacyMatcher` is retired. Review and matched are both 200, so clients must read `outcome`. Review cases have no queue (PO-Q4), so they are lost if the caller does not act.
