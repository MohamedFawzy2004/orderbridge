# M4 progress log

Resume point for M4 work after interruptions. Update after every slice. Plan: [M4_PLAN.md](M4_PLAN.md).

## Current state (2026-11-11)

| | |
|---|---|
| Branch | `feature/m4-returns`, from `213facf` (M3 merge, `main` CI run 42980344966 green) |
| Pushed | No |
| Phase | API slices 1–6 done and tested locally; web slice next |
| Next exact action | Returns workspace UI (list, create flow, detail, policy settings), then E2E |
| Blocker | None |

## Slices

| # | Slice | Status | Evidence |
|---|---|---|---|
| 1 | Schema | DONE | Migration `20261111090000_m4_returns` applied to the test DB; DB-04 trigger test passes |
| 2 | Create with caps, policy | DONE | `returns.int.test.ts`: T-045, T-046, override, window, policy |
| 3 | Review, cancel, reopen | DONE | T-049, T-050, SUPPORT own-cancel, FINANCE/VIEWER 403 |
| 4 | Transit and receipt | DONE | T-047, linked shipment + worker consumer test |
| 5 | Inspection, resolution, close | DONE | T-048, T-051, T-052, MISSING rules |
| 6 | Order integration, RETURN_OVERDUE | DONE | Timeline RETURN entries, O13 guard, overdue sweep + auto-resolve |
| 7 | Web | NOT STARTED | |
| 8 | E2E, gates, review, docs | NOT STARTED | |

Local run, 2026-11-11, PostgreSQL 18.6 in Docker: `npm run test:integration` → 15 files, 156 passed,
1 skipped (the env-gated scale file). `npm run typecheck` clean.

## Open defects

None recorded yet.
