# MYHLTH-5: Enhanced patient matching with zero false merges

Risk tier: **high** (a wrong merge attaches one person's allergies or history to another; the data is PHI).

## 1. Intent

A registration clerk needs the intake portal to find the right existing patient record when someone registers. It must not create duplicates, and it must never attach one person's history to another. Today's `LegacyMatcher` merges same-initial twins born on the same day (Daniel and Daniela Kowalski, Ava and Aiden Okafor) and misses registrations with a typo in the family name. A new matcher is needed that uses sex and phone as well as name and birth date. It must only merge automatically when the evidence is unambiguous. Uncertain cases go to the HIM (Health Information Management) team for human review.

## 2. Scope

**In scope**
- A new matcher implementing the existing `Matcher` interface (`src/matching/matcher.ts`), added alongside `LegacyMatcher`, which stays unchanged.
- Three possible decisions for a registration: matched (automatic), review (uncertain), no match.
- Use of `sex` and `phone`, and of `formerFamilyNames`, to separate close candidates.
- Tolerance of a one-character typo in the family name, resolved only to review, never to an automatic merge.
- Wiring the decision into `POST /patients` in `src/app.ts`, including a new response for the review outcome.
- A labelled golden set of synthetic pairs in `test/fixtures/`, and a test that asserts zero false merges and reports recall.

**Out of scope**
- Changing or removing `LegacyMatcher` or `legacy/registration_match.sql`.
- A review queue, work-list screen or HIM workflow beyond returning the review outcome and logging it (see Q1).
- Merging or un-merging existing records.
- Authentication and authorisation (the current API has none; see Q6).
- Real data of any kind. All fixtures use `SYN-` identifiers, 555 phone numbers and fictional names.

## 3. Acceptance criteria

Matching rules used below (all values proposed, see Assumptions A1 to A4 and the questions): names compare after trimming and case-folding. "Exact" means equal after that normalisation. A "one-character typo" means a Damerau-Levenshtein distance of 1 on the family name.

```gherkin
AC1: Automatic match when name, birth date and sex are exact and phone agrees [FR-1]
  Given the patient SYN-000008 (Daniel Kowalski, born 2001-08-08, sex male, phone 555-0108)
  When a registration arrives for Daniel Kowalski, born 2001-08-08, sex male, phone 555-0108
  Then the matcher decision is "matched" with patient SYN-000008
  And the response to POST /patients is 200 with outcome "matched"
  And no new patient record is created
```

```gherkin
AC2: Same-initial twins born the same day are not merged: sex differs [FR-2]
  Given patients SYN-000008 (Daniel, male) and SYN-000009 (Daniela, female), both Kowalski, born 2001-08-08, phone 555-0108
  When a registration arrives for Daniela Kowalski, born 2001-08-08, sex female, phone 555-0108
  Then the decision is "matched" with SYN-000009 only
  And SYN-000008 is never returned as a match
```

```gherkin
AC3: Siblings with the same family name, birth date, postal code and phone are not merged [FR-2]
  Given patients SYN-000001 (Ava Okafor, female) and SYN-000002 (Aiden Okafor, male), both born 2019-04-12, phone 555-0101
  When a registration arrives for Aiden Okafor, born 2019-04-12, sex male, phone 555-0101
  Then the decision is "matched" with SYN-000002 only
  And SYN-000001 is never returned as a match
```

```gherkin
AC4: Sex not supplied leaves twins unresolved, so the result is review [FR-3]
  Given patients SYN-000008 and SYN-000009 as in AC2
  When a registration arrives for Daniel Kowalski, born 2001-08-08, with no sex supplied (defaults to "unknown"), phone 555-0108
  Then the decision is "review"
  And the review candidates are exactly SYN-000008 and SYN-000009
  And the decision is not "matched"
```

```gherkin
AC5: One-character typo in the family name goes to review, never to automatic match [FR-4]
  Given the patient SYN-000006 (Samuel Nguyen, born 1972-06-15, sex male, phone 555-0106)
  When a registration arrives for Samuel Nguyn, born 1972-06-15, sex male, phone 555-0106
  Then the decision is "review" with candidate SYN-000006
  And no new patient record is created
  And the decision is not "matched"
```

```gherkin
AC6: Family-name typo with a different birth date is not a candidate [FR-4]
  Given the patient SYN-000006 (Samuel Nguyen, born 1972-06-15)
  When a registration arrives for Samuel Nguyn, born 1972-06-16, sex male, phone 555-0106
  Then the decision is "no match"
  And SYN-000006 is not returned as a match or review candidate
```

```gherkin
AC7: Registration under a former family name is a candidate, resolved to review or match per exactness [FR-5]
  Given the patient SYN-000003 (Maria Lopez-Reyes, former family name "Lopez", born 1984-09-03, sex female, phone 555-0103)
  When a registration arrives for Maria Lopez, born 1984-09-03, sex female, phone 555-0103
  Then the decision is "matched" with SYN-000003
```

```gherkin
AC8: Conflicting phone numbers send an otherwise exact match to review [FR-6]
  Given the patient SYN-000010 (Robert Chen, born 1965-12-01, sex male, phone 555-0110)
  When a registration arrives for Robert Chen, born 1965-12-01, sex male, phone 555-0199
  Then the decision is "review" with candidate SYN-000010
  And the decision is not "matched"
```

```gherkin
AC9: Missing phone does not block a match when name, birth date and sex are exact and unique [FR-6]
  Given the patient SYN-000010 (Robert Chen, born 1965-12-01, sex male, phone 555-0110)
  When a registration arrives for Robert Chen, born 1965-12-01, sex male, with no phone
  Then the decision is "matched" with SYN-000010
```

```gherkin
AC10: Different birth date is never an automatic match [FR-1]
  Given the patient SYN-000005 (Priya Raman, born 1991-11-30)
  When a registration arrives for Priya Raman, born 1991-03-11, sex female, phone 555-0105
  Then the decision is "no match"
  And a new patient record is created with response 201 and outcome "created"
```

```gherkin
AC11: Unknown person creates a new record [FR-1]
  Given no patient named Zoe Tester born 2000-01-01 exists
  When a registration arrives for Zoe Tester, born 2000-01-01, sex female, postal code 60601, phone 555-0150
  Then the decision is "no match"
  And the response is 201 with outcome "created"
```

```gherkin
AC12: Review outcome is returned to the caller and nothing is merged or created [FR-3]
  Given a registration that the matcher decides is "review" (as in AC5)
  When it is submitted to POST /patients
  Then the response status is 202 (proposed) with outcome "review"
  And the body lists candidate patient ids (for example "SYN-000006") and the rule that applied
  And the body contains no candidate names, birth dates or phone numbers
  And the number of patient records is unchanged
```

```gherkin
AC13: Each decision reports the rule that produced it [FR-7]
  Given any registration processed by the new matcher
  When the decision is returned
  Then it carries a rule identifier string (for example "N1_EXACT_NAME_DOB_SEX") for audit and for the HIM team
  And the rule identifier is one of a fixed documented set
```

```gherkin
AC14: Ties are never broken automatically [FR-2]
  Given two patients that both satisfy the automatic-match rule for the same registration
  When the registration is processed
  Then the decision is "review" listing both ids
  And the decision is not "matched"
```

```gherkin
AC15: Invalid registration is rejected before matching [FR-8]
  Given a registration with birthDate "2001-8-8" and an empty familyName
  When it is submitted to POST /patients
  Then the response is 422 with error "validation" and fields containing "birthDate" and "familyName"
  And the body does not contain the submitted values
  And the matcher is not called
```

```gherkin
AC16: Case, spacing and punctuation variants of an exact match still match [FR-1]
  Given the patient SYN-000007 (Grace O'Brien, born 1948-02-29, sex female, phone 555-0107)
  When a registration arrives for "  grace " "O'BRIEN ", born 1948-02-29, sex female, phone 555-0107
  Then the decision is "matched" with SYN-000007
```

```gherkin
AC17: LegacyMatcher is unchanged and still available for comparison [FR-9]
  Given the existing test/legacyMatcher.test.ts
  When the full test suite runs
  Then all existing LegacyMatcher tests pass without edits
  And LegacyMatcher still merges Daniel and Daniela Kowalski (documenting the known weakness)
```

```gherkin
AC18: Golden set shows zero false merges [FR-10]
  Given a labelled golden set in test/fixtures/ with at least 40 synthetic pairs (proposed), including twins, siblings, typos, former names, missing phone and conflicting phone
  When the new matcher runs on every pair
  Then the count of "matched" decisions where the label is "different person" is 0
  And the test fails if that count is greater than 0
```

```gherkin
AC19: Golden set test reports recall [FR-10]
  Given the golden set from AC18
  When the test runs
  Then it prints recall as (same-person pairs decided "matched") / (all same-person pairs)
  And it prints the count of same-person pairs sent to review and the count missed (decided "no match")
  And it prints the same figures for LegacyMatcher for comparison
  And the test does not fail on recall alone (threshold in Q4)
```

```gherkin
AC20: Golden set contains the known failure cases of the legacy matcher [FR-10]
  Given the golden set
  Then it contains the pairs Daniel/Daniela Kowalski and Ava/Aiden Okafor labelled "different person"
  And at least one family-name typo pair labelled "same person"
  And every id in it starts with "SYN-" or "TEST-"
```

### Boundaries for the typo rule (one rule, several values)

```gherkin
AC21: Family-name distance decides candidate status [FR-4]
  Given the patient SYN-000004 (Jonathan Whitfield, born 1957-01-22, sex male, phone 555-0104)
  When a registration arrives for Jonathan <family>, born 1957-01-22, sex male, phone 555-0104
  Then the decision is <decision>
  Examples:
    | family      | decision |
    | Whitfield   | matched  |
    | Whitfeld    | review   |
    | Whitfeild   | review   |
    | Whitfeeld   | no match |
    | Smith       | no match |
```

(Whitfeild is a transposition, distance 1. Whitfeeld has distance 2. Confirm the distance limit in Q3.)

## 4. Non-functional requirements

| Id | Requirement | Fit criterion | Criterion |
| --- | --- | --- | --- |
| NFR-1 | Safety: the matcher shall never return "matched" for two different people. | 0 false merges on the golden set in every test run. | AC18 |
| NFR-2 | Privacy: the service shall not write patient fields (names, birth dates, ids, phone, postal code) to logs for matching or review. Only request ids and rule identifiers are logged. | 0 occurrences of patient field values in captured log output during a test run covering matched, review and created outcomes. | AC22 |
| NFR-3 | Privacy: error and review responses shall not echo submitted values or return candidate demographics. | 0 submitted values in 422 bodies; review body contains only candidate ids and a rule. | AC12, AC15 |
| NFR-4 | Performance: matching one registration against the seeded repository shall be fast enough not to affect intake. | p95 under 50 ms for 1,000 patients (proposed), measured in a test. | AC23 |
| NFR-5 | Accessibility, availability, retention: no change to these. | None identified for this item. | none |

```gherkin
AC22: No patient data in logs [NFR-2]
  Given log output is captured
  When registrations that produce "matched", "review" and "created" outcomes are submitted
  Then the captured output contains none of the submitted given names, family names, birth dates, phone numbers or SYN- patient ids
  And it contains a request id for each request
```

```gherkin
AC23: Matching time stays low at 1,000 patients [NFR-4]
  Given a repository of 1,000 synthetic patients
  When 200 registrations are matched
  Then the 95th percentile of matching time is under 50 ms (proposed)
```

## 5. Assumptions

| Id | Assumption | Confirm or reject |
| --- | --- | --- |
| A1 | "Zero false merges" means zero automatic "matched" decisions for two different people. Review decisions are not merges. | Clinical safety owner |
| A2 | An automatic match needs an exact normalised given name, family name (current or former), birth date and sex, plus no conflicting phone. A first-initial match alone is never enough. | HIM lead |
| A3 | Phone numbers are compared after removing spaces and dashes. A missing phone on either side is neutral. Two different phones conflict. | HIM lead |
| A4 | Sex "unknown" (the default when not supplied) does not equal "female", "male" or "other" for matching, so it cannot support an automatic match when another candidate exists with the same name and birth date. Where there is a single candidate and sex is unknown, the result is review (proposed). | Clinical safety owner |
| A5 | Twins and siblings legitimately share phone and postal code, so those cannot separate them. Sex and given name do. | HIM lead |
| A6 | The new matcher is wired as the default in the application; `LegacyMatcher` remains exported and tested. | Product owner |
| A7 | The review response uses HTTP 202 and outcome "review". The current contract has only "matched" (200) and "created" (201). | API owner |
| A8 | Rule identifiers are a fixed set defined by the design; the matcher returns the same decision for the same inputs regardless of the order of patients. | Architect |

## 6. Open questions

| Id | Question | Blocks |
| --- | --- | --- |
| Q1 | Where does the HIM team see review cases? Is returning "review" in the API and logging a request id enough, or is a queue or store required? Is a review registration held, or is a new record created and flagged? | AC12, design, scope |
| Q2 | Is it acceptable for a registration that gets "review" to create no record at all? Does the clerk need a way to continue (confirm a match, or confirm a new patient)? | AC12 |
| Q3 | Is a distance of 1 on the family name right? Should the given name also tolerate typos? Should transliterations and hyphenated names (for example Lopez-Reyes) have special rules? | AC5, AC6, AC21 |
| Q4 | Is there a recall target (for example 90%) that should fail the build, or is it report-only? | AC19 |
| Q5 | Which fields may serve as evidence? Postal code is in the candidate type but the item names only sex and phone. Should a postal code mismatch lower confidence? | Rules A2, A3 |
| Q6 | Who may call `POST /patients`, and is the review result visible to the clerk only? There is no authentication in the current API. | Authorisation criteria (none written) |
| Q7 | Should a review decision be audited with a record (who, when, request id) beyond a log line? | NFR-2, compliance |
| Q8 | Sex "other" or "unknown" stored on the existing record: should it ever count as equal to a supplied value? | A4, AC4 |
| Q9 | Is a golden set size of 40 pairs enough, and who labels the pairs (clinical safety owner or HIM)? | AC18, AC20 |

## 7. Requirement traceability

| Id | Requirement (shall) | Criteria |
| --- | --- | --- |
| FR-1 | The matcher shall return "matched" only for exact name, birth date and sex. | AC1, AC10, AC11, AC16 |
| FR-2 | The matcher shall not merge close candidates (twins, siblings); ties go to review. | AC2, AC3, AC14 |
| FR-3 | If evidence is insufficient to separate candidates, the matcher shall return "review". | AC4, AC12 |
| FR-4 | If the family name differs by one character, the matcher shall return "review", not "matched". | AC5, AC6, AC21 |
| FR-5 | The matcher shall consider former family names. | AC7 |
| FR-6 | The matcher shall use phone: conflict goes to review, missing is neutral. | AC8, AC9 |
| FR-7 | Each decision shall carry a rule identifier. | AC13 |
| FR-8 | Invalid registrations shall be rejected with 422 before matching. | AC15 |
| FR-9 | `LegacyMatcher` shall stay unchanged. | AC17 |
| FR-10 | A golden set and test shall assert zero false merges and report recall. | AC18, AC19, AC20 |

Note: FR ids above are assigned by this spec (the Jira item has none). Interface impact for the architect: `MatchResult` currently returns only a single patient and a rule, so the review decision needs a type change or a new result type that `LegacyMatcher` can still satisfy.
