# MyHealthApp

A fictional patient-intake API, used as the example application that the [AgenticRig](https://github.com/iPAASJedi/AgenticRig) harness delivers into. **All data is synthetic**; no real people or health information appear anywhere in this repository.

Work is planned in the Jira project [MYHLTH](https://agenticjedi1.atlassian.net/jira/software/projects/MYHLTH/boards/3/backlog).

## What it does today

| Endpoint | Behaviour |
| --- | --- |
| `GET /health` | Service status |
| `GET /patients/:id` | One patient by id (`SYN-000001` ...) |
| `POST /patients` | Registration. Returns the existing record if the matcher finds one (`200 matched`), otherwise creates a new one (`201 created`). Invalid input returns `422` without echoing values |

Matching uses `LegacyMatcher`, a faithful port of the old registration system's stored procedure in [`legacy/registration_match.sql`](legacy/registration_match.sql). It has known weaknesses that the backlog addresses: it ignores former family names, so name changes create duplicates, and it can match same-initial twins to each other.

## Run it

```bash
npm install
npm test            # node:test suites
npm run typecheck
npm start           # http://localhost:3000
```

## Working with AgenticRig

The harness and this app sit side by side:

```
Documents/SDLC Agent/
  AgenticRig/      the harness
  MyHealthApp/     this repository (has its own agenticrig.config.yaml)
```

From the harness folder:

```bash
npx tsx src/cli.ts doctor --repo ../MyHealthApp
npx tsx src/cli.ts run MYHLTH-4 --repo ../MyHealthApp     # low risk: /health version and uptime, no gates
npx tsx src/cli.ts run MYHLTH-5 --repo ../MyHealthApp     # high risk: enhanced matching, pauses at the spec gate
npx tsx src/cli.ts approve MYHLTH-5 spec --by you@example.com --repo ../MyHealthApp
npx tsx src/cli.ts run MYHLTH-5 --repo ../MyHealthApp     # continues after approval
```

A dry run (`--dry-run --yes`) rehearses the flow offline but writes placeholder files into this repo; run it on a scratch copy, or clean up afterwards with `git stash -u`.

MYHLTH-5 User Story and Design

Requirements: https://agenticjedi1.atlassian.net/wiki/external/NzI5MDA1NmQ4OGM5NDdiYTlmMGYyOWQ2YzA0ZjU3NDc

Solution: https://agenticjedi1.atlassian.net/wiki/external/ODI4ZDVmMmJmYTI1NDVjNGI3MTVlNDQ2YmE1MDczODE

Discovery: https://agenticjedi1.atlassian.net/wiki/external/ODM1Zjg4OGFlZWJjNDAxMGE1MzUzZWViNjZmZjYxNDM

ADRs: https://agenticjedi1.atlassian.net/wiki/external/NDQxODk0OGRhZWJmNDRlNGE3NDAzMDM3MWQ2NjhiNjc
       https://agenticjedi1.atlassian.net/wiki/external/NzM0NWU5ZDM0NGQ1NDcwZWI2ZmU1Mzk1YWUyNjEzN2I

Delivery report for Use case: https://agenticjedi1.atlassian.net/wiki/external/ZjNhMDIwZGVmNGY5NGU5MTg2YTNkYjNiZjIwYmI5NzM

Backlog in MYHLTH:

| Key | Item | Risk tier (from labels) |
| --- | --- | --- |
| MYHLTH-1 | Epic: patient intake, safer matching and consent | |
| MYHLTH-4 | Add version and uptime to `/health` | low |
| MYHLTH-5 | Enhanced patient matching with zero false merges | high |
| MYHLTH-6 | Recognise former family names during registration | high |
| MYHLTH-7 | Capture patient consent at registration | high |
| MYHLTH-2 | Epic: post-discharge self-service instructions | |
| MYHLTH-8 | Return discharge instructions for a patient's latest visit | medium |
| MYHLTH-3 | Epic: Virtual Care Center | |
| MYHLTH-9 | Request a video visit slot | medium |
| MYHLTH-10 | Epic: Agent-native web interface: describe, connect, identify and permit | high (`security`, `consent`, `phi`) |

[`agenticrig.config.yaml`](agenticrig.config.yaml) sets this repository's rules: Jira project `MYHLTH`, pull requests to `iPAASJedi/MyHealthApp`, the healthcare pack (PHI sensor) switched on, and stories labelled `patient-safety`, `phi`, `consent` or `security` treated as high risk. [`CLAUDE.md`](CLAUDE.md) holds the coding conventions every agent loads.

## Layout

```
src/domain/       types and zod schemas
src/patients/     in-memory repository seeded from data/synthetic-patients.json
src/matching/     Matcher interface and LegacyMatcher
src/app.ts        routes
legacy/           read-only reference from the old registration system
data/             synthetic seed data (protected from agents)
test/             node:test suites
```
