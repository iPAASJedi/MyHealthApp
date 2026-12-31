# Release notes: MYHLTH-6 Recognise former family names during registration

All data is synthetic. Risk tier: **high** (patient-safety).

**Release gate status: not ready.** See "Gaps the release gate must decide".

## 1. Summary for users

- Registration on the default matcher (`EnhancedMatcher`) already recognised a former family name (rule `N2`). **Nothing changes for default deployments.**
- Deployments run with `MATCHER=legacy` now recognise a former family name. SYN-000003 registering as "Lopez" now gets `200 matched` with rule `R3_FORMER_NAME_DOB_GIVEN`. Before, they got `201` and a duplicate record.
- Every registration response and audit log entry already carries the matched rule. No change to the response shape.
- No new endpoint, no new input, no data migration.

## 2. Change record

| Item | Value |
| --- | --- |
| Work item | MYHLTH-6 (Story, label patient-safety) |
| Run | MYHLTH-6-20261231031135 |
| Risk tier | high (rule 1 patient-safety; rule 4 patient-safety) |
| Branch | `agenticrig/MYHLTH-6-recognise-former-family-names-during-reg` |
| Base / commit | `4c1047631662369a99ce71857d2700f476d408a0` / `16f117121666225098d37b54e42cbff40a332a57` |
| Pull request | https://github.com/iPAASJedi/MyHealthApp/pull/3 |
| Production change | One file: `src/matching/legacyMatcher.ts`. New rule R3 after R1 and R2. Merges only when exactly one patient has the same birth date, the same whole given name (trimmed, case-insensitive) and a matching former family name. Otherwise falls through to no match. |
| Other changes | Tests (`test/legacyMatcher.test.ts`, `test/legacyParity.test.ts`, new `test/formerNames.test.ts`). ADR 0004 (status Proposed). |
| Test result (build stage) | `npm test` 141/141 pass; `npm run typecheck` clean. The review stage did not run typecheck separately. |
| Approvals | Spec: SK, 2026-12-31T03:25:08.121Z. Design: SK, 2026-12-31T03:28:43.052Z. Release gate: **pending**. |

Acceptance criteria and review coverage:

| AC | Summary | Covered |
| --- | --- | --- |
| AC1 | Former name returns 200, matched to SYN-000003, no duplicate | Yes |
| AC2 | Rule N2 for former name, N1 for current name | Yes |
| AC3 | Audit log has requestId, status, outcome, rule; no patient fields | Yes |
| AC4 | LegacyMatcher returns SYN-000003 with R3_FORMER_NAME_DOB_GIVEN | Yes |
| AC5 | Legacy characterisation test and parity G4 changed on purpose | Yes |
| AC6 | Different birth date, sex or given name: no merge | Yes (enhanced matcher only; see finding 1) |
| AC7 | Conflicting phone: 202 N4_PHONE_CONFLICT | Yes |
| AC8 | Tie between two patients: review N5_TIE, order independent | Yes |
| AC9 | Case and padding ignored | Yes |
| AC10 | Typo of former name: not a candidate, N0_NO_CANDIDATE | Yes |
| AC11 | Patient with no former names unaffected | Yes |
| AC12 | Golden set: zero false merges | Yes |
| AC13 | Invalid input: 422, no echoed values | Yes |
| AC14 | Stale MYHLTH-5 AC27 boundary replaced on purpose | **NOT covered** |

Note: AC1–AC3 and AC6–AC13 are guard tests. They pass on the unchanged `EnhancedMatcher` and app code.

Open review findings:

| # | Severity | Finding |
| --- | --- | --- |
| 1 | Major | Legacy R3 ignores sex and phone (`src/matching/legacyMatcher.ts:24-31`). A "Maria Lopez" registration with a different sex and the same birth date would silently merge into SYN-000003 on `MATCHER=legacy`. No legacy test guards it. |
| 2 | Major | Spec Q1–Q3 and ADR 0004 are not confirmed by a person. The rule id and the unique-qualifier condition are proposed. CLAUDE.md says to keep `LegacyMatcher` unchanged unless the spec explicitly replaces it. |
| 3 | Minor | `MATCHER=legacy` switch in `src/server.ts` is untested; tests build the app with `LegacyMatcher` directly. |
| 4 | Minor | `docs/agenticrig/MYHLTH-10/requirements.md` is in the diff. Unrelated to MYHLTH-6 and outside the file plan. |

## 3. Deployment

Prerequisites:
- Configuration key: `MATCHER`. Only the value `legacy` selects the legacy matcher; any other value or unset uses the enhanced matcher. Do not change it for this release.
- Also read by the process: `PORT` (default 3000). Unchanged.
- No feature flags, migrations, backfills or dependent services. Records are held in memory (seeded from `data/synthetic-patients.json`), so nothing persists across restart.
- **Gap:** the deployment mechanism and environments are not in the evidence. CI/CD deploys after approval; steps below assume the standard pipeline.

