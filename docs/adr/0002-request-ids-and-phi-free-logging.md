# 2. Request ids and PHI-free structured logging

Status: Proposed
Date: 2026-12-14
Work item: MYHLTH-5

## Context
The service has no request ids and no logger (discovery R14). The HIM team needs to trace review decisions, and NFR-2 / AC22 require logs with a request id and no patient fields. CLAUDE.md forbids logging patient fields. Express's default error handler for malformed JSON is unconfigured.

## Decision
Add a small request-id middleware (server-generated UUID per request, client-supplied ids ignored, returned in the `X-Request-Id` header) and a logger whose `info` method accepts only a closed set of fields: `requestId`, `status`, `outcome`, `rule`, `candidateCount`. It writes one JSON line per event to stdout. The app takes an optional `logger` dependency so tests can capture output. A JSON error handler returns `400 { error: "bad_request" }` or `500 { error: "internal" }` without echoing input and logs only the request id.

## Alternatives considered
- A logging library (pino): new dependency for a handful of fields. Not needed yet.
- Free-form `console.log` calls: nothing stops a patient field being added later.
- Trusting a client `X-Request-Id`: allows log forging.

## Consequences
- Good: one place where log content is constrained by type; review cases are traceable by request id and rule.
- Bad: the logger type must be widened deliberately if more fields are needed; the request id alone does not identify a patient, so a durable audit record (spec Q7) is still open.
