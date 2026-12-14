# MYHLTH-5 design: enhanced patient matching with zero false merges

Spec: `specs/MYHLTH-5.md`. Discovery: `docs/agenticrig/MYHLTH-5/discovery.md`. ADRs: `docs/adr/0001-three-outcome-matching-decision.md`, `docs/adr/0002-request-ids-and-phi-free-logging.md` (both Proposed).

## 1. Context and constraints

`LegacyMatcher` merges twins and siblings (sex and phone are never read) and misses family-name typos. We add a new matcher that auto-merges only on unambiguous evidence and sends everything uncertain to HIM review.

Constraints:
- `LegacyMatcher`, its tests and `legacy/` stay unchanged (CLAUDE.md, AC17).
- Existing `Matcher.findMatch` returns `MatchResult | null` and `app.ts:33` treats non-null as a match. A review result must not be expressible through it (discovery risk 1).
- No patient fields in logs; no echoed values in errors; synthetic data only (CLAUDE.md, NFR-2, NFR-3).
- Express 5, zod, TypeScript strict, ES modules with `.js` imports. No new dependencies.
- Rules touched: R3 (ties), R4 (sex and phone), R5 (former names), R6 (typos), R8 (sex default, phone), R10 (outcomes), R14 (request ids). Kept: R11 (422 shape), R12, R13.

## 2. Approach

Add `EnhancedMatcher` implementing a new `DecisionMatcher` interface (`decide`) that returns one of three outcomes. It filters to patients with the exact same birth date, classifies each by family name, given name and sex, and auto-matches only if exactly one patient survives and that patient is a strong match. The app wires the decision: 200 matched, 202 review, 201 created. The new matcher is the default in `server.ts`; `MATCHER=legacy` switches back.

**Alternatives considered**
- Add a `review` flag to `MatchResult`: callers that ignore it merge. Rejected.
- Change `Matcher` itself: edits `LegacyMatcher`, breaks AC17.
- Similarity score with a threshold: opaque, can merge twins.
- Fuzzy given names: out of scope (Q3); only exact or distance 1 given names are used, and only to widen review.
- A review queue or store: out of scope (Q1, Q7).

## 3. Components and contracts

### 3.1 `src/matching/similarity.ts` (new, pure functions)
```ts
export function normalizeName(s: string): string;   // NFC, trim, collapse inner whitespace, upper-case
export function normalizePhone(s: string | undefined): string | null; // digits only; "" or no digits -> null
export function editDistance(a: string, b: string): number; // Damerau-Levenshtein (adjacent transposition = 1)
```
Apostrophes and hyphens are kept (proposed; see Q-D3).

### 3.2 `src/matching/matcher.ts` (modify, additive only)
```ts
export type MatchDecision =
  | { outcome: "matched"; rule: string; patient: Patient }
  | { outcome: "review"; rule: string; candidateIds: string[] }   // sorted, 1 or more
  | { outcome: "no_match"; rule: string };
export interface DecisionMatcher { decide(candidate: MatchCandidate, patients: Patient[]): MatchDecision; }
export function toDecisionMatcher(m: Matcher | DecisionMatcher): DecisionMatcher; // prefers decide; wraps findMatch (non-null -> matched, null -> no_match "LEGACY_NO_MATCH")
```
`Matcher`, `MatchResult`, `MatchCandidate` unchanged.

