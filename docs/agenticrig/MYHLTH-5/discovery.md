# MYHLTH-5 discovery notes: patient matching

Scope: what `POST /patients`, `LegacyMatcher` and the code already on this branch do today. Read-only; no design here. All data is synthetic.
Inputs: `specs/MYHLTH-5.md`, Jira comment 10003 (product-owner decisions PO-Q1 to PO-Q9, which win over the earlier draft). Nothing was run (no shell). Outcomes below are read from code unless marked "tested".

**Key finding for this re-run.** The branch already holds an implementation written against the *earlier* spec (commit `8ce8bb4`). It disagrees with comment 10003 in several places (section 6, "Drift"). The legacy behaviour (sections 1 to 3) has not changed and still holds.

## 1. Map

Main flow (registration), as it is on the branch now:

| Step | Where | What |
| --- | --- | --- |
| Process entry | `src/server.ts:10-13` | Uses `EnhancedMatcher` unless `MATCHER=legacy`; logger is `consoleLogger`; listens on `PORT` or 3000. |
| App factory | `src/app.ts:15-19` | `createApp({ patients, matcher, logger })`; wraps the matcher with `toDecisionMatcher` (`:16`); request-id middleware (`:18`); JSON limit 100kb (`:19`). |
| Request id | `src/http/requestId.ts:5-11` | Server-made UUID in `res.locals.requestId` and `X-Request-Id`; client value ignored. |
| Route | `src/app.ts:32` | `POST /patients` |
| Validation | `src/app.ts:34-38`, `src/domain/patient.ts:17-24` | zod `safeParse`; failure gives `422 { error: "validation", fields }` (paths only). |
| Decide | `src/app.ts:39` | `decider.decide(parsed.data, patients.all())` |
| matched | `src/app.ts:41-43` | `200 { outcome, rule, patient }`: the **whole** patient record. PO-Q2 wants `{ outcome, id, rule }`. |
| review | `src/app.ts:44-52` | `202 { outcome, rule, candidateIds }`. PO-Q2 wants `200 { outcome, candidates: [{ id, rule }] }`. |
| no_match | `src/app.ts:53-57` | Stores the record, `201 { outcome, rule, patient }` (whole record). PO-Q2 wants `{ outcome, id }`. |
| Fail closed | `src/app.ts:58-60`, `:65-71` | Unknown outcome throws; error handler returns generic 400/500 and logs only request id, status. |
| Matcher contract | `src/matching/matcher.ts:5-36` | `Matcher.findMatch` (legacy, `MatchResult | null`); `DecisionMatcher.decide` returning `matched | review | no_match`; `toDecisionMatcher` wraps a legacy hit as `matched`, a miss as `no_match` / `LEGACY_NO_MATCH` (`:33`). |
| Legacy matcher | `src/matching/legacyMatcher.ts:12-24` | R1 then R2, first hit wins via `Array.find`. |
| Legacy source | `legacy/registration_match.sql:5-48` | Stored procedure the TS file ports (line numbers carried from the earlier notes). |
| Enhanced matcher | `src/matching/enhancedMatcher.ts:38-88` | Current implementation; see Drift. |
| Helpers | `src/matching/similarity.ts:4-35` | `normalizeName`, `normalizePhone`, `editDistance`. |
| Logger | `src/observability/logger.ts:2-21` | Closed field set (request id, status, outcome, rule, candidate count). |
| Repository | `src/patients/repository.ts:11-41` | In-memory `Map`; `all()` copies per call (`:26`); ids from a counter (`:33-40`). |
| Other routes | `src/app.ts:21-29` | `GET /health`; `GET /patients/:id` returns the full record (404 `{ error: "not_found" }`). |

Edges not followed: `node_modules`, `tsconfig.json`, README, `release-notes.md`, the design document.

## 2. Existing rules

Legacy rules (unchanged since the earlier notes; `LegacyMatcher` and its SQL are untouched on the branch).

