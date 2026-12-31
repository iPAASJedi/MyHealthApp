# MYHLTH-6 design: recognise former family names during registration

All data is synthetic. Spec: `specs/MYHLTH-6.md`. Discovery: `docs/agenticrig/MYHLTH-6/discovery.md`. ADR: `docs/adr/0004-legacy-matcher-former-name-rule.md` (Proposed).

## 1. Context and constraints

The server default, `EnhancedMatcher`, already matches a former name (N2) and `POST /patients` already returns `rule` and logs it. The duplicate in the story happens on `LegacyMatcher` only. No test covers former names over HTTP, and two legacy tests plus the MYHLTH-5 AC27 text assert the old behaviour.

Constraints:
- CLAUDE.md: keep `LegacyMatcher` unchanged unless the spec explicitly replaces it. AC4 and AC5 do, so the change is allowed and recorded in ADR 0004.
- Matching is safety-critical: a golden set with a zero-false-merge test is required (AC12).
- Logs: request ids and closed-set fields only (ADR 0002). No new log fields.
- Validation: zod, 422 with field paths only (AC13, unchanged).
- Preserved rules: legacy R1 and R2 (hits, order, ids), G1-G3, G5-G14; enhanced N1, N2, N4, N5 and R7-R14 of discovery; rule ids `N1`, `N2` are stable audit values.

## 2. Approach

One intended production change: add rule `R3_FORMER_NAME_DOB_GIVEN` to `LegacyMatcher`, after R1 and R2, requiring a unique qualifier. AC1-3 and AC6-AC13 are already true on `EnhancedMatcher` and the existing app code. New and renamed tests (test stage) prove them. The files that implement them (`enhancedMatcher.ts`, `app.ts`, `patient.ts`, `logger.ts`) are in the file plan so the build stage can fix a defect if a new test exposes one. No edit is planned there.

Alternatives considered:
- Test-only story: leaves the legacy duplicate; fails AC4.
- Remove the legacy matcher: loses the rollback switch; out of scope.
- Weaker R3 (initial only) or first-match R3: more false-merge risk on a path with no review.
- R3 before R1/R2: could change existing rule ids.

## 3. Components and contracts

`src/matching/legacyMatcher.ts`, `LegacyMatcher.findMatch(c: MatchCandidate, patients: Patient[]): MatchResult | null` (signature unchanged).

Order: R1, R2, then R3.

R3: let `q = patients.filter(p => p.birthDate === c.birthDate && norm(p.givenName) === norm(c.givenName) && p.formerFamilyNames.some(f => norm(f) === norm(c.familyName)))`. If `q.length === 1` return `{ patient: q[0], rule: "R3_FORMER_NAME_DOB_GIVEN" }`; otherwise fall through to `null`. (`norm` is the existing trim and upper-case helper.)

HTTP contract: unchanged. Over `MATCHER=legacy`, a former-name hit now returns 200 `{outcome:"matched", rule:"R3_FORMER_NAME_DOB_GIVEN", patient}` through `toDecisionMatcher`. Enhanced responses are unchanged: 200 N1/N2, 202 N4/N5, 201 N0, 422 validation.

Data changes: none. No migration.

What the test stage will call:
- `new LegacyMatcher().findMatch(...)` for AC4, AC5, GC1-GC9.
- `startApp` with `EnhancedMatcher` (as in `enhancedApp.test.ts`) and a capturing logger for AC1-AC3, AC7, AC9-AC11, AC13.
- `EnhancedMatcher.decide` for AC6, AC8, AC10.
- Golden set helpers in `test/goldenSet.ts` for AC12.

## 4. Acceptance criteria trace

