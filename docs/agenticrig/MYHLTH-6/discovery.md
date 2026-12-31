# MYHLTH-6 discovery: former family names during registration

All data below is synthetic. Spec: `specs/MYHLTH-6.md`. Skill used: legacy-characterization.

**Conclusion first.** `EnhancedMatcher` (the server default) already matches a former family name. `LegacyMatcher` does not, and it is the matcher that `test/helpers.ts` and `MATCHER=legacy` use. The duplicate in the Jira story only happens on the legacy path. No test sends a former-name registration through `POST /patients`.

## 1. Map

| Step | Where | Notes |
| --- | --- | --- |
| Process entry | `src/server.ts:10` | `MATCHER=legacy` gives `LegacyMatcher`; anything else gives `EnhancedMatcher`. Logger is `consoleLogger` (`:11`). |
| Route | `src/app.ts:32` `POST /patients` | Request id middleware at `:18`; JSON limit 100kb at `:19`. |
| Validation | `src/app.ts:34-38`, `src/domain/patient.ts:17-24` | zod; 422 `{error:"validation", fields}` with paths only. `sex` defaults to `"unknown"` (`patient.ts:21`). |
| Matcher adapter | `src/app.ts:16`, `src/matching/matcher.ts:27-36` | A matcher with only `findMatch` is wrapped: hit gives `matched`, miss gives `no_match` with rule `LEGACY_NO_MATCH`. |
| Legacy matcher | `src/matching/legacyMatcher.ts:13-23` | R1, then R2. Port of `legacy/registration_match.sql:17-43`. |
| Enhanced matcher | `src/matching/enhancedMatcher.ts:39-87` | Pure, order independent. Former-name branch at `:51`, rule choice at `:78`. |
| Normalisation | `src/matching/similarity.ts:4,9,16` | `normalizeName` (NFC, trim, collapse spaces, upper). `normalizePhone` (digits only). `editDistance` (Damerau-Levenshtein). |
| Outcomes | `src/app.ts:41-57` | matched 200, review 202, no_match creates 201. `formerFamilyNames: []` on create (`:54`). |
| Audit log | `src/app.ts:42,45-51,55`, `src/observability/logger.ts:2-8` | Closed field set: `requestId, status, outcome, rule, candidateCount`. Event `registration.decided`. |
| Data | `src/patients/repository.ts:11-41`, `data/synthetic-patients.json:6` | In memory. SYN-000003 has `formerFamilyNames: ["Lopez"]`. |

Main flow (enhanced): `server.ts:10` → `app.ts:32` → `RegistrationRequest.safeParse` (`:34`) → `decider.decide(parsed.data, patients.all())` (`:39`) → `enhancedMatcher.ts:39` → response and log (`:41-57`).

Edges not followed: `src/http/requestId.ts` (only its use at `app.ts:18`); `test/similarity.test.ts` and `test/goldenFixture.test.ts` (not read); the performance test at `test/enhancedMatcher.test.ts:362`.

## 2. Existing rules

