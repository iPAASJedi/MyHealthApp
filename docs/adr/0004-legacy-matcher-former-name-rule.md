# 4. LegacyMatcher gains a former-family-name rule (R3), after R1 and R2

Status: Proposed
Date: 2026-12-30
Work item: MYHLTH-6

## Context
`LegacyMatcher` ignores `formerFamilyNames`, so a returning patient who registers under a former name gets a duplicate on the legacy path (`MATCHER=legacy`, and the default of `test/helpers.ts`). `EnhancedMatcher` already matches former names (`N2_FORMER_NAME_DOB_SEX`). CLAUDE.md says `LegacyMatcher` stays unchanged unless the spec explicitly replaces it. MYHLTH-6 AC4 and AC5 explicitly ask for a legacy former-name hit with a new rule id and for the legacy characterisation tests to change on purpose. Legacy has no review outcome, sex or phone check, and takes the first hit (`legacyMatcher.ts:13-23`). A wrong merge is a patient-safety harm.

## Decision
- Add rule `R3_FORMER_NAME_DOB_GIVEN` to `LegacyMatcher`, evaluated after R1 and R2, so every existing hit keeps its rule id and order.
- R3 needs: a `formerFamilyNames` entry equal to the registration family name (trim, upper-case), same birth date (string equal), same given name (trim, upper-case, the whole name, not just the initial).
- R3 fires only when exactly one patient qualifies. With two or more it returns `null`, because legacy cannot send a case to review and a duplicate is safer than a guess. (Proposed; spec Q2, Q3.)
- Existing R1 and R2 are not edited. The header comment of `legacyMatcher.ts` records that the port now diverges from `legacy/registration_match.sql` by R3.
- The rule id is an audit value and stays stable once released. It is not added to the enhanced `RULE_IDS`.

## Alternatives considered
- Leave `LegacyMatcher` unchanged and change only tests: the legacy duplicate stays, and AC4 and AC5 cannot be met.
- Fix the duplicate by making `EnhancedMatcher` the only matcher and removing `MATCHER=legacy`: removes a rollback path and goes beyond the story.
- R3 with first-letter initial like R1: weaker evidence on a path with no sex or phone check.
- R3 as first-match-wins like R1 and R2: inherits the known twin weakness for a new rule.
- Run R3 before R1 and R2: could change the rule id of existing hits.

## Consequences
- Good: the legacy path stops creating duplicates for the reference case; existing hits unchanged; audit shows a distinct rule.
- Bad: a legacy former-name hit is a silent merge, with no sex or phone check. Legacy is now different from the SQL it ports. Deployments on `MATCHER=legacy` see 200 instead of 201 for these registrations.