| AC | Design element | Files | Test approach |
| --- | --- | --- | --- |
| AC1 | Existing N2 path, proven over HTTP | `src/matching/enhancedMatcher.ts`, `src/app.ts` | POST via enhanced app, assert 200, id, count unchanged |
| AC2 | Existing rule field in response | `src/matching/enhancedMatcher.ts`, `src/app.ts` | assert `N2` for Lopez, `N1` for Lopez-Reyes |
| AC3 | Existing `registration.decided` log | `src/app.ts`, `src/observability/logger.ts` | capturing logger; fields set and absence of patient strings |
| AC4 | New R3 in LegacyMatcher | `src/matching/legacyMatcher.ts` | direct call, expects SYN-000003 and R3 id |
| AC5 | Legacy tests renamed and re-asserted (tests only) | `src/matching/legacyMatcher.ts` | legacyMatcher test and G4 changed; twins, R1, R2 untouched |
| AC6 | Existing birth date, sex, given-name rules | `src/matching/enhancedMatcher.ts` | outline over four rows on enhanced matcher |
| AC7 | Existing N4 | `src/matching/enhancedMatcher.ts`, `src/app.ts` | HTTP 202, candidateIds, count unchanged |
| AC8 | Existing N5 | `src/matching/enhancedMatcher.ts` | both repository orders |
| AC9 | Existing `normalizeName` use | `src/matching/enhancedMatcher.ts` | padded, mixed-case request, expects N2 |
| AC10 | Existing rule: no typo on former names | `src/matching/enhancedMatcher.ts`, `src/app.ts` | expects 201 N0 |
| AC11 | Existing no-family-match path | `src/matching/enhancedMatcher.ts`, `src/app.ts` | SYN-000006 case, 201 |
| AC12 | Existing golden pairs (fixture already has them); matcher must give zero false merges | `src/matching/enhancedMatcher.ts` | goldenSet test asserts zero false merges and mustMatch for former-name tag |
| AC13 | Existing zod validation | `src/domain/patient.ts`, `src/app.ts` | 422, fields `["birthDate"]`, body lacks "Lopez" |
| AC14 | Stale boundary replaced by tests; legacy path now recognises the former name | `src/matching/legacyMatcher.ts` | no remaining assertion that Lopez does not match SYN-000003 on a former-name-aware matcher |
| AC27 | Not an AC of this spec. It is the stale MYHLTH-5 AC27 (former name means no match) that AC14 replaces. Traced for the harness check | `src/matching/legacyMatcher.ts` | as AC14; retiring the text in `specs/MYHLTH-5.md` is a person's edit |

## 5. Quality attributes

- Security and privacy: no new input, endpoint or log field. R3 compares in memory. Errors never echo values (unchanged). A matched response still returns the full record, with no auth (spec Q5, out of scope pending a person).
- Safety: R3 needs birth date, whole given name and a unique qualifier, and runs after R1 and R2. Residual risk: legacy ignores sex and phone, so a silent merge is possible when sex differs. Enhanced stays the default.
- Failure modes: no I/O. Empty `formerFamilyNames` yields no R3 hit. Ambiguity returns `null` (duplicate, not a wrong merge).
- Observability: existing `registration.decided` event carries `rule`; the new id is visible to audit with no code change.
- Performance: one extra linear pass over patients only after R1 and R2 miss; no target set (NFR-3, spec Q6).

## 6. File plan

| Path | Change | Reason | ACs |
| --- | --- | --- | --- |
| `src/matching/legacyMatcher.ts` | modify | add R3; update header comment to record divergence from the SQL | AC4, AC5, AC14, AC27 |
| `src/matching/enhancedMatcher.ts` | modify only if a new test exposes a defect | implements the former-name behaviour; no edit planned | AC1, AC2, AC6-AC12 |
| `src/app.ts` | modify only if a new test exposes a defect | route, response rule, log call; no edit planned | AC1-AC3, AC7, AC10, AC11, AC13 |
| `src/domain/patient.ts` | modify only if a new test exposes a defect | zod validation; no edit planned | AC13 |
| `src/observability/logger.ts` | modify only if a new test exposes a defect | closed log field set; no edit planned | AC3 |

Test files, fixtures and `specs/MYHLTH-5.md` are not in the plan (test stage owns tests; spec is outside write access). Edits to the four "only if" files need a failing test as the reason, and `LogFields` must not gain a field.

## 7. Delivery and rollback

Single code change, deployed with the tests. Switch: the existing `MATCHER` variable; the default (enhanced) is unaffected. Roll back by reverting `legacyMatcher.ts` (and its tests); no data is written differently. Records merged by R3 in the meantime are ordinary matches, and there is nothing to migrate.

## 8. Risks and open questions

Risks: silent legacy merge when sex differs; `MATCHER=legacy` users see 200 instead of 201; the port diverges from `legacy/registration_match.sql`; the wider file plan lets the build stage touch safety-critical enhanced code (limited by the "failing test" rule); unknown-sex registrations on enhanced go to review N6 (current behaviour).

Open questions (also returned):
1. Spec Q1 is unanswered by a person; the design follows AC4 and AC5 and changes the legacy matcher. Confirm.
2. Is the R3 uniqueness condition (not in the spec) acceptable, and the id `R3_FORMER_NAME_DOB_GIVEN`?
3. Who retires the AC27 text in `specs/MYHLTH-5.md`? The harness expects a trace for "AC27", which is not an AC of this spec.
4. Any new fixture or helper (for example a repository with TEST-000201/202 in both orders) must come from the test stage; they are not in the plan.
