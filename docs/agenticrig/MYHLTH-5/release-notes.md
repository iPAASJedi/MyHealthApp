# Release notes: MYHLTH-5 Enhanced patient matching with zero false merges

Risk tier: **high** (patient-safety, phi, matching/identity summary). All records are synthetic.

## 1. Summary for users

- Registration now uses birth date, sex and phone, not only name and initial, to find an existing patient.
- Twins and siblings (for example Daniel and Daniela Kowalski, Ava and Aiden Okafor) are no longer merged.
- Uncertain matches are no longer merged or created. `POST /patients` returns **202** with candidate ids for HIM review.
- A one-character family-name typo no longer creates an automatic duplicate or merge. It goes to review.
- **Clerks have no next step after a 202 yet.** No record is created and a resubmission gives the same 202 (see section 7).

## 2. Change record

| Item | Value |
| --- | --- |
| Work item | MYHLTH-5 (Story, In Progress) |
| Run | MYHLTH-5-20261214161557 |
| Risk tier | high: rule 1 (patient-safety), rule 2 (summary match/merge/identity), rule 4 (phi) |
| Branch | agenticrig/MYHLTH-5-enhanced-patient-matching-with-zero-fals |
| Commit | 8ce8bb435b2bc18c93e87a5b4916e3b9c74f1aba (base 21cc1006eba90361e46f96e5b45c3a595dd0e86e) |
| Pull request | https://github.com/iPAASJedi/MyHealthApp/pull/1 |
| Spec / design | `specs/MYHLTH-5.md`, `docs/agenticrig/MYHLTH-5/design.md` |
| Approvals | Spec: approved@sumev.ai, 2026-12-14T16:40:17Z. Design: approved@sumev.ai, 2026-12-14T17:03:58Z. **Release gate: pending.** |
| ADRs | `docs/adr/0001-...`, `0002-...`: **both still Proposed** |
| Review verdict | Ready with follow-ups. No blockers, no majors. |
| Evidence | Reviewer ran `npm test`: 119 of 119 pass. `npm run typecheck`: clean. |

Files changed: `src/matching/similarity.ts` (new), `src/matching/enhancedMatcher.ts` (new), `src/matching/matcher.ts` (additive), `src/http/requestId.ts` (new), `src/observability/logger.ts` (new), `src/app.ts`, `src/server.ts`. `LegacyMatcher`, `legacy/` and their tests are unchanged.

Acceptance criteria coverage (review): AC1 to AC23 all covered by passing tests.

| Criteria | Topic |
| --- | --- |
| AC1, AC9, AC16 | Exact match, missing phone, case and spacing |
| AC2, AC3, AC4 | Twins and siblings, unknown sex goes to review |
| AC5, AC6, AC21 | Family-name typos and distance |
| AC7 | Former family name |
| AC8, AC14 | Phone conflict, ties go to review |
| AC10, AC11 | Different birth date or unknown person creates a record |
| AC12, AC13, AC15 | 202 body, rule ids, 422 without echo |
| AC17 | Legacy unchanged |
| AC18, AC19, AC20 | Golden set (53 pairs), recall report |
| AC22 | No patient data in logs |
| AC23 | p95 under 50 ms (limit is proposed) |

Golden set results: new matcher 0 false merges, recall 72.4%, 8 sent to review. Legacy: 15 false merges, recall 82.8%.

Open review findings (all minor): see section 7.

## 3. Deployment

Prerequisites
- No migration, schema change, seed change or backfill. The repository is in memory.
- No new dependency, secret or feature flag.
- Configuration key: `MATCHER`. `legacy` selects `LegacyMatcher`. Unset or any other value selects `EnhancedMatcher` (new default, `src/server.ts`).
- **Gap:** consumers of `POST /patients` outside this repository are unknown. They must handle 202 before the default flips. No confirmation exists.
- **Gap:** the HIM review workflow does not exist (spec open questions). The reviewer advises not shipping to real clients until answered.

Steps
1. Confirm the release gate approval is recorded.
2. Optional safe start: deploy with `MATCHER=legacy` and flip later, after clients are confirmed to handle 202. (Suggested by the evidence; not a decision in the design.)
3. CI/CD deploys commit 8ce8bb4 from the PR. Restart the service.
4. Run the checks in section 4.

## 4. Verification

All requests use synthetic data. Examples refer to the seeded records.

| Check | How | Expected |
| --- | --- | --- |
| Service starts | Start log and a `POST /patients` request | Response has an `X-Request-Id` header. **Gap:** no `/health` endpoint is described in the design. |
| Exact match (AC1) | POST an exact seeded patient with matching phone | 200, `outcome: matched`, rule `N1_EXACT_NAME_DOB_SEX` |
| Twin not merged (AC2) | POST Daniela Kowalski, female, with her birth date | 200 for Daniela's own id, not Daniel's |
| Unknown sex twin (AC4) | POST Daniel Kowalski, sex unknown | 202, `outcome: review`, two candidate ids, nothing created |
| Typo (AC5) | POST seeded patient with one-letter family-name typo | 202, rule `N7_FAMILY_NAME_TYPO` |
| Unknown person (AC11) | POST a new synthetic person | 201, `outcome: created` |
| Invalid body (AC15) | POST missing a required field | 422 `{error:"validation", fields}` with no submitted values |
| Log line | Check stdout | One `registration.decided` JSON line per POST: request id, status, outcome, rule, candidate count only |
| Matcher switch | Set `MATCHER=legacy`, restart, repeat the AC4 request | Legacy behaviour: a single 200 or 201, never 202 |