| # | Rule | Where | Confidence | Touched by this change? |
| --- | --- | --- | --- | --- |
| R1 | Family name (trim, upper-case) equal + birth date equal (exact string) + first letter of given name equal | `legacyMatcher.ts:14-17`; SQL `:19-26` | High | No (FR-9); new matcher sits beside it |
| R2 | Birth date + postal code (exact) + given name (trim, upper-case) equal; only if R1 found nothing | `legacyMatcher.ts:18-21`; SQL `:31-38` | High | No |
| R3 | First hit wins, no tie handling. TS uses `Array.find` in storage order; SQL uses `ROWNUM = 1` | `legacyMatcher.ts:14,18`; SQL `:24,37,48` | High | Yes: AC14 makes ties review in the new matcher |
| R4 | Sex and phone are never read by `LegacyMatcher` | `matcher.ts:3`; `legacyMatcher.ts:13-23` | High | Yes (core of the story) |
| R5 | Former family names ignored (Maria Lopez does not match Lopez-Reyes) | `legacyMatcher.ts:15`; tested `test/legacyMatcher.test.ts:28-30` | High | Now **out of scope** (PO-Q6, MYHLTH-6); AC27 pins "no match" |
| R6 | A family-name typo is matched by R2 only when postal code and given name are also exact; otherwise a duplicate is created | `legacyMatcher.ts:18-21` | Medium (derived) | Yes (AC5, AC6, AC21) |
| R7 | Birth date is an exact string; zod checks only the `YYYY-MM-DD` shape, so `2001-13-45` passes | `legacyMatcher.ts:15,19`; `patient.ts:20` | High | No, unless a person decides otherwise (question 7) |
| R8 | Defaults: `sex` defaults to `"unknown"`; names and postal code trimmed; `phone` optional, trimmed, max 20, no minimum, not normalised, so `""` is a valid phone | `patient.ts:18-23` | High | Yes (PO-Q1 "present") |
| R9 | Names 1-100 chars; postal code 3-10 | `patient.ts:18,19,22` | High | No |
| R10 | Legacy outcomes are only matched (200) and created (201) | was `app.ts:33`; now `app.ts:40-57` | High | Yes (PO-Q2 adds review as 200) |
| R11 | Validation errors list field paths only; no values | `app.ts:37`; tested `test/app.test.ts:41-47` | High | Kept (AC15) |
| R12 | A new record is stored with `formerFamilyNames: []` and whatever sex, postal code and phone were submitted | `app.ts:54` | High | No |
| R13 | Ids come from a counter starting at `seed.length + 1`, skipping existing ids | `repository.ts:17,33-40` | High | No |
| R14 | Request ids and a logger now exist on the branch; before this work there were none | `requestId.ts:5-11`; `logger.ts:15-21`; `app.ts:18,36` | High | Yes (AC22) |
| R15 | SQL trims the given name only in R2; R1 does not trim. The TS port trims in both | SQL `:23` vs `legacyMatcher.ts:4,15` | Medium | No |
| R16 | Matched and created responses return the full patient (birth date, phone, postal code) | `app.ts:43,56`; `GET /patients/:id` `app.ts:28` | High | Yes: PO-Q2 and PO-Q3 want ids and rule names only for matched, review, created. `GET /patients/:id` is not named; question 5 |
| R17 | Seed data: twins SYN-000001/2 (same phone 555-0101) and SYN-000008/9 (same phone 555-0108); every seed record has a phone and a known sex | `data/synthetic-patients.json:4-5,11-12` | High | Yes (fixtures, PO-Q9) |

## 3. Golden cases

Seed patients: `data/synthetic-patients.json:4-15`. "Legacy" = `LegacyMatcher` result. "Expected (PO)" = what comment 10003 and the spec require of the new matcher; it is a requirement, not current behaviour, except where stated. The first block pins legacy behaviour and is also asserted by `test/legacyParity.test.ts`.

**Legacy parity (pass before and after)**

