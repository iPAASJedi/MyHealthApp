# 3. Complete evidence is required for an automatic match

Status: Proposed
Date: 2026-12-14
Work item: MYHLTH-5

## Context
A wrong merge can attach one person's allergies or history to another. PO-Q1 and PO-Q7 (Jira comment 10003) say an automatic match needs the same family name, given name and birth date, the same known sex, and both phone numbers present and equal. Missing phone or unknown sex goes to review. A one-character family-name edit is a review candidate only. The earlier implementation let a missing phone pass and compared phones as digits.

## Decision
- Automatic match needs all of: normalised family name equal, given name equal, birth date equal, both sexes known (female, male, other) and equal, both phones present and equal as trimmed text. "Unknown" never equals anything. An empty or whitespace phone is missing.
- Known but different sex with everything else exact is review (rule N8), not no match (proposed, spec Q8).
- Family-name distance is plain Levenshtein; a swap of two letters is two edits.
- A one-edit given name is a review-only candidate when sex is unknown on either side (keeps twins together, AC4); otherwise it is dropped (AC26). Proposed, spec Q7.
- The recall measure counts only automatic matches as found (spec Q1, proposed).

## Alternatives considered
- Treat a missing phone as neutral: faster matching, but merges on name, date and sex alone; rejected by PO-Q1.
- Digit-only phone equality: tolerates formatting but a mistyped digit string could compare equal to another; text equality is stricter (spec Q4).
- Drop different-sex candidates silently: a mis-recorded sex would create a duplicate with no human look (AC29).
- Count review as found in recall: hides how many real duplicates need manual work.

## Consequences
- Good: no merge without complete, unambiguous evidence; every gap is visible as a named rule.
- Bad: review volume rises for real duplicates with a missing phone, unknown sex or a differently formatted phone, and no queue exists yet (PO-Q4). Recall of 0.90 needs a golden set with enough complete same-person pairs; the HIM lead checks the labels (PO-Q5).