## 5. Monitoring

First hours. The design gives no baselines; the thresholds are **proposed** and need an owner.

| Signal | Normal | Act when |
| --- | --- | --- |
| 5xx on `POST /patients` (`{error:"internal"}`, status 500 in `registration.decided`) | 0 | Any sustained 5xx above 1% for 5 minutes, or any burst. A 500 means an unknown outcome or a matcher throw; nothing is created. |
| Share of `outcome: review` (202) | Expect about 15% of golden-set pairs (8 of 53); real traffic unknown | Above 30% for 30 minutes, or growth with rule `N5_TIE` (possible data duplicates) |
| Share of `outcome: matched` with a rule outside `RULE_IDS` | 0 | Any occurrence |
| p95 latency of `POST /patients` | Under 10 ms in test at 1,000 patients | Above 50 ms for 10 minutes (the AC23 limit, proposed) |
| 400 `bad_request` (malformed JSON) | Low | Sudden rise: check clients |
| Client-side errors reported on 202 | 0 | Any report that a client treated 202 as success or failed on it: roll back |
| Patient fields in logs | None | Any name, birth date, id, phone or clinical value in a log line: stop, escalate to the privacy office (section 7) |

## 6. Rollback

- **Trigger:** any action threshold in section 5 is met, a client mishandles 202, or HIM reports a wrong merge or a flood of review cases.
- **Steps** (on-call, a few minutes):
  1. Set `MATCHER=legacy` in the service configuration and restart. Legacy matching returns (note: the known twin and typo defects return too).
  2. Re-run the "Matcher switch" check in section 4.
  3. If code is the problem (for example, logging or 500s), revert commit 8ce8bb4 through the PR and redeploy.
- **Data:** no schema or seed change. Records created while the new matcher ran have the same shape and need no fix. Requests that returned 202 created no record and merged nothing, so there is nothing to undo. Any review candidates already shown to a clerk exist only in that response.
- **Irreversible:** none in the system. **Any merge made earlier by the legacy matcher before this release is not corrected by this release or by rollback.** A person should decide whether to audit past merges.
- Pre-existing concern, unchanged: the legacy path still merges twins and siblings.

## 7. Risks, known issues and communication

Risks and known issues

| # | Item | Source |
| --- | --- | --- |
| 1 | **Review is a dead end.** 202 creates nothing and a resubmission gives the same 202. HIM workflow and 202 handling in clients are open spec questions. | review finding 2, `src/app.ts:52`, `src/server.ts:9` |
| 2 | **AC21 spec mismatch.** "Whitfeeld" is edit distance 1, so it goes to review. The spec text needs correction and a person's sign-off (Q-D1). Tests use "Whitfelt". | review finding 1 |
| 3 | 200 still returns the full patient record. No auth on the route. Pre-existing, but now with a rule id (Q-D4). | review finding 3, `src/app.ts:43` |
| 4 | AC23 timing test may be flaky on a slow CI runner (about 9 ms measured vs 50 ms). The 50 ms limit is proposed. | review finding 4 |
| 5 | **Golden set labels and recall target are not owner-confirmed.** Recall is reported only and does not fail the build. Recall 72.4% means about 28% of true matches go to review or are missed. | review finding 5, `test/goldenSet.test.ts:91` |
| 6 | Q-D2: a given name one edit away is a review-only candidate. Q-D3: apostrophes and hyphens are kept, so O'Brien vs OBrien creates a duplicate. Both need owner confirmation. | review finding 6 |
| 7 | Two ADRs are still Proposed. | design |
| 8 | Spec open questions Q1, Q2, Q4, Q6, Q7, Q9 remain open. | design section 8 |

PHI statement (HIPAA)
- Data involved: synthetic patient fields only (name, birth date, sex, phone). No real PHI is in the repository.
- Flow: request body to the in-memory repository. Responses return the patient record (200, 201) or candidate ids (202). Logs carry request id, status, outcome, rule and candidate count only.
- Protection: **gap:** transport encryption and at-rest protection are not described in the design or the run facts. No audit event shows who viewed a record (no auth on the route).
- Rollback: section 6. If any log line is found to contain patient data, do not clean it up quietly. Escalate to the privacy office. Breach determination and notification are for them, not for on-call or agents.

Communication
- **Before deploy:** API client owners (new 202 outcome and `rule` field on responses). Registration clerks and HIM team (uncertain matches are held, not merged; no queue yet).
- **After deploy:** support (clerks may see more 202 responses, especially for typos and twins with no sex given). Operations (the `MATCHER` key, the new log event). Privacy and compliance (matching behaviour change, logging unchanged in PHI terms).

## Gaps for the release gate

1. Release gate approval is pending.
2. No HIM review workflow and no client 202 handling confirmed. Decide whether to ship with `MATCHER=legacy` first.
3. AC21 spec text, golden-set labels, recall target, Q-D2, Q-D3, Q-D4 need an owner decision.
4. ADRs 0001 and 0002 are Proposed.
5. No health endpoint, baselines for monitoring, or transport and at-rest protection are documented.
