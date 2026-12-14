# MYHLTH-5 discovery notes: patient matching

Scope: what `POST /patients` and `LegacyMatcher` do today. Read-only; no design here. All data is synthetic.
Spec read: `specs/MYHLTH-5.md`. Nothing was run (no shell); legacy outputs below are derived by reading the code, except where marked "tested".

## 1. Map

Main flow (registration):

| Step | Where | What |
| --- | --- | --- |
| Process entry | `src/server.ts:6-9` | Loads `data/synthetic-patients.json`, builds the app with `new LegacyMatcher()` hard-coded, listens on `PORT` or 3000. Only `console.log` in `src/` (line 9, port only). |
| App factory | `src/app.ts:12` | `createApp({ patients, matcher })`; JSON body limit 100kb (`:14`). |
| Route | `src/app.ts:27` | `POST /patients` |
| Validation | `src/app.ts:28-31`, `src/domain/patient.ts:17-24` | zod `safeParse`; failure returns `422 { error: "validation", fields }` (paths only, no values). |
| Match | `src/app.ts:32` | `matcher.findMatch(parsed.data, patients.all())` |
| Matched | `src/app.ts:33` | `200 { outcome: "matched", rule, patient }`. Returns the **whole** patient record, including birth date and phone. |
| Create | `src/app.ts:34-35` | `patients.add({ ...parsed.data, formerFamilyNames: [] })`, then `201 { outcome: "created", patient }`. |
| Matcher contract | `src/matching/matcher.ts:3-14` | `findMatch(candidate, patients): MatchResult \| null`. `MatchResult = { patient, rule }`. No place for "review" or multiple candidates. |
| Legacy matcher | `src/matching/legacyMatcher.ts:12-24` | R1 then R2, first hit wins via `Array.find`. |
| Legacy source | `legacy/registration_match.sql:5-44` | Stored procedure the TS file ports. |
| Repository | `src/patients/repository.ts:11-41` | In-memory `Map`; `all()` copies to an array each call (`:25`), insertion order. `add()` builds `SYN-` ids from a counter (`:33-40`). |
| Other routes | `src/app.ts:16-24` | `GET /health`, `GET /patients/:id` (returns full patient, 404 `{ error: "not_found" }`). |

Edges not followed: `node_modules`, `tsconfig.json`, `.gitignore`, README.md (not needed for behaviour).

## 2. Existing rules

| # | Rule | Where | Confidence | Touched by this change? |
| --- | --- | --- | --- | --- |
| R1 | Legacy R1: family name (trim, upper-case) equal + birth date equal (exact string) + first letter of given name equal (after trim, upper-case) | `src/matching/legacyMatcher.ts:14-17`; SQL `:19-26` | High | Kept unchanged (FR-9); new matcher replaces it as default |
| R2 | Legacy R2: birth date equal + postal code equal (exact, no normalisation) + given name equal (trim, upper-case). Runs only if R1 found nothing | `legacyMatcher.ts:18-21`; SQL `:31-38` | High | Same |
| R3 | First hit wins; no tie handling. TS uses `Array.find` over seed order; SQL uses `ROWNUM = 1` (arbitrary). Result depends on storage order | `legacyMatcher.ts:14,18`; SQL `:24,37,48` | High | Yes (AC14 changes ties to review in the new matcher) |
| R4 | Sex and phone are never read by `LegacyMatcher`, although the candidate type carries them | `matcher.ts:3`; `legacyMatcher.ts:13-23` | High | Yes (core of the story) |
| R5 | Former family names are ignored (Maria Lopez does not match Lopez-Reyes) | `legacyMatcher.ts:15`; SQL `:46-47`; tested `test/legacyMatcher.test.ts:28-30` | High | Yes (AC7) |
| R6 | A family-name typo is only matched by R2 when postal code and given name are also exact; otherwise a duplicate is created | `legacyMatcher.ts:18-21` (derived, not tested) | Medium | Yes (AC5, AC6, AC21) |
| R7 | Birth date compared as an exact string; zod only checks the `YYYY-MM-DD` shape, so `2001-13-45` passes validation | `legacyMatcher.ts:15,19`; `patient.ts:20` | High | Possibly (validation unchanged unless spec says) |
| R8 | Request defaults: `sex` defaults to `"unknown"`; names and postal code trimmed; `phone` optional, trimmed, max 20, **no min length, not normalised**, so `""` is a valid phone | `patient.ts:18-23` | High | Yes (A3, A4) |
| R9 | Names: 1-100 chars after trim; postal code 3-10 chars | `patient.ts:18,19,22` | High | No |
| R10 | Outcomes today are only matched (200) and created (201); any non-null matcher result is treated as a match | `app.ts:33` | High | Yes (new 202 review, A7) |
| R11 | Validation errors list field paths only and never echo values | `app.ts:30`; tested `test/app.test.ts:41-47` | High | Kept (AC15) |
| R12 | A new record is stored with `formerFamilyNames: []`, with whatever sex, postal code and phone were submitted | `app.ts:34` | High | No |
| R13 | Ids come from a counter starting at `seed.length + 1`, skipping existing ids | `repository.ts:17,33-40` | High | No |
| R14 | No request ids, no logging middleware, no auth anywhere | `app.ts` (whole file), `server.ts:9` | High | Yes (AC22 needs request ids; see risks) |
| R15 | SQL trims the given name only in R2; R1 uses `SUBSTR(UPPER(given_name),1,1)` without `TRIM`. The TS port trims in both, so it is not exactly faithful for a leading-space given name | SQL `:23` vs `legacyMatcher.ts:4,15` | Medium (no such names in seed data) | Low |
| R16 | Matched response exposes the full patient (birth date, phone, postal code) | `app.ts:33` | High | Yes (NFR-3 covers only review and error bodies; see questions) |