### 3.3 `src/matching/enhancedMatcher.ts` (new)
```ts
export const RULE_IDS = [
  "N0_NO_CANDIDATE", "N1_EXACT_NAME_DOB_SEX", "N2_FORMER_NAME_DOB_SEX",
  "N4_PHONE_CONFLICT", "N5_TIE", "N6_SEX_UNRESOLVED", "N7_FAMILY_NAME_TYPO",
] as const;
export type RuleId = (typeof RULE_IDS)[number];
export class EnhancedMatcher implements DecisionMatcher { decide(c, patients): MatchDecision }
```
(N3 is intentionally unused; ids are not renumbered from the spec's example.)

Algorithm (pure, no I/O, no mutation, order independent):
1. Pool = patients with `birthDate === c.birthDate` (exact string). Empty pool: `no_match` N0.
2. For each pool patient compute:
   - family: `exact` (normalised current name, or any former name, equal), `typo` (current name distance 1), else none.
   - given: `exact`, `close` (distance 1), else none.
   - sex: `equal` (both not "unknown" and equal), `differ` (both not "unknown", unequal), `unknown` (either is "unknown").
3. Exclude the patient if family is none, given is none, or sex is `differ`. Also exclude if given is `close` and sex is `equal`, or if family is `typo` and given is `close`. Sex `differ` always excludes, so a different-sex twin is never listed (AC2).
4. Strong = family exact, given exact, sex equal. All other survivors are weak.
5. Decide:

| Survivors | Result | Rule |
| --- | --- | --- |
| none | `no_match` | N0 |
| exactly one, strong, phones conflict (both present, different) | `review` [id] | N4 |
| exactly one, strong, phone agrees or missing on either side | `matched` | N1 (current family name) or N2 (former name) |
| exactly one, weak, family typo | `review` [id] | N7 |
| exactly one, weak, otherwise (sex unknown) | `review` [id] | N6 |
| two or more, no strong, every sex is unknown | `review` all ids | N6 |
| two or more, otherwise | `review` all ids | N5 |

Safety invariant: `matched` requires exactly one survivor in the whole birth-date pool. Any other plausible person turns it into review.

### 3.4 `src/http/requestId.ts` and `src/observability/logger.ts` (new)
```ts
export function requestId(): RequestHandler; // sets res.locals.requestId = randomUUID(), header X-Request-Id; ignores client value
export interface LogFields { requestId: string; status?: number; outcome?: "matched"|"review"|"created"|"invalid"|"error"; rule?: string; candidateCount?: number }
export interface Logger { info(event: string, fields: LogFields): void }
export const consoleLogger: Logger; // one JSON line to stdout
```

### 3.5 `src/app.ts` (modify)
`AppDeps = { patients; matcher: Matcher | DecisionMatcher; logger?: Logger }` (existing callers still compile).
`POST /patients` after zod validation (unchanged 422 body):

| Decision | Status | Body |
| --- | --- | --- |
| matched | 200 | `{ outcome: "matched", rule, patient }` (unchanged shape) |
| review | 202 | `{ outcome: "review", rule, candidateIds }` only |
| no_match | 201 | `{ outcome: "created", rule, patient }` (new record, as today) |
| unknown outcome | 500 | `{ error: "internal" }`, nothing created (fail closed) |

Plus: JSON error handler (`400 { error: "bad_request" }`, `500 { error: "internal" }`), one `registration.decided` log line per request.

```yaml
# OpenAPI fragment
/patients:
  post:
    responses:
      "200": { description: matched, content: { application/json: { schema: { required: [outcome, rule, patient] } } } }
      "201": { description: created, schema: { required: [outcome, patient], optional: [rule] } }
      "202": { description: review, schema: { required: [outcome, rule, candidateIds], properties: { outcome: { enum: [review] }, candidateIds: { type: array, items: { type: string, pattern: "^(SYN|TEST)-" } } } } }
      "422": { description: validation, schema: { required: [error, fields] } }
```

### 3.6 `src/server.ts` (modify)
`MATCHER` env: `legacy` selects `LegacyMatcher`; anything else (default) selects `EnhancedMatcher`. Uses `consoleLogger`.

### 3.7 Data changes
None. No schema, seed or migration. Seed data already contains the twin and sibling fixtures.

### 3.8 What the test stage will call
`new EnhancedMatcher().decide(candidate, patients)`; `RULE_IDS`; `normalizeName`, `normalizePhone`, `editDistance`; `toDecisionMatcher`; `createApp({ patients, matcher, logger })` and `startApp` from `test/helpers.ts`; `LegacyMatcher.findMatch` for recall comparison. Suggested golden-set shape (test stage owns it): `{ id, label: "same"|"different", registration, existing: Patient[], targetId? }`, 40 or more entries, ids `SYN-`/`TEST-`. False merge = decision `matched` where label is `different`, or `matched` with an id other than `targetId`.

## 4. Acceptance criteria trace

| AC | Design element | Files | Test approach |
| --- | --- | --- | --- |
| AC1 | Strong single survivor, phone agrees: N1, 200 | enhancedMatcher.ts, app.ts | decide + POST, record count unchanged |
| AC2 | Sex `differ` excludes Daniel | enhancedMatcher.ts | decide on Daniela female: matched SYN-000009 |
| AC3 | Ava excluded (given none, sex differ) | enhancedMatcher.ts | decide on Aiden: matched SYN-000002 |
| AC4 | Unknown sex: Daniel exact, Daniela close, both weak: N6 review both | enhancedMatcher.ts | candidateIds equal both ids |
| AC5 | Family typo distance 1: N7 review | enhancedMatcher.ts, similarity.ts | decide, never matched |
| AC6 | Birth date pool filter | enhancedMatcher.ts | no_match |
| AC7 | Former-name exact: N2 matched | enhancedMatcher.ts | decide Maria Lopez |
| AC8 | Phone conflict on strong: N4 review | enhancedMatcher.ts, similarity.ts | decide, phone 555-0199 |
| AC9 | Missing phone is neutral | enhancedMatcher.ts, similarity.ts | decide, no phone, and empty string |
| AC10 | Birth date pool filter, then created | enhancedMatcher.ts, app.ts | POST gives 201 |
| AC11 | N0 then create | enhancedMatcher.ts, app.ts | POST gives 201 |
| AC12 | 202 body with ids and rule only; no add | app.ts | POST, body keys, count unchanged |
| AC13 | `RULE_IDS` fixed set | enhancedMatcher.ts | every decision rule in set |
| AC14 | Two or more survivors: N5 | enhancedMatcher.ts | two identical records, shuffled order |
| AC15 | Existing zod path; matcher after validation | app.ts | spy matcher not called, no values in body |
| AC16 | `normalizeName` | similarity.ts, enhancedMatcher.ts | Grace O'Brien with spaces and case |
| AC17 | No edits to legacy files | matcher.ts (additive only) | existing suite passes |
| AC18 | Matcher invariants | enhancedMatcher.ts | golden test, false merges = 0 |
| AC19 | Same decision data for both matchers via `toDecisionMatcher` | matcher.ts | test prints recall, review, missed for both |
| AC20 | Test-stage fixture | none (test files) | fixture contains the named pairs |
| AC21 | `editDistance` limit 1 | similarity.ts, enhancedMatcher.ts | outline test; see conflict Q-D1 |
| AC22 | Logger with closed fields, request id | logger.ts, requestId.ts, app.ts | capture sink, assert no field values and no `SYN-` |
| AC23 | Birth-date prefilter, linear scan | enhancedMatcher.ts | 1,000 patients, 200 calls, p95 under 50 ms |

## 5. Quality attributes

- **Security and privacy.** Zod validation unchanged, so no new input path; the matcher only reads typed values. The review body has ids only. Logger fields are a closed type, with no names, dates, phones or patient ids. Request ids are server-generated. Error bodies never echo input. The 200 body still returns the full record (existing behaviour; Q-D4).
- **Safety.** Exactly-one-survivor rule, sex `differ` exclusion, no tie-breaking, no score. Order independence by sorting ids and not using `find`.
- **Failure modes.** Matcher throws: 500, nothing created, request id logged. Unknown outcome: 500, fail closed. Malformed JSON: 400 without echo. Repository is in memory, so no I/O failures.
- **Performance.** Prefilter on one string comparison per patient; distance only runs on same-birth-date patients. Expected well under 1 ms at 1,000 patients; `patients.all()` copy is left as is.
- **Observability.** One line per POST: `requestId`, `status`, `outcome`, `rule`, `candidateCount`. Review rate by rule can be counted from logs.

## 6. File plan

| Path | Change | Reason | ACs |
| --- | --- | --- | --- |
| `src/matching/similarity.ts` | create | name and phone normalisation, edit distance | AC5, AC8, AC9, AC16, AC21 |
| `src/matching/enhancedMatcher.ts` | create | new matcher, rule ids | AC1 to AC14, AC16, AC18, AC21, AC23 |
| `src/matching/matcher.ts` | modify | add `MatchDecision`, `DecisionMatcher`, `toDecisionMatcher` | AC12, AC13, AC17, AC19 |
| `src/http/requestId.ts` | create | request id middleware | AC22 |
| `src/observability/logger.ts` | create | closed-field logger | AC22 |
| `src/app.ts` | modify | decision wiring, 202, error handler, logging | AC1, AC10 to AC12, AC15, AC22 |
| `src/server.ts` | modify | default to new matcher, `MATCHER` switch | AC17 (legacy kept), A6 |

Test stage creates (not in this plan): `test/enhancedMatcher.test.ts`, `test/similarity.test.ts`, `test/goldenSet.test.ts`, `test/fixtures/golden-pairs.json`, additions to `test/app.test.ts`.

## 7. Delivery and rollback

Order: similarity, matcher types, enhanced matcher, logger and request id, app, server. Each step compiles alone; the app change comes last so existing tests keep passing throughout. Switch: `MATCHER=legacy` restores legacy matching without a deploy of code (a config restart). Compatibility: 200 and 201 shapes only gain `rule`; 202 is new, so clients must handle it before the default flips. Rollback: set `MATCHER=legacy` or revert the commit. The repository is in memory and records created meanwhile follow the same shape, so no data fix is needed.

## 8. Risks and open questions

Risks
- Review dead end: a 202 creates no record and the clerk cannot continue (Q1, Q2). Resubmitting gives the same 202.
- Distance 1 on very short family names produces more review cases.
- Clients unknown to this repo may treat 202 as success.
- Strict normalisation (no punctuation stripping) may push O'Brien/OBrien to no match, which can create a duplicate (safe direction).

Open questions
- **Q-D1 (conflict).** AC21 lists "Whitfeeld" as distance 2, but it is distance 1 from "Whitfield" (one substitution), same as AC5's rule. The design uses limit 1. Replace the row with a true distance-2 name such as "Whitfelt".
- **Q-D2.** AC4 expects Daniela as a candidate for "Daniel, sex unknown", while A2 wants exact given names. The design allows given-name distance 1 as a review-only candidate. Confirm.
- **Q-D3.** Should apostrophes and hyphens be ignored (AC16 says "punctuation")? Proposed: no.
- **Q-D4.** Should the 200 body return ids only? Proposed: no change in this item.
- Spec Q1, Q2, Q4, Q6, Q7, Q9 remain open for the people named in the spec.
- The golden set fixture and test files are outside the build write scope; the test stage must create them.