| # | Rule | Where | Confidence | Touched by this change |
| --- | --- | --- | --- | --- |
| R1 | Legacy R1: trimmed, upper-cased family name equal, birth date string-equal, first letter of given name equal. First match in array order wins (`find`). | `legacyMatcher.ts:14-17`; SQL `:19-26` | High | Yes (new rule goes beside it; order relative to R1/R2 is unspecified) |
| R2 | Legacy R2: same birth date, same postal code (exact, not trimmed), same trimmed given name. First match wins. | `legacyMatcher.ts:18-21`; SQL `:32-38` | High | Yes (a former-name hit with a different postal code is only caught by a new rule; with the same postal code R2 already matches) |
| R3 | Legacy ignores `formerFamilyNames`, sex and phone. | `legacyMatcher.ts:13-23`; SQL `:46-50` | High | Yes (this is the gap) |
| R4 | Legacy "first match" is arbitrary with several qualifiers (twins, same-initial). Recorded as a known weakness, "never fixed". | SQL `:48`; `legacyParity.test.ts:33-47` | High | Yes (a new former-name rule would inherit it unless it counts candidates) |
| R5 | Legacy postal code is compared exactly with no normalisation. | `legacyMatcher.ts:19` | High | Neighbour |
| R6 | Legacy given-name compare in R1 uses `norm(x)[0]`. An empty string would give `undefined`; zod's `min(1)` after trim prevents this over HTTP, but direct callers are not guarded. | `legacyMatcher.ts:15`; `patient.ts:18` | Medium | Neighbour |
| R7 | Enhanced: birth date must be string-equal, or the patient is skipped. | `enhancedMatcher.ts:46` | High | Yes |
| R8 | Enhanced: family name is `current`, else `former` (any entry of `formerFamilyNames` equal after `normalizeName`), else `typo` (distance exactly 1 to the **current** name only). Former names get no typo tolerance. | `enhancedMatcher.ts:48-52` | High | Yes (AC9, AC10) |
| R9 | Enhanced: given name must be exact or distance 1. Distance 1 with equal sex is dropped. Typo family plus inexact given is dropped. | `enhancedMatcher.ts:55-62` | High | Yes (AC6 "Mario") |
| R10 | Enhanced: sex `differ` removes the patient. `unknown` on either side is `unknown`, not `differ`. | `enhancedMatcher.ts:28-31,59-60` | High | Yes (AC6 male case) |
| R11 | Enhanced: "strong" means non-typo family, exact given, sex equal. Strong needs sex equal, so a registration with sex `unknown` (the zod default) is never auto-matched. | `enhancedMatcher.ts:64` | High | Yes (a former-name registration without `sex` goes to review N6, not N2) |
| R12 | Enhanced: exactly one survivor and strong: phone conflict (both present and digits differ) gives review `N4_PHONE_CONFLICT`; otherwise matched with `N1` for current or `N2` for former. | `enhancedMatcher.ts:70-80` | High | Yes (AC2, AC7) |
| R13 | Enhanced: one survivor, not strong: review `N7` if typo, else `N6`. | `enhancedMatcher.ts:82` | High | Yes |
| R14 | Enhanced: two or more survivors: review `N6` if all are non-strong with unknown sex, else `N5_TIE`. Candidate ids are sorted. Current-vs-former collision gives N5 (AC8). | `enhancedMatcher.ts:68,85-86` | High | Yes |
| R15 | Enhanced `N3` is skipped in `RULE_IDS` (N0,N1,N2,N4..N7). | `enhancedMatcher.ts:5-13` | Medium (looks deliberate, no comment) | Neighbour (SME Q3) |
| R16 | Wrapped legacy misses report rule `LEGACY_NO_MATCH`, and the response says `created`. | `matcher.ts:33`; `app.ts:53-57` | High | Yes (AC4 changes only the hit side) |
| R17 | Review and 422 responses never include patient data. Logs carry only closed-set fields. Review logs `candidateCount`, not ids. | `app.ts:36,45-52`; `logger.ts:2-8` | High | Yes (AC3) |
| R18 | New records always get `formerFamilyNames: []`. | `app.ts:54` | High | Out of scope |
| R19 | New ids are `SYN-` plus a counter from `seed.length+1`, skipping existing ids. | `repository.ts:35-36` | High | Neighbour (AC1 checks count) |
| R20 | `phone` max 20 chars, optional. `postalCode` 3 to 10 chars is required. | `patient.ts:22-23` | High | Neighbour (AC13 payloads still need `postalCode`) |

## 3. Golden cases

Sources are tests that exist today. "Now" is the current result; "After" is what the spec asks for.

