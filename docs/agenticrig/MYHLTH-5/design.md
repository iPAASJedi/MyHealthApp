# MYHLTH-5 design: enhanced patient matching with zero false merges

Spec: `specs/MYHLTH-5.md` (applies PO comment 10003, written PO-Q1 to PO-Q9). Discovery: `docs/agenticrig/MYHLTH-5/discovery.md`. ADRs (all Proposed): `docs/adr/0001-three-outcome-matching-decision.md` (updated), `docs/adr/0002-request-ids-and-phi-free-logging.md` (unchanged), `docs/adr/0003-complete-evidence-for-automatic-match.md` (new).

This revision updates the earlier design. Kept: the three-outcome `DecisionMatcher`, the exactly-one-survivor safety rule, request ids, the closed-field logger, `MATCHER=legacy` switch. Changed: phone and sex are now required evidence, review is 200, response bodies carry ids only, former names are out, transposition counts as two edits.

## 1. Context and constraints

`LegacyMatcher` merges twins and siblings (it never reads sex or phone) and misses family-name typos. The branch already holds a matcher written for the earlier spec; it drifts from PO-Q1, Q2, Q5, Q6, Q7 (discovery D1 to D11). We bring it in line.

Constraints:
- `LegacyMatcher`, its tests and `legacy/` stay unchanged (CLAUDE.md, AC17).
- A review result must not be expressible through `Matcher.findMatch` (discovery risk 1).
- No patient fields in logs; no echoed values in errors; ids and rule names only in matched, review and created bodies (NFR-2, NFR-3, PO-Q3). Synthetic data only.
- Express 5, zod, strict TypeScript, `.js` imports. No new dependencies.
- Rules touched: R3 (ties), R4 (sex, phone), R5 (former names, now out of scope), R6 (typos), R8 (phone "present"), R10 (review is 200), R14, R16 (response bodies). Kept: R11 (422 shape), R12, R13.

## 2. Approach

`EnhancedMatcher` implements `DecisionMatcher.decide` and returns `matched`, `review` or `no_match`. It looks only at patients with the same birth date and builds a set of **plausible candidates**. It returns `matched` only when the set has exactly one member and that member has complete evidence: same family name, same given name, same known sex, both phones present and equal. Any other non-empty set is `review`. An empty set is `no_match`. Ties are never broken. The app maps decisions to the PO-Q2 bodies.

**Alternatives considered**
- A `review` flag on `MatchResult`: callers that ignore it merge. Rejected.
- Change `Matcher` itself: edits `LegacyMatcher`, breaks AC17.
- A similarity score with a threshold: opaque, can merge twins.
- Keep digit-only phone comparison: spec A2 proposes identical trimmed text; looser equality could merge on a typo. Stricter is the safe direction (spec Q4 open).
- A review queue or store: out of scope (PO-Q4).

## 3. Components and contracts

### 3.1 `src/matching/similarity.ts` (modify, pure)
```ts
export function normalizeName(s: string): string;            // NFC, trim, collapse inner spaces, upper-case (unchanged)
export function normalizePhone(s: string | undefined): string | null; // trim only; undefined, "" or whitespace -> null; no digit stripping
export function editDistance(a: string, b: string): number;  // plain Levenshtein: insert, delete, replace = 1; a swap = 2
```

### 3.2 `src/matching/matcher.ts` (modify, additive only)
```ts
export interface ReviewCandidate { id: string; rule: RuleName }
export type MatchDecision =
  | { outcome: "matched"; rule: string; patient: Patient }       // patient stays internal; the app returns only its id
  | { outcome: "review"; rule: string; candidates: ReviewCandidate[] } // sorted by id, one or more
  | { outcome: "no_match"; rule: string };
export interface DecisionMatcher { decide(candidate: MatchCandidate, patients: Patient[]): MatchDecision }
export function toDecisionMatcher(m: Matcher | DecisionMatcher): DecisionMatcher; // legacy hit -> matched, miss -> no_match "LEGACY_NO_MATCH"
```
`RuleName` is `string`; the fixed set lives in `enhancedMatcher.ts`. `Matcher`, `MatchResult`, `MatchCandidate` unchanged. The field `candidateIds` is replaced by `candidates`.

### 3.3 `src/matching/enhancedMatcher.ts` (modify)
```ts
export const RULE_IDS = [
  "N0_NO_CANDIDATE",
  "N1_EXACT_NAME_DOB_SEX_PHONE", // matched
  "N3_PHONE_MISSING",            // review: phone absent on either side
  "N4_PHONE_CONFLICT",           // review: both present, different
  "N5_TIE",                      // review: two or more complete candidates
  "N6_SEX_UNRESOLVED",           // review: sex unknown on either side
  "N7_FAMILY_NAME_TYPO",         // review: family name one edit away
  "N8_SEX_DIFFERS",              // review: both sexes known and different
] as const;
export class EnhancedMatcher implements DecisionMatcher { decide(c, patients): MatchDecision }
```
N2 (former names) is removed. N3 is now used.

