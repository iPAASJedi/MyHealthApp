# Legacy registration matching

`registration_match.sql` is the (synthetic) stored procedure the old front-desk system used to decide whether a new registration is an existing patient. `src/matching/legacyMatcher.ts` is a faithful port of it, including its known weaknesses, so behaviour stays the same until a spec changes it.

Treat this folder as read-only reference material.