| # | Input (matcher) | Now | After (spec) | Source |
| --- | --- | --- | --- | --- |
| GC1 | Legacy: Maria Lopez, 1984-09-03, postal 60699 | `null` | SYN-000003, new rule (proposed `R3_FORMER_NAME_DOB_GIVEN`) | `legacyMatcher.test.ts:28-30`; `legacyParity.test.ts:29-31` (G4). AC4, AC5 |
| GC2 | Legacy: jon / " WHITFIELD" / 1957-01-22 / postal 00000 | SYN-000004, `R1_NAME_DOB_INITIAL` | Unchanged | `legacyMatcher.test.ts:10-14`; parity G1 |
| GC3 | Legacy: Priya Raman-Iyer / 1991-11-30 / 60137 | SYN-000005, `R2_DOB_POSTAL_GIVEN` | Unchanged | `legacyMatcher.test.ts:16-20`; G2 |
| GC4 | Legacy: Zed Nobody | `null` | Unchanged | `legacyMatcher.test.ts:22-24`; G3 |
| GC5 | Legacy: Daniela Kowalski / 2001-08-08 / 60616 | SYN-000008 (twin weakness) | Unchanged | `legacyMatcher.test.ts:32-35`; G5, G8 |
| GC6 | Legacy: Aiden Okafor / 2019-04-12 | SYN-000001 by R1 | Unchanged | G6 |
| GC7 | Legacy: Samuel Nguyn, postal 60201 or 99999 | SYN-000006 by R2, or `null` | Unchanged | G9, G10 |
| GC8 | Legacy: Priya Raman with a different birth date | `null` | Unchanged | G12 |
| GC9 | Legacy: "  grace " / "O'BRIEN " / 1948-02-29 | SYN-000007 | Unchanged (the new rule must not change the order of an existing hit) | G13 |
| GC10 | Enhanced: Maria Lopez / 1984-09-03 / female / 555-0103 | matched SYN-000003, `N2_FORMER_NAME_DOB_SEX` | Same | `enhancedMatcher.test.ts:170-172` |
| GC11 | Enhanced: Maria Lopez-Reyes (same data) | matched, `N1_EXACT_NAME_DOB_SEX` | Same | `enhancedMatcher.test.ts:174-176` |
| GC12 | Enhanced: Maria Lopez, birth 1984-09-04 | no_match `N0` | Same (AC6) | `enhancedMatcher.test.ts:178-180` |
| GC13 | Enhanced: Maria Lopez, sex male | not matched | Same (AC6) | `enhancedMatcher.test.ts:182-185` |
| GC14 | Enhanced: Maria Lopes (typo of former name) | no_match `N0` | Same (AC10) | `enhancedMatcher.test.ts:187-189` |
| GC15 | Enhanced: Nora Hale vs TEST-000201 (current Hale) and TEST-000202 (former Hale), any order | review `N5_TIE`, ids sorted | Same (AC8) | `enhancedMatcher.test.ts:287-295` |
| GC16 | Enhanced: Robert Chen with phone 555-0199 | review `N4_PHONE_CONFLICT` | Same pattern for AC7 on SYN-000003 (no test today) | `enhancedMatcher.test.ts:192-194` |
| GC17 | Enhanced: Mario Lopez, 1984-09-03, female (AC6 given-name row) | Not tested. By the code: distance 1 to Maria, sex equal, so dropped (`:57-61`) and `N0` | `N0` | Derived from `enhancedMatcher.ts:55-61`, medium confidence |
| GC18 | Enhanced: "  maria " / " LOPEZ " (AC9) | Not tested. By the code: `normalizeName` trims and upper-cases, so `N2` | `N2` | Derived from `enhancedMatcher.ts:40-41,51`, high confidence |
| GC19 | Enhanced: Samuel Lopez, 1972-06-15, male (AC11) | Not tested. By the code: no family match, so `N0`, created | created | Derived from `enhancedMatcher.ts:50-53`, high confidence |
| GC20 | Golden set, former-name pairs: "Lopez", "Kelly", "Hale" (`same`, `mustMatch`); "Maria Lopez male" and "Grace Kelly wrong birth date" (`different`) | Zero false merges on enhanced | Same | `golden-pairs.json:30,35,49,68,73`; `goldenSet.test.ts:45-72` |
| GC21 | Golden set on legacy: `Daniela vs Daniel only` and `Aiden vs Ava only` are false merges | Legacy has known false merges | Must stay true (`goldenSet.test.ts:95-99`) | `goldenSet.test.ts:95-99` |

Note on GC20: the golden "same" Lopez pair uses postal 60699 and Kelly uses 60302. For legacy, Kelly's postal code matches SYN-000007, so R2 already hits it. Lopez's postal differs (60614 vs 60699), so only a new rule can hit it (`golden-pairs.json:30,35`, `synthetic-patients.json:6,10`).

## 4. Contracts and consumers