Algorithm (pure, no I/O, no mutation, independent of patient order):
1. Keep patients with `birthDate === c.birthDate` (exact string). Other birth dates are never candidates (AC6, AC10).
2. For each, compute:
   - family: `exact` (normalised equal), `typo` (distance exactly 1), else drop. Former names are ignored (AC27).
   - given: `exact`, `close` (distance 1), else drop.
   - sex: `equal` (both known, same), `differ` (both known, different), `unknown` (either is "unknown"). "other" is a known value (proposed, Q3).
3. Plausibility, evaluated in this order:
   - family `typo` needs given `exact` and sex not `differ`. Rule N7.
   - given `close` is allowed only with family `exact` and sex `unknown`, as a review-only widening so twins stay together (AC4; see Q7). With sex `equal` or `differ` it is dropped (AC26, AC2, AC3).
   - family `exact`, given `exact`: sex `differ` gives N8; sex `unknown` gives N6; sex `equal` is **complete** and gets its phone rule below.
4. Phone rule for a complete candidate: both phones present and equal gives `full`; both present and different gives N4; either missing gives N3.
5. Decide:

| Plausible set | Decision | Rule |
| --- | --- | --- |
| empty | `no_match` | N0 |
| one, complete, phone `full` | `matched` | N1 |
| one, anything else | `review` [candidate] | its own rule (N3, N4, N6, N7, N8) |
| two or more | `review`, all ids sorted | any candidate that alone would be `matched` gets N5; others keep their own rule |

The decision-level `rule` of a review is the rule of the first candidate by id. Two complete candidates therefore give N5 for both (AC14).

Safety invariant: `matched` needs exactly one plausible candidate in the whole birth-date pool. A same-sex or different-sex twin, a typo neighbour or a given-name neighbour with unknown sex all turn it into review. The Daniela registration (AC2) matches because Daniel is dropped (given `close`, sex `differ`).

### 3.4 `src/http/requestId.ts`, `src/observability/logger.ts` (modify only if needed)
Already on the branch and consistent with ADR 0002: server-made UUID in `res.locals.requestId` and `X-Request-Id`; `Logger.info(event, fields)` with the closed fields `requestId`, `status`, `outcome`, `rule`, `candidateCount`. No change of contract. They stay in the file plan so the build stage can adjust the outcome label set if the app needs it (for example `"review"` stays, status becomes 200).

### 3.5 `src/app.ts` (modify)
`POST /patients` after unchanged zod validation:

| Decision | Status | Body |
| --- | --- | --- |
| matched | 200 | `{ outcome: "matched", id, rule }` |
| review | 200 | `{ outcome: "review", candidates: [{ id, rule }] }` |
| no_match | 201 | `{ outcome: "created", id }` (record stored as today, R12) |
| unknown outcome | 500 | `{ error: "internal" }`, nothing created (fail closed) |
| invalid body | 422 | `{ error: "validation", fields }` (unchanged, no values, matcher not called) |

Review never reaches `patients.add`. The switch default throws, as today. `GET /patients/:id` is unchanged (discovery Q5, out of scope).

```yaml
/patients:
  post:
    responses:
      "200":
        description: matched, or review
        content:
          application/json:
            schema:
              oneOf:
                - { required: [outcome, id, rule], properties: { outcome: { enum: [matched] }, id: { type: string, pattern: "^(SYN|TEST)-" }, rule: { type: string } } }
                - required: [outcome, candidates]
                  properties:
                    outcome: { enum: [review] }
                    candidates: { type: array, minItems: 1, items: { required: [id, rule], additionalProperties: false, properties: { id: { type: string }, rule: { type: string } } } }
      "201": { description: created, schema: { required: [outcome, id], properties: { outcome: { enum: [created] } } } }
      "422": { description: validation, schema: { required: [error, fields] } }
```
Clients tell the two 200 bodies apart by `outcome`.

### 3.6 `src/server.ts` (modify)
No contract change. `MATCHER=legacy` still selects `LegacyMatcher`; default is `EnhancedMatcher`. Build stage confirms it still compiles with the renamed types.

### 3.7 Data changes
None. No schema, seed or migration. Seed patients already hold twin, sibling and typo cases; every seed record has a phone and known sex.

