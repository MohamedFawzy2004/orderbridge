# M4 progress log

Resume point for M4 work after interruptions. Update after every slice. Plan: [M4_PLAN.md](M4_PLAN.md).

## Current state (2026-11-11)

| | |
|---|---|
| Branch | `feature/m4-returns`, from `213facf` (M3 merge, `main` CI run 42980344966 green) |
| Commits | `6893ad6` API, `747c441` web, `690aa4e` review fixes, then the remaining review test and documentation commits (see `git log`) |
| Pushed | No |
| Phase | M4 implemented and reviewed (M4_FINAL_REVIEW F-1…F-13); local gates in M4_REPORT §5.1 |
| Next exact action | Owner approval to push `feature/m4-returns` and open the PR (M4_RELEASE_READINESS §11) |
| Blocker | None in code. Waiting on the owner for the push approval |

## Slices

| # | Slice | Status | Evidence |
|---|---|---|---|
| 1 | Schema | DONE | Migration `20261111090000_m4_returns`; upgrade check on 209,698 fictional rows (M4_REPORT §5.3) |
| 2 | Create with caps, policy | DONE | `returns.int.test.ts`: T-045, T-046, override, window, policy |
| 3 | Review, cancel, reopen | DONE | T-049, T-050, SUPPORT own-cancel, FINANCE/VIEWER 403 |
| 4 | Transit and receipt | DONE | T-047, linked shipment + worker consumer test |
| 5 | Inspection, resolution, close | DONE | T-048, T-051, T-052, MISSING rules |
| 6 | Order integration, RETURN_OVERDUE | DONE | Timeline RETURN entries, O13 guard, overdue sweep + auto-resolve |
| 7 | Web | DONE | `returns.test.tsx` (13), list/create/detail/policy screens, order panel |
| 8 | E2E, gates, review, docs | DONE (local) | `returns.e2e.ts` (3 journeys); M4_REPORT, M4_FINAL_REVIEW, M4_RELEASE_READINESS; docs 05/06/07/09/12/18, traceability, README |

## Open defects

None blocking. Open low items: M4_FINAL_REVIEW F-4 (pre-existing, R-032), F-9…F-13.

## If interrupted

1. `git status` and `git log --oneline 213facf..HEAD` on `feature/m4-returns`.
2. Gate runner: run the commands in M4_REPORT §5.1 one after another (never integration and E2E at the same time; never with the scale fixture).
3. Nothing is pushed until the owner approves.
