# M5 plan — COD reconciliation

| | |
|---|---|
| Date | 2026-11-15 |
| Authorization | "ORDERBRIDGE — FINAL PROJECT COMPLETION" (owner, 2026-11-15); money model approved in one consolidated request (PROJECT_COMPLETION_PROGRESS §1) |
| Requirements | FR-037…FR-044, US-034…US-040, docs/02 §6.5 and §7, docs/06 §4.5, docs/07 §3.7, tests T-001…T-020 and T-063 |
| Decisions in force | DR-004, DR-006 (approved 2026-11-15), DR-009 (MFA, M7), DR-015/DR-049 (portfolio build, interviews gate a real pilot), F-04, F-05, F-29 (approved 2026-11-15) |

## 1. Scope

Built: fee agreements; statement upload → preview → commit; deterministic matching runs; line decisions (accept discrepancy, mark final settlement, manual match, unmatch, reject, dispute); allocations; derived settlement (final and provisional); adjustments with their own review; statement review submit → return/approve → finalize with separation of duties; immutable history; reconciliation CSV export; COD exceptions (`COD_DISCREPANCY`, `COD_NOT_REMITTED`); web screens SCR-13, SCR-14, SCR-15, fee agreements in carrier settings, COD lane in the order journey and a settlement panel on the order.

Not built: any payment, bank transfer, refund transfer, write-off or FX; fee models other than `COLLECT_FULL_DEDUCT_FEES`; MFA step-up for approval (DR-009, M7); the generic async export job (FR-052, M7); KPI-05 tile (M7).

## 2. As-built details to record as DR-052 (within the approved rules)

| # | Detail | Why |
|---|---|---|
| a | **Expected collection per shipment** = the order's `cod_amount_due_minor` when the order has exactly one outbound shipment that is not `CANCELLED`; otherwise the expectation is unknown (reason `MULTIPLE_SHIPMENTS`). Prepaid orders (COD due 0) have no COD expectation (reason `NOT_COD_SHIPMENT`) | Shipments carry no amounts (M3); guessing a split is forbidden (CLAUDE.md §7) |
| b | **Fee agreement versions** are append-only and ordered by `effective_from`; the version in force on a date is the latest with `effective_from ≤ date`. A new version may not start on or before a date already covered by a finalized statement. Replaces the docs/06 exclusion constraint with `unique(carrier_account_id, effective_from)` | Same guarantee (no overlap, no change of a finalized past) without `btree_gist` |
| c | **Delivery date** for fee and window purposes = the occurred-at time of the applied `DELIVERED` event, as a date in the workspace timezone | Shipments have no delivered-at column |
| d | **Allocations** may only be created or removed while the statement is `DRAFT`; afterwards the DB rejects any change (DB-05, DB-07). Undo before approval deletes the allocation; the line's decision history and the audit log keep the trail | Simpler than reversal rows while nothing is final |
| e | **Lines with an unknown expectation** (`FEE_UNKNOWN`, `MULTIPLE_SHIPMENTS`, `NOT_COD_SHIPMENT`, `CURRENCY_MISMATCH`) can only be rejected, or re-matched after the cause is fixed; accepting them is refused (F-05) | No amount is ever assumed |
| f | **Duplicate lines** (same line key, or same row fingerprint without a key, already in another committed statement) are stored with `duplicate_of_line_id`, flagged `DUPLICATE_LINE`, and can never be allocated | T-006: counted once; history kept |
| g | **COD exceptions**: `COD_DISCREPANCY` opens when a finalized statement leaves a shipment `SHORT_PAID`, `OVERPAID` or `REVERSED`, and resolves when a later finalization makes it `COMPLETE`; `NEEDS_REVIEW` lines are handled in the reconciliation workspace, not as exceptions. `COD_NOT_REMITTED` opens for a delivered COD shipment with no allocation after the agreement's settlement window (default 14 days) and resolves on allocation | Avoids one exception per routine partial payment |
| h | **Return after payout (T-010)**: when a refund decision is recorded for a return whose outbound shipment has finalized allocations, a `DRAFT` adjustment proposal of minus the refund amount is created (source `RETURN_REFUND_DECISION`, creator SYSTEM). FINANCE reviews it like any adjustment | Compensating entry, never an edit |
| i | **Export** is a synchronous CSV download per statement (`GET …/cod/statements/{id}/export`), formula-safe (T-063); the generic async export job stays FR-052/M7 | Smallest change that meets FR-044 |
| j | **Statement header total** is entered in the upload form (optional) and compared with Σ line net amounts; a difference flags every line `STATEMENT_TOTAL_MISMATCH` | Carrier CSVs put totals in footers or not at all |

## 3. Slices (each: schema → API → tests → UI)

1. Migration `m5_cod`: enums, 7 tables, triggers (immutability, SoD checks, allocation cap, append-only), grants.
2. Contracts: COD schemas, problem codes, reason codes; settlement derivation and fee math in `@orderbridge/contracts` (pure, unit + property tests T-019, T-020).
3. Fee agreements API (FR-038).
4. Statement import: upload, preview (mapping, exact parsing, diagnostics, header total), rows, commit, discard (FR-037).
5. Matching run engine (FR-039) and settlement read model (FR-040).
6. Line decisions (FR-041) and adjustments (FR-042).
7. Review/approve/finalize with SoD and snapshot hash (FR-043); DB-level tests T-017, T-018; concurrency T-013.
8. Export (FR-044, T-063); COD exception rules; return-refund adjustment proposal.
9. Web: statements list, import wizard, reconciliation workspace, fee agreements, order COD lane and settlement panel (lazy chunks; bundle budget 560 KiB).
10. E2E journey with axe; OpenAPI; docs (02, 06, 07, 09, 10, 12, 18, traceability); M5 report.