### 3.8 What the test stage will call
`new EnhancedMatcher().decide(candidate, patients)`; `RULE_IDS`; `normalizeName`, `normalizePhone`, `editDistance`; `toDecisionMatcher`; `createApp({ patients, matcher, logger })` and `startApp` from `test/helpers.ts`; `LegacyMatcher.findMatch` for recall comparison. Golden-set shape is the test stage's choice; it should hold 40 or more pairs with `SYN-`/`TEST-` ids, enough same-person pairs with a phone and known sex that recall of matched pairs reaches 0.90 (spec Q1, R3). Review counts as not found (spec A1, PO-Q5 as written). Stale tests listed in discovery section 5 must be rewritten by the test stage.

## 4. Acceptance criteria trace

| AC | Design element | Files | Test approach |
| --- | --- | --- | --- |
| AC1 | One complete candidate, phones equal: N1, 200 `{outcome,id,rule}` | enhancedMatcher.ts, app.ts | decide and POST; record count unchanged |
| AC2 | Daniel dropped (given close, sex differ); Daniela complete | enhancedMatcher.ts | decide Daniela female: matched SYN-000009 |
| AC3 | Ava dropped (given none); Aiden complete | enhancedMatcher.ts | decide Aiden: matched SYN-000002 |
| AC4 | Sex unknown: Daniel N6, Daniela given-close N6; two candidates | enhancedMatcher.ts | review with both ids (conflict Q7) |
| AC5 | Family typo, given exact, sex equal: N7 | enhancedMatcher.ts, similarity.ts | review SYN-000006, never matched |
| AC6 | Birth-date pool filter | enhancedMatcher.ts | no_match, no candidate |
| AC7 | Withdrawn in the spec (former family names, PO-Q6, MYHLTH-6); the id is kept unused. No design element: the matcher never reads `formerFamilyNames`, and AC27 pins the boundary | enhancedMatcher.ts | no test for AC7; the AC27 test covers the boundary |
| AC8 | Both phones present, different: N4 | enhancedMatcher.ts, similarity.ts | review SYN-000010 |
| AC9 | Registration phone null: N3 | enhancedMatcher.ts, similarity.ts | review; also `""` and spaces |
| AC10 | Birth-date filter, then create | enhancedMatcher.ts, app.ts | POST gives 201 `{outcome,id}` |
| AC11 | Empty set: N0, create | enhancedMatcher.ts, app.ts | POST gives 201 |
| AC12 | 200 review body `{outcome,candidates:[{id,rule}]}`; no add | app.ts, matcher.ts | POST; exact key set; count unchanged |
| AC13 | `RULE_IDS` fixed set; every decision and candidate rule in it | enhancedMatcher.ts | assert membership across golden set |
| AC14 | Two complete candidates: N5 for both | enhancedMatcher.ts | identical records, shuffled order |
| AC15 | zod before matcher; 422 body unchanged | app.ts | spy matcher not called; no values in body |
| AC16 | `normalizeName` trims and folds case | similarity.ts, enhancedMatcher.ts | Grace O'Brien variants matched |
| AC17 | No edits to legacy files; `matcher.ts` additive in shape | matcher.ts | existing legacy tests pass unedited |
| AC18 | Exactly-one-plausible invariant | enhancedMatcher.ts | golden test: false merges = 0, shuffled orders |
| AC19 | Both matchers through `toDecisionMatcher`; same figures | matcher.ts | test prints recall, review, no-match for both; fails below 0.90 |
| AC20 | The fixture `test/fixtures/golden-pairs.json` is written by the test stage and is not in this file plan. The build-side file is the matcher whose rules the pairs exercise (twins, siblings, typo) | enhancedMatcher.ts (fixture: test stage) | fixture holds the named pairs; ids `SYN-`/`TEST-` |
| AC21 | Plain Levenshtein, limit 1, review only (see Q-D1) | similarity.ts, enhancedMatcher.ts | outline test |
| AC22 | Closed-field logger, request id | logger.ts, requestId.ts, app.ts | capture sink; no names, dates, phones, `SYN-` ids |
| AC23 | Birth-date prefilter, linear scan | enhancedMatcher.ts | 1,000 patients, 200 calls, p95 under 50 ms |
| AC24 | Stored phone null: N3 | enhancedMatcher.ts, similarity.ts | review TEST-000001 |
| AC25 | Stored sex unknown: N6 | enhancedMatcher.ts | review TEST-000002 |
| AC26 | Given close with sex equal is dropped | enhancedMatcher.ts | no_match, 201 |
| AC27 | Former names not read | enhancedMatcher.ts | no_match for Maria Lopez |
| AC28 | Sex "other" is known: Daniel exact gets N8; Daniela dropped | enhancedMatcher.ts | proposed: review [SYN-000008] only; differs from AC28's "8 and 9" (Q3, Q7) |
| AC29 | Known different sex, rest exact: N8 | enhancedMatcher.ts | review SYN-000010, never matched |