## 3. Golden cases

Seed patients are in `data/synthetic-patients.json:4-15` (SYN-000001 to SYN-000012). Legacy results; "tested" means an existing test asserts it.

| # | Input (given family, birth date, sex, postal, phone) | LegacyMatcher result | Source |
| --- | --- | --- | --- |
| G1 | jon " WHITFIELD", 1957-01-22, -, 00000, - | SYN-000004, `R1_NAME_DOB_INITIAL` | tested `legacyMatcher.test.ts:10-14` |
| G2 | Priya Raman-Iyer, 1991-11-30, -, 60137 | SYN-000005, `R2_DOB_POSTAL_GIVEN` | tested `:16-20` |
| G3 | Zed Nobody, 2000-01-01, -, 99999 | null | tested `:22-24` |
| G4 | Maria Lopez, 1984-09-03, -, 60699 (former name) | null (duplicate would be created) | tested `:28-30` |
| G5 | Daniela Kowalski, 2001-08-08, -, 60616 | SYN-000008 (Daniel) R1: **wrong merge** | tested `:32-35` |
| G6 | Aiden Okafor, 2019-04-12, male, 60601, 555-0101 | SYN-000001 (Ava) R1: **wrong merge**, first in seed order | derived (`legacyMatcher.ts:14-17`, seed order) |
| G7 | Daniel Kowalski, 2001-08-08, male, 60616, 555-0108 | SYN-000008 R1 (correct, by order) | derived |
| G8 | Daniela Kowalski, 2001-08-08, female, 60616, 555-0108 | SYN-000008 R1: sex and phone ignored | derived (R4) |
| G9 | Samuel Nguyn, 1972-06-15, male, 60201 | SYN-000006 via R2 (typo caught only because postal and given name agree) | derived (R6) |
| G10 | Samuel Nguyn, 1972-06-15, male, 99999 | null (duplicate created) | derived (R6) |
| G11 | Robert Chen, 1965-12-01, male, 60657, phone 555-0199 (conflicts with 555-0110) | SYN-000010 R1: phone conflict ignored | derived (R4) |
| G12 | Priya Raman, 1991-03-11, female, 60137, 555-0105 | null: birth date differs, neither rule fires (matches AC10) | derived |
| G13 | "  grace " "O'BRIEN ", 1948-02-29, female | SYN-000007 R1 (case and spaces tolerated; leap-day string works) | derived |
| G14 | Jonathan Whitfeld, 1957-01-22, male, 60540 | SYN-000004 via R2 (postal and given name agree) | derived |

App-level (tested, `test/app.test.ts`): create returns 201 with `SYN-\d{6}` id (`:25-31`); exact match with trailing space and no phone returns 200 and SYN-000004 (`:33-39`); invalid body returns 422 with fields `birthDate, givenName, postalCode` and no echoed value (`:41-47`); health and GET by id (`:9-23`).

## 4. Contracts and consumers

