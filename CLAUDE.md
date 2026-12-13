# MyHealthApp: conventions for agents and people

MyHealthApp is a fictional patient-intake API. Every record in this repository is synthetic.

## Stack
- TypeScript (strict), Node.js 18+, ES modules: import local files with the `.js` extension.
- Express 5 for HTTP, zod for request validation.
- Tests: `node:test` with `assert/strict`, run with `npm test`. Type-check with `npm run typecheck`.

## Layout
- `src/domain/`: types and zod schemas.
- `src/patients/`: patient repository (in memory, seeded from `data/synthetic-patients.json`).
- `src/matching/`: the `Matcher` interface and `LegacyMatcher`, a port of `legacy/registration_match.sql`.
- `src/app.ts`: routes. `src/server.ts`: process entry point.
- `legacy/`: read-only reference material from the old registration system.
- `test/`: one `*.test.ts` file per module; shared helpers in `test/helpers.ts`.

## Rules
- New behaviour gets a new module under `src/` with its own test file. Wire routes in `src/app.ts`.
- Validate every request body with zod and return `422 { error: "validation", fields }`. Never echo submitted values in errors.
- Never log patient fields (names, birth dates, ids, phone, clinical details). Log request ids only.
- Synthetic data only. New identifiers use the `SYN-` prefix (`SYN-000123`); test-only ids may use `TEST-`.
- Patient matching is safety-critical: a wrong merge can attach one person's allergies to another. Any change to matching must keep a golden set of labelled pairs in `test/fixtures/` and a test that asserts zero false merges on it.
- Name tests after the acceptance criteria they check (`AC2: rejects ...`).
- Keep `LegacyMatcher` unchanged unless the spec explicitly replaces it; add new matchers alongside it behind the `Matcher` interface.
