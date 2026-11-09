# M3 progress log

Resume point for M3 work after interruptions. Update after every slice. Plan: [M3_PLAN.md](M3_PLAN.md).

## Current state (2026-11-09)

| | |
|---|---|
| Branch | `feature/m3-shipments-exceptions`, from `2b04f41` (verified M2 merge, `main` CI run 42587954872 green) |
| Pushed | No |
| Phase | API complete and tested locally; web UI next. Decisions D1–D10 approved 2026-11-09 (docs/18 DR-010, DR-020, DR-037…DR-044) |
| Next exact action | Slice 2/3/7 UI: shipments list (SCR-10) and order shipments section, carrier accounts + mapping editor + status import wizard, Action Center (SCR-05/06), calendar/SLA settings. `reasonRequiredFor` from the API replaces the web's client-side `needsReason` |

## Other local work

- `docs/m2-merge-record` (`64d76bb`): records the M2 merge and `main` CI in M2_RELEASE_READINESS, M2_REPORT and README. Committed locally, **not pushed**; push needs owner approval.

## Slices

| # | Slice | Status | Evidence |
|---|---|---|---|
| 1 | Shipment and carrier schema and API | DONE (API) | Migration `20261110090000_m3_shipments_exceptions`; `shipments.int.test.ts` T-065 scoping |
| 2 | Shipment UI and order integration | PARTIAL — API done, UI not started | O8 cascade under shipment locks, O9–O13 guards, `reasonRequiredFor`, `hasOpenException`/`carrierAccountId` filters, SHIPMENT/EXCEPTION timeline entries, SUPPORT scoped reveal (D6): `orders.test.ts` (21), `shipments.int.test.ts`, `exceptions.int.test.ts` |
| 3 | Carrier status CSV import and mapping | PARTIAL — API done, UI not started | T-023 import path, same file 409, all-duplicate 422 `NOTHING_TO_IMPORT`, mapping versions with stale 409, re-evaluation job (T-066) |
| 4 | Event application and deduplication | DONE | FR-021 `decideEvent` unit cases (out-of-order, sequence, UNMAPPED, illegal, no-change); T-068 reversal / RTO / ordering conflict |
| 5 | Exception rules and lifecycle | PARTIAL — API done, UI not started | T-069 lifecycle E1–E11 incl. 30-day reopen window; T-070 concurrent claim → one 200, one 409 `ALREADY_CLAIMED`; escalate up only; snooze ≤ 14 days; BS-15 unassign on member removal / role change via outbox |
| 6 | SLA and calendar engine | PARTIAL — engine + API done, settings UI not started | Unit: Friday closed, holidays, Cairo DST spring/autumn 2026, due-soon, all-closed fallback; integration: breach stamped once and kept after resolve; OWNER-only calendar/SLA PUT |
| 7 | Action Center and bulk actions | PARTIAL — API done, UI not started | Views Mine/Unassigned/Breached/All/Snoozed with counts, deterministic order, filter-bound cursor (`CURSOR_FILTER_MISMATCH`), FINANCE COD-only, bulk per-item results (`VERSION_CONFLICT`, `DUPLICATE`, `NOT_FOUND`), > 100 → 422 |
| 8 | Outbox relay and jobs | DONE | `worker.int.test.ts`: lease-expiry reclaim with owner-checked completion, exponential backoff → `DEAD` with sanitized error, idempotency-key dedup/requeue, relay once per consumer and repeated delivery is a no-op (`processed_events`) |
| 9 | Security, performance and E2E | NOT STARTED | Migration upgrade check done (below) |
| 10 | Final review and documentation | NOT STARTED | — |

## Gate results (local, 2026-11-09, uncommitted tree → committed in the M3 API commits)

| Gate | Command | Result |
|---|---|---|
| Typecheck (API) | `npx tsc --noEmit -p .` in `apps/api` | PASS |
| Unit | `npx vitest run --project unit` | PASS — 7 files, 116 tests |
| Integration (real PostgreSQL 18.6, `orderbridge_test`) | `npx vitest run --project integration` | PASS — 13 files, 132 tests, 121 s |
| Lint | `npx eslint apps/api packages/contracts --max-warnings=0` | PASS |
| OpenAPI drift | `npm run openapi:check -w apps/api` | PASS — 61 paths / 70 operations |
| Format | `npm run format:check` | PASS (after `prettier --write` on 28 M3 files, formatting only) |
| Migration upgrade with data | new isolated DB `orderbridge_m3_upgrade_check`: M1 + M2 migrations as `ob_migrator`, fictional M1/M2 rows copied from `orderbridge_test` (5,310 orders, 5,488 outbox events, 19 tables), then M3 | PASS — M3 applied in 523 ms wall time (includes `docker exec` and psql start); all 19 M1/M2 row counts unchanged; 12 new tables; both hand-written M1/M2 FKs kept. DB left in place for the owner to inspect or drop |
| Schema drift | `prisma migrate diff --from-migrations … --to-schema …` | PASS with known caveat: the only output is `DROP CONSTRAINT` for 6 hand-written FKs outside the Prisma model (M1/M2: `invitations_accepted_by_fkey`, `notes_revision_fkey`; M3: `exceptions_assignee_user_id_fkey`, `exceptions_linked_from_fkey`, `shipment_events_reevaluates_fkey`, `jobs_workspace_id_fkey`). No table, column, index or enum drift. A future `prisma migrate dev` will propose dropping these and must be edited by hand (ADR-0006) |
| Web, E2E, performance fixture | — | NOT RUN yet |

## Decisions taken while building (to record in docs/18 and M3_REPORT)

- No SYSTEM auto O12/O13 order transitions in M3 (not in M3_PLAN); O13 is a guard on the manual CLOSE only.
- O13 treats RESOLVED exceptions as still open ("no non-terminal return or exception"): an order closes only when its exceptions are CLOSED.
- Timeline channel for ADAPTER/REEVALUATION shipment entries is `MANUAL`; `eventSource` is authoritative.
- Phone search stays OWNER/OPS; the SUPPORT scoped right covers reveal only.
- T-068 "COD allocations flagged" is M5 scope: NOT APPLICABLE in M3.
- Endpoint deviations from docs/07: `GET sla-policies` uses `workspace.read`; `GET carrier-accounts` uses `order.read`; extra endpoints listed in the route inventory test.
- A support agent cannot resolve from ASSIGNED (E8 is OWNER/OPS `FALSE_POSITIVE` only): 409 `ILLEGAL_TRANSITION` with the allowed commands, not 403.

## Known blockers

None.