| # | Input (given family, birth date, sex, postal, phone) | Legacy result | Source |
| --- | --- | --- | --- |
| G1 | jon " WHITFIELD", 1957-01-22, -, 00000 | SYN-000004 `R1_NAME_DOB_INITIAL` | tested `legacyMatcher.test.ts:10-14` |
| G2 | Priya Raman-Iyer, 1991-11-30, -, 60137 | SYN-000005 `R2_DOB_POSTAL_GIVEN` | tested `:16-20` |
| G3 | Zed Nobody, 2000-01-01, -, 99999 | null | tested `:22-24` |
| G4 | Maria Lopez, 1984-09-03, -, 60699 | null | tested `:28-30` |
| G5 | Daniela Kowalski, 2001-08-08, -, 60616 | SYN-000008 R1 (**wrong merge**) | tested `:32-35` |
| G6 | Aiden Okafor, 2019-04-12, male, 60601, 555-0101 | SYN-000001 R1 (**wrong merge**, first in order) | `legacyParity.test.ts:37` |
| G8 | Daniela Kowalski, 2001-08-08, female, 60616, 555-0108 | SYN-000008 (sex and phone ignored) | `legacyParity.test.ts:49` |
| G9 | Samuel Nguyn, 1972-06-15, male, 60201 | SYN-000006 via R2 | `legacyParity.test.ts:53` |
| G10 | Samuel Nguyn, 1972-06-15, male, 99999 | null | `legacyParity.test.ts:59` |
| G11 | Robert Chen, 1965-12-01, male, 60657, 555-0199 | SYN-000010 (phone conflict ignored) | `legacyParity.test.ts:63` |
| G13 | "  grace " "O'BRIEN ", 1948-02-29, female | SYN-000007 R1 | `legacyParity.test.ts:71` |

**Expected from the new matcher (requirements to pin)**

| # | Registration | Stored | Expected (PO) | Source |
| --- | --- | --- | --- | --- |
| E1 | Daniel Kowalski, 2001-08-08, male, 555-0108 | SYN-000008, SYN-000009 | 200 matched SYN-000008 | AC1, PO-Q1 |
| E2 | Daniela Kowalski, 2001-08-08, female, 555-0108 | same | matched SYN-000009 only | AC2 |
| E3 | Aiden Okafor, 2019-04-12, male, 555-0101 | SYN-000001, SYN-000002 | matched SYN-000002 only | AC3 |
| E4 | Daniel Kowalski, 2001-08-08, sex omitted, 555-0108 | twins | review (candidate set: question 1) | AC4 |
| E5 | Samuel Nguyn, 1972-06-15, male, 555-0106 | SYN-000006 | 200 review, SYN-000006 | AC5, PO-Q7 |
| E6 | Samuel Nguyn, 1972-06-16, male, 555-0106 | SYN-000006 | no match, 201 | AC6 |
| E7 | Robert Chen, 1965-12-01, male, 555-0199 | SYN-000010 | review (phone conflict) | AC8 |
| E8 | Robert Chen, 1965-12-01, male, no phone | SYN-000010 | review (missing phone) | AC9, PO-Q1 |
| E9 | Priya Raman, 1991-03-11, female, 555-0105 | SYN-000005 | no match, 201 | AC10 |
| E10 | Maria Lopez, 1984-09-03, female, 555-0103 | SYN-000003 | no match (former name out of scope) | AC27, PO-Q6 |
| E11 | Samual Nguyen, 1972-06-15, male, 555-0106 | SYN-000006 | no match, 201 | AC26 |
| E12 | Jonathan Whitfeld / Whitfielde | SYN-000004 | review | AC21 |
| E13 | Jonathan Whitfeeld | SYN-000004 | no match (distance 2) | AC21 |
| E14 | Jonathan Whitfeild (transposition) | SYN-000004 | no match as read by the spec, see question 3 | AC21, spec Q2 |
| E15 | Fiona Example, 1990-05-05, female, 555-0190 | TEST-000001 with no phone | review | AC24 |
| E16 | Henry Example, 1985-03-03, male, 555-0191 | TEST-000002 sex unknown | review | AC25 |
| E17 | Robert Chen, 1965-12-01, female, 555-0110 | SYN-000010 | review (proposed) | AC29 |
| E18 | "  grace " "O'BRIEN ", 1948-02-29, female, 555-0107 | SYN-000007 | matched | AC16 |

App-level (tested today, `test/app.test.ts`): create gives 201 and a `SYN-\d{6}` id (`:25-31`); an exact registration with **no phone** gives 200 matched SYN-000004 (`:33-39`), which **PO-Q1 now sends to review**; invalid body gives 422 with fields `birthDate, givenName, postalCode` and no echo (`:41-47`).

## 4. Contracts and consumers