| Consumer or contract | Depends on | What this change could break |
| --- | --- | --- |
| API clients of `POST /patients` | Status codes 200/201/202/422, body fields `outcome`, `rule`, `patient`, `candidateIds`, `fields` (`app.ts:36-56`) | Rule ids are audit values (spec A3). Renaming or reusing `N1`/`N2` breaks audit queries. A legacy former-name hit would now be a 200 (was 201 plus a duplicate). |
| Audit log readers and the HIM team | `registration.decided` with `requestId, status, outcome, rule` (`app.ts:42-55`, `logger.ts:2-8`) | `LogFields` is a closed type. Adding a field there is a contract change. AC3 needs no new fields. |
| Deployments with `MATCHER=legacy` | `server.ts:10` | They are the ones who see the duplicate today. A legacy change alters their behaviour. Their rule text becomes `R3_...` or whatever is chosen. |
| `test/helpers.ts` `startApp` | Defaults to `LegacyMatcher` (`helpers.ts:11`) | `app.test.ts:25-45` and any test using the default run the legacy matcher. Check that none posts "Lopez" for SYN-000003 (not seen in `grep` results, which show no such post). |
| `toDecisionMatcher` wrapper | Legacy hit shape `{patient, rule}` (`matcher.ts:30-34`) | A new legacy rule id flows through to the response with no code change. A legacy former-name hit can never be a review (Q3 in the spec). |
| Golden set tests | `goldenSet.test.ts:81-99` | The legacy report counts change when legacy gains the Lopez hit. `n.falseMerges <= l.falseMerges` (`:92`) still holds. Legacy "missed" falls by 1. |
| `legacy/registration_match.sql` | Described as read-only reference (CLAUDE.md) | The SQL says "Do not change behaviour without a spec" (`:3`) and lists the former-name gap as known behaviour (`:47`). The port will diverge from the SQL. The SQL cannot be edited, so the divergence needs a note somewhere. |
| `specs/MYHLTH-5.md` AC27 | Says former name means no match (`:275-282`) | Conflicts with `enhancedMatcher.test.ts:170-172`. Outside this stage's write access (spec Q4). |

## 5. Test landscape

- Framework: `node:test` with `assert/strict`. Run `npm test`; type-check `npm run typecheck` (CLAUDE.md).
- Location: `test/*.test.ts`; fixtures in `test/fixtures/golden-pairs.json`; helpers in `test/helpers.ts`, `test/matchHelpers.ts`, `test/goldenSet.ts`.
- Coverage of this area:

| Area | Tests | Covers |
| --- | --- | --- |
| Legacy matcher | `legacyMatcher.test.ts` (5), `legacyParity.test.ts` (G1-G14) | R1, R2, null, twins, former-name null (to be changed) |
| Enhanced matcher | `enhancedMatcher.test.ts` | N1, N2, N4, N5 with a former-name tie, typo of former name, birth date and sex differences, order independence |
| HTTP, enhanced | `enhancedApp.test.ts` (starts at `:14` with `EnhancedMatcher`) | 200/201/202/422, log contents (AC22 at `:211`) |
| HTTP, legacy | `app.test.ts` | Health, get, create, exact match, 422 |
| Golden set | `goldenSet.test.ts`, `goldenFixture.test.ts` | Zero false merges, order independence, `mustMatch` |

- Gaps that matter:
  1. No test posts a former-name registration to `POST /patients` (AC1, AC2, AC3, AC9, AC13 over HTTP).
  2. No test for a former-name phone conflict (AC7) or for AC9 padding and case on a former name.
  3. No test for "Mario" (AC6 given-name row) or a no-former-name patient (AC11).
  4. Tests labelled "AC7", "AC8", "AC14" in `enhancedMatcher.test.ts` use MYHLTH-5 ids. Spec MYHLTH-6 reuses numbers for different things; names could mislead reviewers.
  5. Nothing asserts `AC14`'s "no test asserts SYN-000003 is not matched under Lopez" over the whole suite. Today the only such assertions are the two legacy tests above (the enhanced tests assert the opposite). The stale text is in the MYHLTH-5 spec, not a test.
  6. No test that two legacy hits (R1 vs the new rule) pick a deterministic order.

## 6. Risks