## 5. Quality attributes

- **Security and privacy.** No new input path; zod unchanged. Matched, review and created bodies carry ids and rule names only. Review bodies reveal that an id exists (spec R1, no authentication, out of scope). Error bodies never echo input. Logger fields are a closed type; request ids are server-made. Matcher never logs.
- **Safety.** Exactly-one-plausible rule, no scoring, no tie-break, complete evidence required, ids sorted, no use of `Array.find`. The type union keeps review out of the matched path.
- **Failure modes.** Matcher throws: 500, nothing created, request id logged. Unknown outcome: 500. Malformed JSON: 400 without echo. In-memory repository, so no I/O faults.
- **Performance.** One string compare per patient; distance only for same-birth-date patients. Far below 50 ms at 1,000 patients. `patients.all()` copy left as is.
- **Observability.** One `registration.decided` line per POST: `requestId`, `status`, `outcome`, `rule`, `candidateCount`. Review volume by rule (N3, N6 expected to dominate, spec R2) is countable from logs.

## 6. File plan

| Path | Change | Reason | ACs |
| --- | --- | --- | --- |
| `src/matching/similarity.ts` | modify | trimmed-text phone, plain Levenshtein | AC5, AC8, AC9, AC16, AC21, AC24 |
| `src/matching/enhancedMatcher.ts` | modify | new rule set, complete-evidence rule, no former names, per-candidate rules | AC1 to AC6, AC8 to AC11, AC13, AC14, AC18, AC20, AC21 to AC29 |
| `src/matching/matcher.ts` | modify | `candidates` in review decision | AC12, AC13, AC17, AC19 |
| `src/http/requestId.ts` | modify | only if the build needs a change; contract unchanged | AC22 |
| `src/observability/logger.ts` | modify | only if the build needs a change; contract unchanged | AC22 |
| `src/app.ts` | modify | PO-Q2 bodies, review 200, ids only | AC1, AC10 to AC12, AC15, AC22 |
| `src/server.ts` | modify | keep `MATCHER` switch compiling with renamed types | AC17 |

Test stage owns (not in this plan): `test/enhancedMatcher.test.ts`, `test/enhancedApp.test.ts`, `test/similarity.test.ts`, `test/goldenSet.test.ts`, `test/goldenSet.ts`, `test/fixtures/golden-pairs.json`, `test/app.test.ts`, `test/helpers.ts`.

## 7. Delivery and rollback

Order: `similarity.ts`, `matcher.ts`, `enhancedMatcher.ts`, `app.ts`, then `server.ts`. Run typecheck after each. Switch: `MATCHER=legacy` restores legacy matching on restart, but it merges twins and returns the new id-only bodies; use it only as an emergency fallback. Compatibility: matched and created bodies shrink to ids (a client reading `patient` breaks; no clients in this repo, to be confirmed); review is 200, so clients must read `outcome`, not the status, to tell review from matched. Rollback: revert the commit or set `MATCHER=legacy`. The store is in memory, so no data fix.

## 8. Risks and open questions

Risks
- Clients that read the status only will treat a review 200 as a match. This is the PO-Q2 decision; the body must be checked. Mitigation: `outcome` is the first key and the review body has no `id`.
- Review volume rises (missing phone, unknown sex) and there is no queue (PO-Q4, spec R2).
- Recall of 0.90 depends on golden-set composition (spec R3); HIM lead checks labels (PO-Q5).
- No authentication (PO-Q3): ids can be probed. `GET /patients/:id` still returns full records.
- Strict phone text equality sends formatting differences to review (safe direction).

Open questions
- **Q-D1 (AC21 conflict).** "Whitfeeld" is one substitution from "Whitfield" (i to e), so it is distance 1 and the design returns review, not the table's "no match". "Whitfeild" is a swap, two edits, so no match as the table says. Replace the Whitfeeld row with a true two-edit name such as "Whitfelt", or state that it is intended.
- **Q-D2 (Q7 in spec; AC4 and AC28).** AC4 wants Daniela as a candidate for "Daniel, sex unknown". PO-Q7 says family name only. The design allows a one-edit given name only as a review candidate when sex is unknown; AC26 still holds. If a person rules it out, AC4's set becomes SYN-000008 only (one line in the matcher).
- **Q-D3 (AC28, spec Q3).** With sex "other" as known, the design returns review [SYN-000008] only, not "8 and 9". Confirm.
- **Q-D4.** Review `rule` per candidate and the decision-level rule (first candidate by id) are my proposal; PO-Q2 gives only the body shape.
- Spec Q1 (does recall count review as found; design assumes not), Q2, Q4, Q6, Q8 remain with the people named in the spec.
- Fixtures and stale tests are outside the build write scope; the test stage must update them.
