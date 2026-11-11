# M3 progress log

Resume point for M3 work after interruptions. Update after every slice. Plan: [M3_PLAN.md](M3_PLAN.md).

## Current state (2026-11-11)

| | |
|---|---|
| Branch | `feature/m3-shipments-exceptions`, from `2b04f41` (verified M2 merge, `main` CI run 42587954872 green) |
| HEAD | Code `d53788a`; then the M3 documentation commit and the screenshot commit (see `git log`) |
| Pushed | **No.** No PR yet |
| Phase | M3 implemented, reviewed (M3_FINAL_REVIEW F-1…F-22) and all local gates PASS on `d53788a` (M3_REPORT §5.1). Scale fixture PASS (p95 58 ms). E2E 26/26 |
| Next exact action | Owner approval to push `feature/m3-shipments-exceptions` (and `docs/m2-merge-record`) and open the M3 PR. After approval: push, open the PR, read CI on the pushed SHA, fix failures within M3 scope, ask before any further push. Do not merge, deploy or start M4 |
| Blocker | Waiting for owner approval (CLAUDE.md §12) |

## Other local work

- `docs/m2-merge-record` (`64d76bb`): records the M2 merge and `main` CI in M2_RELEASE_READINESS, M2_REPORT and README. Committed locally, **not pushed**; push needs owner approval.

## Slices

| # | Slice | Status | Evidence |
|---|---|---|---|
| 1 | Shipment and carrier schema and API | DONE (API) | Migration `20261110090000_m3_shipments_exceptions`; `shipments.int.test.ts` T-065 scoping |
| 2 | Shipment UI and order integration | DONE (local) — UI: shipments list, order shipments panel (add / cancel / declare lost / events), open-issue + carrier filters and indicator | O8 cascade under shipment locks, O9–O13 guards, `reasonRequiredFor`, `hasOpenException`/`carrierAccountId` filters, SHIPMENT/EXCEPTION timeline entries, SUPPORT scoped reveal (D6): `orders.test.ts` (21), `shipments.int.test.ts`, `exceptions.int.test.ts` |
| 3 | Carrier status CSV import and mapping | DONE (local) — UI: carriers, mapping editor (stale 409, re-evaluate), import wizard | T-023 import path, same file 409, all-duplicate 422 `NOTHING_TO_IMPORT`, mapping versions with stale 409, re-evaluation job (T-066) |
| 4 | Event application and deduplication | DONE | FR-021 `decideEvent` unit cases (out-of-order, sequence, UNMAPPED, illegal, no-change); T-068 reversal / RTO / ordering conflict |
| 5 | Exception rules and lifecycle | DONE (local) — UI: detail with server `allowedCommands`, dialogs, notes, history | T-069 lifecycle E1–E11 incl. 30-day reopen window; T-070 concurrent claim → one 200, one 409 `ALREADY_CLAIMED`; escalate up only; snooze ≤ 14 days; BS-15 unassign on member removal / role change via outbox |
| 6 | SLA and calendar engine | DONE (local) — UI: Settings → Business hours and SLA (OWNER edits, others read-only); `businessHours.test.tsx` | Unit: Friday closed, holidays, Cairo DST spring/autumn 2026, due-soon, all-closed fallback; integration: breach stamped once and kept after resolve; OWNER-only calendar/SLA PUT |
| 7 | Action Center and bulk actions | DONE (local) — UI: tabs with counts, keyboard map, drawer/full page, bulk results; `actionCenter.test.tsx` | Views Mine/Unassigned/Breached/All/Snoozed with counts, deterministic order, filter-bound cursor (`CURSOR_FILTER_MISMATCH`), FINANCE COD-only, bulk per-item results (`VERSION_CONFLICT`, `DUPLICATE`, `NOT_FOUND`), > 100 → 422 |
| 8 | Outbox relay and jobs | DONE | `worker.int.test.ts`: lease-expiry reclaim with owner-checked completion, exponential backoff → `DEAD` with sanitized error, idempotency-key dedup/requeue, relay once per consumer and repeated delivery is a no-op (`processed_events`) |
| 9 | Security, performance and E2E | DONE (local) — scale fixture with two workspaces PASS; E2E 26/26; hostile-file route test; review fixes F-7…F-11, F-16…F-21 | Migration upgrade check done (below). The first scale-fixture run FAILED on a real defect: the outbox relay's transaction expired at Prisma's 5 s default on a 2,000-row batch (two round trips per event × consumer). Fixed in `3d26ad4` (one set-based `INSERT … ON CONFLICT DO NOTHING`, explicit 60 s limit matching DR-042); `worker.int.test.ts` 4/4 PASS. Bulk Resolve…/Close issues added to the bulk bar (`3220eb2`, DR-041 gap) |
| 10 | Final review and documentation | DONE (local) | M3_REPORT, M3_FINAL_REVIEW, M3_RELEASE_READINESS; docs 05/06/07/08/09/12/18, traceability, README |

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
| Web typecheck / tests / lint / build | `npx tsc -p tsconfig.json --noEmit`, `npx vitest run` (apps/web), `npx eslint apps/web --max-warnings=0`, `npm run build -w apps/web` | PASS — 7 files, 69 tests (2026-11-10) |
| E2E, performance fixture | `npm run test:e2e`; `M3_SCALE=1 … scale-m3.int.test.ts` | Superseded by the final run on `d53788a`: M3_REPORT §5.1 and §5.2 |

## Decisions taken while building (to record in docs/18 and M3_REPORT)

- No SYSTEM auto O12/O13 order transitions in M3 (not in M3_PLAN); O13 is a guard on the manual CLOSE only.
- O13 treats RESOLVED exceptions as still open ("no non-terminal return or exception"): an order closes only when its exceptions are CLOSED.
- Timeline channel for ADAPTER/REEVALUATION shipment entries is `MANUAL`; `eventSource` is authoritative.
- Phone search stays OWNER/OPS; the SUPPORT scoped right covers reveal only.
- T-068 "COD allocations flagged" is M5 scope: NOT APPLICABLE in M3.
- Endpoint deviations from docs/07: `GET sla-policies` uses `workspace.read`; `GET carrier-accounts` uses `order.read`; extra endpoints listed in the route inventory test.
- Action Center deep link is `/w/{ws}/action-center/{exceptionId}` (one optional-segment route) rather than `/exceptions/{id}`; the default tab is "All open".
- `/` focuses the first filter (the exception list has no free-text search in M3). Mobile cards carry no inline actions; actions live in the detail page.
- The workspace index now lands every role on the Action Center.
- A support agent cannot resolve from ASSIGNED (E8 is OWNER/OPS `FALSE_POSITIVE` only): 409 `ILLEGAL_TRANSITION` with the allowed commands, not 403.

## Known blockers

None.