| Risk | Evidence | Why it matters |
| --- | --- | --- |
| Legacy "first match wins" with a new former-name rule could merge the wrong person. A former-name rule on legacy ignores sex, phone and uniqueness. | `legacyMatcher.ts:14-21`; SQL `:48-50` | Patient safety. A woman's former name may equal another patient's current name, and legacy cannot send that to review. The spec proposes birth date + exact given name (spec Q2). |
| `CLAUDE.md` says keep `LegacyMatcher` unchanged unless the spec explicitly replaces it. The spec only proposes the change (A5, Q1, Q2, Q3), so the instruction to change it is not settled. | `CLAUDE.md` rules; `specs/MYHLTH-6.md:180-182` | Changing it without an answer to Q1 may break a repository rule. |
| The Jira description may be stale: the default server already matches. | `server.ts:10`; `enhancedMatcher.ts:51,78` | Work could be done twice, or the wrong matcher changed. |
| Sex defaults to `"unknown"` and an unknown-sex registration never auto-matches. A returning patient who omits `sex` under the former name gets review N6 and no match, not N2. | `patient.ts:21`; `enhancedMatcher.ts:64,82` | AC1/AC2 examples all supply sex. Behaviour when it is omitted is review. |
| One `formerFamilyNames` entry shared by two patients with the same birth date gives a tie review. A name that is a former name of one patient and the current name of another also does. | `enhancedMatcher.ts:85-86` | Intended (AC8), but it means review volume may grow for common surnames. |
| Rule id stability: `N1`/`N2` are used by tests and audit; legacy rule ids (`R1`, `R2`, `LEGACY_NO_MATCH`) use a different scheme. | `enhancedMatcher.ts:5-13`; `legacyMatcher.ts:17,21`; `matcher.ts:33` | A new legacy id must not collide. `RULE_IDS` covers enhanced ids only and is asserted exactly (`enhancedMatcher.test.ts:250-253`), so do not add legacy ids there. |
| Tests that pass `LegacyMatcher` implicitly through `startApp` default. | `helpers.ts:11` | A legacy change moves them silently. |
| No auth on `POST /patients`; a matched response returns the full patient record. | `app.ts:43` | Raised as spec Q5. Not changed here, but the new path reveals SYN-000003's record to any caller who knows a former name, birth date and sex. |
| Mixed data in golden fixture: ids `TEST-000102`, `TEST-000106`, `TEST-000110` are missing from patients. | `golden-pairs.json:16-23` | Likely harmless; noted as unclear ownership. |
| Leap-day birth date (1948-02-29) is compared as a string. | `synthetic-patients.json:10`; `enhancedMatcher.ts:46` | No date parsing, so no timezone issue. `birthDate` is only regex-checked, so `2023-02-31` passes validation (`patient.ts:20`). |

## 7. For the subject-matter expert

Yes/no questions, low-confidence rules and open points. Proposed answers are in brackets.

1. Should the story change `LegacyMatcher` at all, or only the default `EnhancedMatcher` path (tests, HTTP, audit)? [Spec Q1. The Jira text asks to update the legacy characterisation test, which implies yes.]
2. If legacy changes: is "former family name + same birth date + exact given name" strict enough, given legacy ignores sex and phone? [Spec Q2, proposed.]
3. Is a silent merge acceptable on the legacy path for a former-name hit, since legacy has no review outcome? [Spec Q3.]
4. Should the new legacy rule run after R1 and R2 (so existing hits keep their rule ids), not before? [Assumed after; not in the spec.]
5. When a registration omits `sex`, is review (N6) the right outcome for a former-name match, not N2? [Current behaviour, `enhancedMatcher.ts:64,82`.]
6. Is the missing `N3` rule id intentional (reserved or retired)? [Low confidence, R15.]
7. Is review the right outcome when a name is one patient's current name and another's former name? [Spec Q7.]
8. Should a registration with a former name be accepted when its birth date is syntactically valid but not a real date (for example 2023-02-31)? [Unchanged by this story; flagging only.]
9. Does the HIM team accept that `legacy/registration_match.sql` will no longer describe `LegacyMatcher` exactly? [CLAUDE.md calls `legacy/` read-only.]
10. Should the stale MYHLTH-5 AC27 text be retired by a person? [Spec Q4.]