| Consumer | Dependency | What this change could break |
| --- | --- | --- |
| `src/app.ts:33` | Treats any non-null `MatchResult` as a match, uses `.rule` and `.patient` | A review result that reuses `MatchResult` would be returned as a 200 match (the exact wrong-merge failure). The type change must be explicit. |
| `src/server.ts:7` | Constructs `LegacyMatcher` directly | A6 says the new matcher becomes the default; this wiring changes. |
| `test/helpers.ts:11` | Defaults `startApp` to `LegacyMatcher` | App tests would switch matcher or need an explicit one; `app.test.ts:25-39` stay valid under the proposed rules. |
| `test/legacyMatcher.test.ts` | `LegacyMatcher.findMatch` returns `{patient, rule} \| null` | AC17 needs these to pass unedited, so `LegacyMatcher` must still satisfy whatever `Matcher` becomes. |
| HTTP clients of `POST /patients` (intake portal, not in this repo) | 200 and 201 only, body shapes in `app.ts:33,35` | New 202 `review` status is a contract change; clients are not identified. |
| Legacy front-desk app / SQL procedure | `legacy/registration_match.sql` | Out of scope; read-only. No other callers found in this repo. |
| Seed data | `data/synthetic-patients.json` | Twins and siblings (SYN-000001/2, 8/9) are the fixtures for AC2-AC4; golden pairs belong in `test/fixtures/`. |

## 5. Test landscape

- Framework: `node:test` with `assert/strict`. Run `npm test` (`node --import tsx --test test/*.test.ts`, `package.json:13`); type-check `npm run typecheck`.
- Files: `test/app.test.ts` (6 route tests), `test/legacyMatcher.test.ts` (5 tests), `test/helpers.ts`.
- The glob `test/*.test.ts` does not descend into `test/fixtures/`; a golden-set test must live directly under `test/`.
- Not present: `test/fixtures/`, any golden set, log-capture test, performance test, malformed-JSON test.
- Gaps that matter: no test pins sex or phone being ignored by legacy (G6, G8, G11 are derived only); no Ava/Aiden test; nothing checks logging; no recall measurement. I did not run the suite, so its pass status is unverified.

## 6. Risks

1. **Review result reaching `app.ts:33`.** The truthiness check means a naive review result would be returned as "matched". Highest risk for a safety-critical story.
2. **Order dependence.** Legacy results depend on seed order (R3). The spec (A8) wants order independence; tests should shuffle patient order.
3. **Spec arithmetic conflict (AC21).** "Whitfeeld" is distance 1 from "Whitfield" (one substitution, i to e), not 2. Under the stated rule it would be review, not no match.
4. **AC4 versus A2.** AC4 expects Daniela (different given name) as a review candidate when sex is unknown, but A2 requires an exact given name.
5. **Logging and request ids (AC22).** No request-id mechanism and no logger (R14). Express's default error handler for malformed JSON (`app.ts:14`) is unconfigured and its output could include request fragments. Not verified; low confidence.
6. **PHI in the matched response (R16).** The 200 body returns the full record; NFR-3 does not cover it.
7. **Empty-string phone** passes validation (R8) and could count as "present".
8. **Performance.** `patients.all()` copies the array per request (`repository.ts:25`); matching is linear. Unmeasured.
9. **Ownership.** No CODEOWNERS or named owner for matching rules; the spec names HIM lead and clinical safety owner as approvers.
10. No instruction-like text found in the Jira item or repository files.

## 7. For the subject-matter expert

1. A8/AC14: when two patients both qualify, is "review listing both" always right, even if one is a former-name match and one a current-name match? (yes/no)
2. AC21: "Whitfeeld" is distance 1, so the table row "no match" contradicts the distance-1 rule. Keep limit 1 and replace the example with a true distance-2 name? (yes/no)
3. AC4: should Daniela (different given name) be a review candidate for "Daniel, sex unknown"? A2 says given name must be exact. (yes/no)
4. AC7: should a registration under a former family name (exact given name, birth date, sex) be an automatic match, as AC7 says? (yes/no)
5. AC16: does "punctuation variants" mean apostrophes and hyphens are ignored (O'Brien equals OBrien)? The spec's normalisation says trim and case-fold only. (yes/no)
6. A3: should an empty-string phone count as missing? (yes/no)
7. Is returning 202 without creating or holding any record acceptable to the HIM team (spec Q1/Q2)? (yes/no)
8. Should the 200 matched response return ids only, like the review response? (yes/no)
9. Should invalid calendar dates such as 2001-13-45 be rejected with 422? (yes/no)
10. Low priority: is the missing `TRIM` in the SQL R1 given-name comparison a known gap that the TS port should not copy? (yes/no)