Steps:
1. Confirm the release gate approval is recorded and the gaps below are decided.
2. Merge pull request #3 (https://github.com/iPAASJedi/MyHealthApp/pull/3).
3. Let CI/CD run `npm test` and `npm run typecheck`, then deploy. Do not deploy if either fails.
4. Leave `MATCHER` as it is in each environment.

## 4. Verification

| Check | How | Expected |
| --- | --- | --- |
| Health | `GET /health` | 200 `{"status":"ok","service":"myhealthapp"}`. **Gap:** the response has no version field, so confirm the new build another way (deployed commit `16f1171`). |
| Default matcher, former name | `POST /patients` with the synthetic former-name case (Maria Lopez, birth date of SYN-000003) | 200, `outcome: "matched"`, rule `N2`, patient SYN-000003 |
| Default matcher, current name | Same with "Lopez-Reyes" | 200, rule `N1` |
| Legacy matcher (only where `MATCHER=legacy` is set) | Same former-name request | 200, rule `R3_FORMER_NAME_DOB_GIVEN`, SYN-000003 |
| Validation | `POST /patients` with an invalid birth date | 422 `{error:"validation", fields:[...]}`, no submitted values in the body |
| Audit log | Find the `registration.decided` entry for the request id | Has `requestId`, `status`, `outcome`, `rule`; no names, birth date, phone, id or postal code |

Run smoke posts only with synthetic data. In production-like environments, use `SYN-`/`TEST-` records only. Note a successful create adds a record.

## 5. Monitoring

Signals come from the existing `registration.decided` log event. No new log fields.

| Signal | Normal | Act when |
| --- | --- | --- |
| 5xx rate on `POST /patients` | < 0.1% | > 1% for 5 minutes |
| `registration.decided` with `rule` = `R3_FORMER_NAME_DOB_GIVEN` (legacy deployments only) | Rare, each one a real returning patient | Any hit that a person finds was a wrong merge: roll back and escalate to the clinical-safety owner. Review every R3 hit during the first day. |
| Share of `outcome: "matched"` vs `created` | Matches the pre-release baseline | Created share falls or matched share rises sharply with no change in traffic mix |
| Any patient field in logs | None | Any occurrence: treat as a privacy incident, follow `hipaa-breach-response` |
| 422 rate | Baseline | Sudden rise |

**Gap:** no latency target is set (spec NFR-3, Q6), so no p95 threshold is proposed. R3 adds one linear pass only after R1 and R2 miss.
**Gap:** the baselines above are not in the evidence; on-call should record the pre-release values.

## 6. Rollback

- **Trigger:** a confirmed wrong merge by R3, any patient data in logs, a 5xx rate over the threshold above, or a failed verification check.
- **Fast mitigation (no deploy):** for legacy deployments, remove `MATCHER=legacy` so the default enhanced matcher is used, then restart. The enhanced matcher is unaffected by this change. Note this changes the matcher for all registrations.
- **Full rollback:** revert the commit that changes `src/matching/legacyMatcher.ts` and its tests (PR #3) and redeploy through CI/CD. Owner: on-call. **Gap:** time to complete is not in the evidence.
- **Data:** no data is written differently and nothing is migrated. A record merged by R3 is an ordinary match; if it was wrong, a person must correct it by hand (clinical data review). **Gap:** no un-merge procedure is documented.
- **Irreversible:** nothing in the code. A wrong merge that clinicians have already acted on cannot be undone by rollback.

## 7. Risks, known issues and communication

Risks:
- **Silent wrong merge on legacy (finding 1).** R3 ignores sex and phone and has no review outcome. The enhanced matcher stays the default and is not affected.
- `MATCHER=legacy` callers see `200` where they saw `201`. Clients that assume a `201` on a former-name registration need to handle it.
- The legacy port diverges from `legacy/registration_match.sql` on purpose (ADR 0004, Proposed).
- A matched response returns the full record with no authentication (spec Q5, out of scope, pending a person).
- Residual: unknown-sex registrations on the enhanced matcher go to review (`N6`), as before.

Gaps the release gate must decide:
1. **AC14 is not covered.** `specs/MYHLTH-5.md:275-282` (AC27) still says a former name gives "no match". A person must retire that text.
2. **Finding 1:** add a sex check to R3 with a legacy test, or a named person accepts the risk in writing.
3. **Finding 2:** a person must answer spec Q1–Q3 and move ADR 0004 from Proposed to accepted, or reject it.
4. Finding 4: remove the unrelated MYHLTH-10 file from the diff or accept it.
5. Release gate approval is pending.

Communication:
- Support: legacy-matcher users may see fewer duplicate records and `200` instead of `201` for former-name registrations. Default users see no change.
- Operations / on-call: the rollback switch is `MATCHER`; watch R3 hits.
- Compliance / clinical safety: inform them of the legacy R3 rule and the open sex-check decision before release.
- Users: no notice needed unless the gate decides otherwise.