| Consumer | Dependency | What this change could break |
| --- | --- | --- |
| HTTP clients of `POST /patients` (intake portal, not in this repo) | Today on the branch: 200 matched with whole record, 202 review, 201 with whole record | PO-Q2 changes all three bodies and makes review a 200. A client written to the 202 shape on the branch would break. No clients identified. |
| `src/app.ts:39-57` | Switch on `decision.outcome` | Must be rewritten to the PO-Q2 shapes. A review must never reach the matched branch; the switch plus the fail-closed default (`:58-60`) guards that. |
| `src/server.ts:10` | Picks the matcher by `MATCHER` env var | New matcher is the default (A4); `MATCHER=legacy` still gives the old behaviour, which merges twins. Production use of that switch is a risk. |
| `test/helpers.ts:11` | `startApp` defaults to `LegacyMatcher` | `app.test.ts` runs against legacy; its no-phone exact-match test (`:33-39`) would fail if the default became the new matcher. |
| `test/legacyMatcher.test.ts`, `test/legacyParity.test.ts` | `LegacyMatcher.findMatch` returns `{ patient, rule } | null` | AC17: must pass unedited. |
| `toDecisionMatcher` (`matcher.ts:27-36`) | Wraps legacy results as `matched` | Legacy still returns whole patients through this path; response shape must follow PO-Q2 for both matchers. |
| Legacy front-desk app / SQL procedure | `legacy/registration_match.sql` | Out of scope; read-only. No other callers found in this repo. |
| Seed data and `test/fixtures/golden-pairs.json` | Twins, siblings, typo pair | Any change to the seed file changes the golden labels; HIM lead checks labels in the pull request (PO-Q5). |

## 5. Test landscape

- Framework: `node:test` with `assert/strict`. `npm test` runs `node --import tsx --test test/*.test.ts`; type-check with `npm run typecheck`. The glob does not descend into `test/fixtures/`, so golden tests live under `test/`.
- Files: `app.test.ts` (6, legacy app), `legacyMatcher.test.ts` (5), `legacyParity.test.ts` (G1 to G14), `enhancedMatcher.test.ts` (about 60), `enhancedApp.test.ts` (18), `similarity.test.ts` (8), `goldenFixture.test.ts` (5), `goldenSet.test.ts` (6), helpers `helpers.ts`, `matchHelpers.ts`, `goldenSet.ts`.
- Golden set: `test/fixtures/golden-pairs.json`, about 49 labelled entries by a count of `label`/`mustMatch` keys (a rough count; confirm pair count). Loader `test/goldenSet.ts:17-39`.
- I did not run the suite; pass status is unverified.
- **Stale tests (written for the earlier spec) that PO decisions contradict:**
  - `enhancedApp.test.ts:52,75,87,97`: assert 202 and `candidateIds`.
  - `enhancedMatcher.test.ts:170-190` (AC7 former name matches), `:287` (former-name tie), `:196` (phone formats with spaces or dashes agree), `:200-215` (missing phone does not block a match), `:36`.
  - `similarity.test.ts:41`: a transposition counts as 1.
  - `goldenSet.test.ts:91-92`: says recall alone does not fail the build; PO-Q5 and AC19 require failure below 0.90.
  - `enhancedApp.test.ts:29-41`: assert the matched body holds a patient.
- Gaps that matter: no test that an unknown sex on a stored or registration record gives review at app level; no test for sex "other" (AC28); no test that `GET /patients/:id` and created bodies hide demographics; golden-set composition for recall (spec Q1) is not analysed.

## 6. Risks

### Drift between the branch and comment 10003

