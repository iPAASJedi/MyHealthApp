# MYHLTH-6: Recognise former family names during registration

Risk tier: **high** (patient matching is safety-critical: a wrong merge attaches one person's allergies to another).

## Intent

A returning patient who changed their family name needs registration to find their existing record, so that their history stays in one place and no duplicate is created. Registration must also report which rule produced the match, so the audit trail and the HIM team can see why two records were joined. The work item uses the synthetic patient SYN-000003 (Maria Lopez-Reyes, formerly Lopez) as the example.

## Current state (found while reading the repository)

| Finding | Evidence |
| --- | --- |
| `LegacyMatcher` ignores `formerFamilyNames`. Registering as "Lopez" gives no match, so a duplicate is created. | `src/matching/legacyMatcher.ts:13-23`; `test/legacyMatcher.test.ts:28-30` ("legacy: a former family name is not recognised"); `test/legacyParity.test.ts:29-31` (G4) |
| `EnhancedMatcher` already matches a former name (rule `N2_FORMER_NAME_DOB_SEX`) and is the default in `src/server.ts:10`. `MATCHER=legacy` restores the legacy one. | `src/matching/enhancedMatcher.ts:51,78`; `test/enhancedMatcher.test.ts:170-189` (named "AC7", an id from the MYHLTH-5 spec that was withdrawn there) |
| `POST /patients` already returns `rule` for `matched`, `review` and `created`. | `src/app.ts:43,52,56` |
| The MYHLTH-5 spec AC27 still says a former name gives "no match" and says MYHLTH-6 replaces it. That conflicts with the existing N2 tests. | `specs/MYHLTH-5.md:274-282` |
| The HTTP test helper defaults to `LegacyMatcher`. No test posts a former-name registration through `POST /patients`. | `test/helpers.ts:11` |
| The golden set already has former-name pairs (Lopez, Kelly, Hale) and negative pairs (different sex, different birth date). | `test/fixtures/golden-pairs.json:30,35,49,68,73` |

So the real gaps are: (a) the legacy path still creates the duplicate, (b) the end-to-end HTTP behaviour and audit rule for a former name are untested, and (c) the MYHLTH-5 AC27 boundary is stale. Question Q1 asks which of these the story must close.

## Scope

In scope:
- Registration under a former family name finds the existing record (SYN-000003 as the reference case).
- The response and the log line carry the rule that matched.
- The legacy characterisation test for this case is changed on purpose, with the new expectation visible in the diff. It is not deleted.
- The golden set keeps labelled former-name pairs and a test asserts zero false merges.
- Safety boundaries: former-name matches never merge when birth date or sex disagree, or when more than one patient qualifies.

Out of scope:
- Writing or updating `formerFamilyNames` on a record (for example recording a new name change at registration). New records still store `formerFamilyNames: []` (`src/app.ts:54`).
- Typo tolerance on a former name (the existing design allows a typo only on the current name).
- Matching former given names, or hyphen/space variants of a family name.
- Review-queue tooling for the HIM team.
- Any new data store or export.

## Acceptance criteria

```gherkin
AC1: A former family name finds the existing record [FR-1]
  Given the seed patient SYN-000003 (Maria Lopez-Reyes, former family name "Lopez", born 1984-09-03, sex female, phone 555-0103)
  And no other patient born 1984-09-03
  When POST /patients receives givenName "Maria", familyName "Lopez", birthDate "1984-09-03", sex "female", phone "555-0103", postalCode "60699"
  Then the response is 200 with outcome "matched" and patient.id "SYN-000003"
  And the patient count is unchanged (no duplicate is created)
```

```gherkin
AC2: The response names the rule that matched [FR-2]
  Given the same patient and request as AC1
  When the response is returned
  Then the body has rule "N2_FORMER_NAME_DOB_SEX"
  And a registration under the current name "Lopez-Reyes" returns rule "N1_EXACT_NAME_DOB_SEX"
```

```gherkin
AC3: The audit log carries the rule and request id, and no patient fields [NFR-1]
  Given the request in AC1 with a request id
  When the registration is decided
  Then one "registration.decided" log entry has requestId, status 200, outcome "matched" and rule "N2_FORMER_NAME_DOB_SEX"
  And no log entry contains "Maria", "Lopez", "1984-09-03", "555-0103" or "SYN-000003"
```

```gherkin
AC4: Legacy matcher recognises a former family name [FR-3]
  Given the seed patient SYN-000003
  When LegacyMatcher.findMatch receives Maria, Lopez, born 1984-09-03, postal code "60699"
  Then it returns patient SYN-000003 with a new rule id (proposed: "R3_FORMER_NAME_DOB_GIVEN")
  And before this change the same call returned null (see Q1, Q2)
```

```gherkin
AC5: The legacy characterisation test is updated on purpose [FR-3]
  Given test/legacyMatcher.test.ts "legacy: a former family name is not recognised" and test/legacyParity.test.ts G4
  When the story is delivered
  Then both tests still exist, are renamed to say a former name is now recognised, assert SYN-000003 and the new rule id
  And the other legacy characterisation tests (twins, R1, R2) are unchanged and pass
```

```gherkin
Scenario Outline: AC6: A former-name registration is not matched when the evidence disagrees [FR-4]
  Given the seed patient SYN-000003 (Maria Lopez-Reyes, former name "Lopez", born 1984-09-03, sex female)
  When a registration arrives for <given> Lopez, born <birth>, sex <sex>
  Then the outcome is not "matched"
  And SYN-000003 is not merged
  Examples:
    | given | birth      | sex    |
    | Maria | 1984-09-04 | female |
    | Maria | 1984-09-02 | female |
    | Maria | 1984-09-03 | male   |
    | Mario | 1984-09-03 | female |
```

```gherkin
AC7: A former-name match with a conflicting phone goes to review [FR-4]
  Given the seed patient SYN-000003 with phone 555-0103
  When POST /patients receives Maria Lopez, born 1984-09-03, sex female, phone 555-0199
  Then the response is 202 with outcome "review", rule "N4_PHONE_CONFLICT" and candidateIds ["SYN-000003"]
  And no record is created
```

```gherkin
AC8: A former name shared with a current name goes to review, not a merge [FR-4]
  Given patient TEST-000201 (Nora Hale, born 1993-07-07, sex female)
  And patient TEST-000202 (Nora Fields, former family name "Hale", born 1993-07-07, sex female)
  When a registration arrives for Nora Hale, born 1993-07-07, sex female
  Then the response is 202 with outcome "review", rule "N5_TIE" and candidateIds ["TEST-000201","TEST-000202"]
  And the result is the same in any repository order
```

```gherkin
AC9: Former-name comparison ignores case and padding [FR-1]
  Given the seed patient SYN-000003
  When a registration arrives for "  maria ", " LOPEZ ", born 1984-09-03, sex female, phone 555-0103
  Then the response is 200 with outcome "matched", patient.id "SYN-000003" and rule "N2_FORMER_NAME_DOB_SEX"
```

```gherkin
AC10: A typo of a former name is not a candidate [FR-4]
  Given the seed patient SYN-000003
  When a registration arrives for Maria Lopes, born 1984-09-03, sex female, phone 555-0103
  Then the response is 201 with outcome "created" and rule "N0_NO_CANDIDATE"
```

```gherkin
AC11: A patient with no former names is unaffected [FR-4]
  Given the seed patient SYN-000006 (Samuel Nguyen, formerFamilyNames empty)
  When a registration arrives for Samuel Lopez, born 1972-06-15, sex male
  Then the response is 201 with outcome "created"
```

```gherkin
AC12: The golden set asserts zero false merges including former-name pairs [NFR-2]
  Given test/fixtures/golden-pairs.json with former-name pairs labelled "same" (Lopez, Kelly, Hale) and "different" (wrong sex, wrong birth date)
  When the golden-set test runs the matcher that handles former names
  Then false merges are 0
  And every "same" pair tagged "former-name" is matched to its target id
```

```gherkin
AC13: Validation is unchanged for former-name registrations [FR-5]
  Given a registration with familyName "Lopez" and no birthDate
  When it is submitted to POST /patients
  Then the response is 422 with error "validation" and fields ["birthDate"]
  And the body contains none of the submitted values
```

```gherkin
AC14: The stale MYHLTH-5 boundary is replaced [FR-6]
  Given specs/MYHLTH-5.md AC27 says a former name gives "no match"
  When this story is delivered
  Then no test asserts that SYN-000003 is not matched under "Lopez" on the matcher that handles former names
  And the tests that assert it (if any) are changed on purpose, not deleted
```

## Non-functional requirements

| Id | Requirement | Fit criterion | Criterion |
| --- | --- | --- | --- |
| NFR-1 | Privacy and audit: logs carry request ids and rule ids only. | 0 patient fields (names, birth dates, ids, phone) in log output across the AC1-AC10 requests. | AC3 |
| NFR-2 | Safety: no false merges. | 0 false merges on the golden set, including former-name pairs. | AC12 |
| NFR-3 | Performance: no regression from the extra comparison. | Not measured in the repository today; "none identified" unless a person sets a target (Q6). | none |
| NFR-4 | Security and access control | "none identified" for this story: no new endpoint, no new data, no change to authentication (the API has none today; see Q5). | none |

## Assumptions

| Id | Assumption | Confirm or reject |
| --- | --- | --- |
| A1 | The story's "currently gets a duplicate" describes `LegacyMatcher` (and `MATCHER=legacy`), because the default `EnhancedMatcher` already matches via N2. | Product owner |
| A2 | A former-name match needs exactly one qualifying patient, the same birth date, a compatible sex and an exact given name. This is the existing N2 behaviour. | Product owner / SME |
| A3 | The rule ids are audit values and stay stable once released: `N1_EXACT_NAME_DOB_SEX`, `N2_FORMER_NAME_DOB_SEX`, and the new legacy id. | HIM team |
| A4 | `formerFamilyNames` is trusted data already on the record; this story does not validate or edit it. | Product owner |
| A5 | AC4's legacy rule id "R3_FORMER_NAME_DOB_GIVEN" is a proposed name only. | Architect / HIM team |

## Open questions

| Id | Question | Blocks |
| --- | --- | --- |
| Q1 | Which path must recognise former names: only the default `EnhancedMatcher` (already done; the story then adds HTTP, audit and golden-set evidence), or also `LegacyMatcher`? The work item asks to update the legacy characterisation test, which only makes sense if `LegacyMatcher` changes. CLAUDE.md says it stays unchanged unless the spec explicitly replaces it. | AC4, AC5, scope |
| Q2 | If `LegacyMatcher` changes, what evidence does the new legacy rule use? Legacy ignores sex and phone. Proposed: former family name + same birth date + exact given name (stricter than R1's initial). Is that acceptable, and what is its id? | AC4, AC5 |
| Q3 | Should a former-name match on `LegacyMatcher` stay a silent merge, given that legacy has no review outcome? | AC4 |
| Q4 | Should this story retire the MYHLTH-5 AC27 text in `specs/MYHLTH-5.md`? That file is outside this story's write access, so a person must decide or edit it. | AC14 |
| Q5 | Is the lack of authentication on `POST /patients` accepted for this story? Matching reveals the matched patient record to any caller. | NFR-4 |
| Q6 | Is there a latency target for registration? None is documented. | NFR-3 |
| Q7 | When the registration name equals a former name of one patient and the current name of another (AC8), is review the right outcome? It follows existing behaviour (SME question 1 in the MYHLTH-5 tests). | AC8 |

## Prompt-injection check

The Jira text contained no instructions aimed at the agent.
