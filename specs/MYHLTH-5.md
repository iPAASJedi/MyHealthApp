# MYHLTH-5: Enhanced patient matching with zero false merges

Risk tier: **high** (a wrong merge attaches one person's allergies or history to another; the data is PHI).

Decisions applied: product-owner decisions in Jira comment 10003 (Q1 to Q9 of that comment, written "PO-Q1" to "PO-Q9" below to keep them apart from this spec's open questions). Where an earlier draft of this spec differed, the comment wins.

## 1. Intent

A registration clerk needs the intake portal to find the right existing patient record when someone registers. It must not create duplicates, and it must never attach one person's history to another. Today's `LegacyMatcher` merges same-initial twins born on the same day (Daniel and Daniela Kowalski, Ava and Aiden Okafor) and misses registrations with a typo in the family name. A new matcher is needed that uses sex and phone as well as name and birth date. It merges automatically only when the evidence is complete and unambiguous. Every uncertain case is returned for review by the HIM (Health Information Management) team.

## 2. Scope

**In scope**
- A new matcher implementing the existing `Matcher` interface (`src/matching/matcher.ts`), added alongside `LegacyMatcher`, which stays unchanged.
- Three decisions for a registration: matched (automatic), review (uncertain), no match.
- Use of `sex` and `phone` to separate close candidates.
- Tolerance of a one-character edit in the family name, resolved only to review (PO-Q7).
- Wiring the decision into `POST /patients` in `src/app.ts` with the response contract in PO-Q2.
- A labelled golden set of synthetic pairs in `test/fixtures/`, and a test that asserts zero false merges and recall of at least 0.90 (PO-Q5).

**Out of scope**
- Changing or removing `LegacyMatcher` or `legacy/registration_match.sql`.
- A review store, queue or work list. This story only returns review cases (PO-Q4).
- Former family names (`formerFamilyNames`): covered by MYHLTH-6 (PO-Q6). The new matcher does not use them.
- Hyphenation and accent handling in names (PO-Q7).
- Given-name typo tolerance (PO-Q7: family name only).
- Merging or un-merging existing records.
- Authentication and authorisation of the intake API (PO-Q3). Recorded as a risk, see section 6.
- Real data of any kind. All fixtures use `SYN-` or `TEST-` identifiers, 555 phone numbers and fictional names.

## 3. Acceptance criteria

Matching rules (from PO-Q1 and PO-Q7):
- Names compare after trimming and case-folding. "Exact" means equal after that.
- **Automatic match** needs all of: same family name, same given name, same birth date, both records have the same **known** sex (female, male or other; not "unknown"), and both phone numbers present and equal.
- A missing phone or unknown sex on either side sends the case to **review**.
- A **one-character edit** (insert, delete or replace one character) on the family name, case-insensitive, with the same birth date, makes the stored patient a **review** candidate, never a match. Distance 2 or more is not a candidate.
- Response contract (PO-Q2): matched is `200 { outcome: "matched", id, rule }`. Review is `200 { outcome: "review", candidates: [{ id, rule }] }`. Created is `201 { outcome: "created", id }`.

```gherkin
AC1: Automatic match when name, birth date, known sex and phone all agree [FR-1]
  Given the patient SYN-000008 (Daniel Kowalski, born 2001-08-08, sex male, phone 555-0108)
  When a registration arrives for Daniel Kowalski, born 2001-08-08, sex male, phone 555-0108
  Then the response to POST /patients is 200 with outcome "matched" and id "SYN-000008"
  And the body contains a "rule" string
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
AC3: Siblings with the same family name, birth date and phone are not merged [FR-2]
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

(Conflict to resolve, question Q7: AC4 lists SYN-000009 (Daniela) as a candidate for a registration named Daniel. The matching rules above require the same given name, and AC26 says a given-name difference is not tolerated. Under those rules only SYN-000008 would be a candidate. AC4 keeps its agreed wording until a person decides.)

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

AC7 is withdrawn: it covered former family names, which are out of scope (PO-Q6, MYHLTH-6). The id is kept unused so later ids do not change. Its replacement is AC27.

```gherkin
AC8: Conflicting phone numbers send an otherwise exact match to review [FR-6]
  Given the patient SYN-000010 (Robert Chen, born 1965-12-01, sex male, phone 555-0110)
  When a registration arrives for Robert Chen, born 1965-12-01, sex male, phone 555-0199
  Then the decision is "review" with candidate SYN-000010
  And the decision is not "matched"
```

```gherkin
AC9: Missing phone on the registration sends an otherwise exact match to review [FR-6]
  Given the patient SYN-000010 (Robert Chen, born 1965-12-01, sex male, phone 555-0110)
  When a registration arrives for Robert Chen, born 1965-12-01, sex male, with no phone
  Then the decision is "review" with candidate SYN-000010
  And the decision is not "matched"
```

```gherkin
AC10: Different birth date is never an automatic match [FR-1]
  Given the patient SYN-000005 (Priya Raman, born 1991-11-30)
  When a registration arrives for Priya Raman, born 1991-03-11, sex female, phone 555-0105
  Then the decision is "no match"
  And the response is 201 with outcome "created" and a new id
```

```gherkin
AC11: Unknown person creates a new record [FR-1]
  Given no patient named Zoe Tester born 2000-01-01 exists
  When a registration arrives for Zoe Tester, born 2000-01-01, sex female, postal code 60601, phone 555-0150
  Then the decision is "no match"
  And the response is 201 with outcome "created" and an id
```

```gherkin
AC12: Review outcome is returned to the caller and nothing is merged or created [FR-3]
  Given a registration that the matcher decides is "review" (as in AC5)
  When it is submitted to POST /patients
  Then the response status is 200 with outcome "review"
  And the body has "candidates" as a list of objects with only "id" and "rule" (for example id "SYN-000006")
  And the body contains no candidate names, birth dates, phone numbers or postal codes
  And the number of patient records is unchanged
```

```gherkin
AC13: Each decision reports the rule that produced it [FR-7]
  Given any registration processed by the new matcher
  When the decision is returned
  Then it carries a rule name string (for example "N1_EXACT_NAME_DOB_SEX_PHONE") for audit and for the HIM team
  And the rule name is one of a fixed documented set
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
AC16: Case and surrounding-space variants of an exact match still match [FR-1]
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
  Given a labelled golden set in test/fixtures/ with at least 40 synthetic pairs (proposed), including twins, siblings, typos, missing phone, unknown sex and conflicting phone
  When the new matcher runs on every pair
  Then the count of "matched" decisions where the label is "different person" is 0
  And the test fails if that count is greater than 0
```

```gherkin
AC19: Golden set test reports recall and fails below 0.90 [FR-10]
  Given the golden set from AC18
  When the test runs
  Then it prints recall as (same-person pairs decided "matched") / (all same-person pairs) for the new matcher
  And it prints the count of same-person pairs sent to review and the count decided "no match"
  And it prints the same figures for LegacyMatcher for comparison
  And the test fails if the new matcher's recall is below 0.90
```

```gherkin
AC20: Golden set contains the known failure cases of the legacy matcher [FR-10]
  Given the golden set
  Then it contains the pairs SYN-000008/SYN-000009 (Daniel/Daniela Kowalski) and SYN-000001/SYN-000002 (Ava/Aiden Okafor) labelled "different person"
  And at least one family-name typo pair labelled "same person"
  And every id in it starts with "SYN-" or "TEST-"
```

### Boundaries for the typo rule

```gherkin
AC21: Family-name edit distance decides candidate status [FR-4]
  Given the patient SYN-000004 (Jonathan Whitfield, born 1957-01-22, sex male, phone 555-0104)
  When a registration arrives for Jonathan <family>, born 1957-01-22, sex male, phone 555-0104
  Then the decision is <decision>
  Examples:
    | family      | decision |
    | Whitfield   | matched  |
    | WHITFIELD   | matched  |
    | Whitfeld    | review   |
    | Whitfielde  | review   |
    | Whitfeeld   | no match |
    | Whitfeild   | no match |
    | Smith       | no match |
```

(Whitfeeld is two edits. Whitfeild swaps two letters, which counts as two single-character edits, so it is "no match" under PO-Q7 as read here. See question Q2.)

## 4. Non-functional requirements

| Id | Requirement | Fit criterion | Criterion |
| --- | --- | --- | --- |
| NFR-1 | Safety: the matcher shall never return "matched" for two different people. | 0 false merges on the golden set in every test run. | AC18 |
| NFR-2 | Privacy: the service shall not write patient fields (names, birth dates, ids, phone, postal code) to logs for matching or review. Only request ids are logged. | 0 occurrences of patient field values in captured log output during a test run covering matched, review and created outcomes. | AC22 |
| NFR-3 | Privacy: error and review responses shall not echo submitted values or return candidate demographics. | 0 submitted values in 422 bodies; review body has only candidate ids and rule names. | AC12, AC15 |
| NFR-4 | Performance: matching one registration against 1,000 patients (PO-Q8). | p95 under 50 ms, measured over 200 registrations in a test. | AC23 |
| NFR-5 | Accessibility, availability, retention: no change. | None identified for this item. | none |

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
  Then the 95th percentile of matching time is under 50 ms
```

### Added criteria (new ids)

```gherkin
AC24: Missing phone on the stored record sends an otherwise exact match to review [FR-6]
  Given a stored patient TEST-000001 (Fiona Example, born 1990-05-05, sex female) with no phone
  When a registration arrives for Fiona Example, born 1990-05-05, sex female, phone 555-0190
  Then the decision is "review" with candidate TEST-000001
  And the decision is not "matched"
```

```gherkin
AC25: Unknown sex on the stored record sends an otherwise exact match to review [FR-3]
  Given a stored patient TEST-000002 (Henry Example, born 1985-03-03, sex unknown, phone 555-0191)
  When a registration arrives for Henry Example, born 1985-03-03, sex male, phone 555-0191
  Then the decision is "review" with candidate TEST-000002
  And the decision is not "matched"
```

```gherkin
AC26: Given-name typo is not tolerated [FR-1]
  Given the patient SYN-000006 (Samuel Nguyen, born 1972-06-15, sex male, phone 555-0106)
  When a registration arrives for Samual Nguyen, born 1972-06-15, sex male, phone 555-0106
  Then the decision is "no match"
  And the response is 201 with outcome "created"
```

```gherkin
AC27: Former family names are not used in this story [FR-5]
  Given the patient SYN-000003 (Maria Lopez-Reyes, former family name "Lopez", born 1984-09-03, sex female, phone 555-0103)
  When a registration arrives for Maria Lopez, born 1984-09-03, sex female, phone 555-0103
  Then the decision is "no match"
  And SYN-000003 is not returned as a match or review candidate
```

(AC27 records the current scope boundary. MYHLTH-6 will replace it.)

```gherkin
AC28: Review lists every qualifying candidate [FR-3]
  Given patients SYN-000008 and SYN-000009 as in AC2
  When a registration arrives for Daniel Kowalski, born 2001-08-08, sex "other", phone 555-0108
  Then the decision is "review"
  And the candidates are exactly SYN-000008 and SYN-000009 if sex "other" is treated as known and different, otherwise the decision is "no match" (see question Q3)
```

(AC28 has the same candidate-set conflict as AC4 (question Q7) and depends on question Q3. It is proposed, not agreed.)

```gherkin
AC29: Known but different sex on an otherwise exact record goes to review (proposed) [FR-3]
  Given the patient SYN-000010 (Robert Chen, born 1965-12-01, sex male, phone 555-0110)
  When a registration arrives for Robert Chen, born 1965-12-01, sex female, phone 555-0110
  Then the decision is "review" with candidate SYN-000010
  And the decision is not "matched"
```

(AC29 is proposed. PO-Q1 covers unknown sex, not two different known values; see question Q8. Reviewing is the safe choice because sex is often mis-recorded.)

## 5. Assumptions

| Id | Assumption | Confirm or reject |
| --- | --- | --- |
| A1 | "Zero false merges" means zero automatic "matched" decisions for two different people. Review decisions are not merges. | Clinical safety owner |
| A2 | Phone numbers are compared as trimmed strings. "Equal" means identical text, so "555-0108" and "5550108" differ (proposed). | HIM lead |
| A3 | Sex "unknown" never equals any value, including another "unknown". Two records with unknown sex go to review, not match. | Clinical safety owner |
| A4 | The new matcher becomes the default in the application; `LegacyMatcher` remains exported and tested. | Product owner |
| A5 | Twins and siblings share phone and postal code, so only sex and given name separate them. Postal code is not used as evidence. | HIM lead |
| A6 | Rule names are a fixed set defined by the design. The same inputs give the same decision regardless of patient order. | Architect |
| A7 | The HIM lead checks the golden-set labels in the pull request (PO-Q5). | HIM lead |
| A8 | A review registration creates no record; the clerk's next step is outside this story (PO-Q4). | Product owner |

## 6. Risks

| Id | Risk | Note |
| --- | --- | --- |
| R1 | The intake API has no authentication (PO-Q3). Anyone who can call it can probe for patients by trial registrations, and review responses reveal that a candidate id exists. | Out of scope here; needs its own story. Ids only are returned to limit exposure. |
| R2 | Strict automatic-match rules send many real duplicates (missing phone, unknown sex) to review. Review volume rises and there is no queue yet (PO-Q4). | Review cases are lost if the caller does not act on them. |
| R3 | Recall of 0.90 on a golden set that the same team labels can be reached by choosing easy pairs. | HIM lead checks labels in the pull request. |

## 7. Open questions

| Id | Question | Blocks |
| --- | --- | --- |
| Q1 | Recall is "same-person pairs decided matched". Typos, missing phone and unknown sex all go to review, so recall of 0.90 depends on how many such pairs the golden set holds. PO-Q5 accepts 0.90 but does not say whether review counts as found. Should recall count review as found, or only automatic matches? | AC19, AC18 set composition |
| Q2 | Is a transposition (Whitfeild) one edit or two? PO-Q7 says "one-character edit". Proposed: two, so it is "no match". | AC21 |
| Q3 | How should sex "other" on either side behave? PO-Q1 says "known sex" but does not name "other". Proposed: a known value that must equal the other side. | AC28, A3 |
| Q4 | What phone formats count as equal (dashes, spaces, country code)? PO-Q1 says "equal" only. Proposed: identical text after trimming. | AC1, A2 |
| Q6 | Is a review of two or more candidates ordered, and is there a cap on how many are returned? Proposed: ordered by id, no cap. | AC12, AC14 |
| Q7 | Is a stored patient with a different given name (Daniela for Daniel) ever a review candidate? AC4 and AC28 say yes. The matching rules and AC26 say no. Which is right? | AC4, AC28, AC26 |
| Q8 | When name, birth date and phone are exact but both sexes are known and different, is the result review or no match? Proposed: review. | AC29 |

Answered by comment 10003 and closed: former Q5 (what the clerk does after review) is out of scope under PO-Q4 (no review store or queue). It is kept as risk R2.

## 8. Requirement traceability

| Id | Requirement (shall) | Criteria |
| --- | --- | --- |
| FR-1 | The matcher shall return "matched" only for exact family name, given name, birth date, the same known sex and equal phones. | AC1, AC10, AC11, AC16, AC26 |
| FR-2 | The matcher shall not merge close candidates (twins, siblings); ties go to review. | AC2, AC3, AC14 |
| FR-3 | If evidence is insufficient (unknown or differing sex), the matcher shall return "review". | AC4, AC12, AC25, AC28, AC29 |
| FR-4 | If the family name differs by one character, the matcher shall return "review", not "matched". | AC5, AC6, AC21 |
| FR-5 | Former family names are out of scope (MYHLTH-6). | AC27 (AC7 withdrawn) |
| FR-6 | The matcher shall use phone: conflict or missing on either side goes to review. | AC8, AC9, AC24 |
| FR-7 | Each decision shall carry a rule name. | AC13 |
| FR-8 | Invalid registrations shall be rejected with 422 before matching. | AC15 |
| FR-9 | `LegacyMatcher` shall stay unchanged. | AC17 |
| FR-10 | A golden set and test shall assert zero false merges and recall of at least 0.90. | AC18, AC19, AC20 |

Note: FR ids are assigned by this spec (the Jira item has none). Interface impact for the architect: `MatchResult` returns a single patient and a rule, so the review decision needs a type change or a new result type that `LegacyMatcher` can still satisfy.