| # | Branch behaviour | Location | PO decision it breaks |
| --- | --- | --- | --- |
| D1 | Review returns **202** with `{ outcome, rule, candidateIds }` | `app.ts:52` | PO-Q2: `200 { outcome: "review", candidates: [{ id, rule }] }` |
| D2 | Matched returns `{ outcome, rule, patient }` and created returns `{ outcome, rule, patient }` (whole record) | `app.ts:43,56` | PO-Q2 and PO-Q3: ids and rule names only. Created has `{ outcome, id }`, no rule |
| D3 | **Missing phone on either side does not block a match**: phone conflict is checked only when both are present | `enhancedMatcher.ts:73-75` | PO-Q1: both phones present and equal, else review (AC9, AC24) |
| D4 | Former family names match (rule N2) and take part in ties | `enhancedMatcher.ts:51,78` | PO-Q6: out of scope (AC27); also `N2_FORMER_NAME_DOB_SEX` is in `RULE_IDS` (`:8`) |
| D5 | Phone is compared as digits only, so "555-0108" equals "5550108"; a digit-free value counts as missing | `similarity.ts:9-13` | Spec A2 (proposed): identical trimmed text; spec Q4 open |
| D6 | Transposition counts as distance 1, so Whitfeild is a review | `similarity.ts:15-35` | AC21 table says no match (spec Q2 proposes two edits) |
| D7 | A given-name typo with different sex can become a review candidate (distance-1 given name with unknown sex) | `enhancedMatcher.ts:57-64` | PO-Q7: typo tolerance on family name only; AC26 |
| D8 | "Differ" sex is dropped, not reviewed | `enhancedMatcher.ts:60` | AC29 (proposed): review. Spec Q8 |
| D9 | Stored phone `""` or digit-free counts as missing; registration `""` is valid input | `patient.ts:23`, `similarity.ts:12` | PO-Q1 "present"; question 4 |
| D10 | Recall below 0.90 does not fail any test | `goldenSet.test.ts:91-92` | PO-Q5 |
| D11 | `N4_PHONE_CONFLICT`, `N6`, `N7` rule names exist; no rule for a missing phone | `enhancedMatcher.ts:5-13` | AC13 fixed rule set needs a rule for missing phone (design decision) |

### Other risks

1. **Review reaching the matched path.** Highest risk. The decision union (`matcher.ts:17-20`) and the fail-closed default (`app.ts:58-60`) protect it; keep both when rewriting `app.ts`.
2. **No authentication** (PO-Q3, spec R1). Review and matched responses reveal that an id exists; anyone can probe by trial registrations. Recorded as a risk, not fixed here.
3. **Review volume with no queue** (PO-Q4, spec R2). Phone is missing or sex unknown for many real registrations; review cases are lost if the caller does not act. Registration clients that resubmit will keep getting review.
4. **Recall can be gamed** (spec R3). With review not counted as found, recall depends on how many same-person pairs have a phone and known sex. Question 2.
5. **`MATCHER=legacy` still deployable** (`server.ts:10`); it merges twins.
6. **`GET /patients/:id` returns the full record to anyone** (`app.ts:25-29`), so PO-Q3's "ids only" is moot for a caller who has an id. Out of scope; noted.
7. **Order dependence** in legacy (R3); the new matcher sorts ids (`enhancedMatcher.ts:68`) and tests shuffle orders (`goldenSet.test.ts:50-61`).
8. **Performance.** Matching is linear and `patients.all()` copies per request (`repository.ts:26`); edit distance is computed for every same-birth-date patient only (`enhancedMatcher.ts:46`). A p95 test exists (`enhancedMatcher.test.ts:362`), unrun.
9. **Logging.** The logger takes a closed field set (`logger.ts:2-8`), so patient fields cannot be passed. Rule names and candidate counts are logged; ids are not. Express's own default behaviour is replaced by the error handler (`app.ts:65-71`).
10. **Ownership.** No CODEOWNERS; the HIM lead checks golden labels (PO-Q5).
11. No instruction-like text found in the Jira item, comments or repository files.

## 7. For the subject-matter expert

1. AC4 and AC28: for "Daniel, sex unknown", should Daniela (a different given name) be listed as a review candidate? The rules and AC26 say no; AC4 says yes. (yes/no)
2. Should recall count a same-person pair sent to review as "found"? If not, pairs with a missing phone or unknown sex lower recall. Spec Q1. (yes/no)
3. Is a transposition (Whitfeild) two edits, so "no match"? Spec Q2. (yes/no)
4. Should an empty-string phone count as missing, and should "555-0108" equal "5550108"? Spec Q4 proposes identical trimmed text. (yes/no for each)
5. Should `GET /patients/:id` also stop returning the whole record? Out of scope unless you say so. (yes/no)
6. AC29: when name, birth date and phone are exact but both sexes are known and different, is review right? Spec Q8. (yes/no)
7. Should dates such as 2001-13-45 be rejected with 422? (yes/no)
8. Sex "other" on both sides: treated as known and equal, so it can match? Spec Q3. (yes/no)
9. Should the review candidates be sorted by id with no cap? Spec Q6. (yes/no)

Comments relied on: 10003 (all of Q1 to Q9).
