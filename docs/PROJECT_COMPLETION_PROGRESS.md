# OrderBridge — project completion progress

Resume file for the "FINAL PROJECT COMPLETION" authorization (owner, 2026-11-15). A new session reads this first and continues from **Next exact action**. Never restart completed work.

| | |
|---|---|
| Scope | Close PR #5 and PR #6, then M5 → M6 → M7 → M8. Nothing after M8. ClientFlow is out of scope |
| Current milestone | M6 — WooCommerce integration (building) |
| Branch / worktree | `feature/m5-cod` in `D:\Projects\OrderBridge` |
| Last completed commit | see `git log -1` on the branch; merges below |
| Updated | 2026-11-15 |

## 1. Approvals given (2026-11-15, one consolidated request)

| Item | Decision |
|---|---|
| Merge order | PR #6 first, then main merged into PR #5, CI green on the new head, then PR #5; merge commits only |
| UI decisions (PR #5, CONTROL_TOWER.md §5) | All four approved: Overview is the interim SCR-04; KPI-01…08 built in M7; aggregate endpoint deferred to M7 if measured; geographic map deferred until reliable, privacy-reviewed location data exists. Premium UI direction frozen after PR #5 |
| DR-004 | EGP only; other currencies → `CURRENCY_MISMATCH`, no FX |
| DR-006 | Approver ≠ importer (OWNER or FINANCE); one-person workspaces need a second member |
| F-04 | `settlement_status` counts finalized batches and finalized adjustments only; `provisional_status` also counts committed batches; UI labels provisional |
| F-05 | New derived status `EXPECTATION_UNKNOWN`; never COMPLETE; blocks submit |
| F-29 | `disputed_at` on statement lines; KPI-05 excludes disputed lines |
| Fee model | `COLLECT_FULL_DEDUCT_FEES` only: fixed fee + percent of COD in basis points, half-up; failed-delivery fee, VAT and other deductions → `UNCONFIGURED_DEDUCTION` |
| Parsing | Integer piasters; > 2 decimals = row error (no rounding mode in M5); absent ≠ zero |

## 2. Merges

| PR | Merge commit | main CI |
|---|---|---|
| #6 SEC-003 throttle slot fix | `a4a77e1` (2026-11-15 07:30 UTC) | run 43690241499 — success |
| #5 Hybrid Premium Control Tower UI | `f5f542d` (2026-11-15 07:37 UTC; PR head `a769dda`, CI 43690263715 green) | run 43690774938 — success |

## 3. Milestone checklist

- [x] PR #6 merged, main CI green
- [x] PR #5 merged, main CI green
- [x] M5 COD reconciliation ([plan](milestones/M5_PLAN.md), [report](milestones/M5_REPORT.md))
  - [x] Slices 1–10 built: migrations (3), rules, fee agreements, import, matching, decisions, review/SoD/finalize, adjustments, export, COD exceptions, refund proposals, web screens, E2E, docs
  - [x] Local gates green (M5_REPORT §5.1); T-001…T-020 and T-063 PASS (docs/10 §4.1)
  - [x] Committed on `feature/m5-cod`; evidence screenshots reviewed (found and fixed D-6 … D-8, M5_REPORT §5.3)
  - [x] Pushed (owner approval 2026-11-15); PR #7 opened; CI run 43734102266 on `9d4577f` green (M5_REPORT §5.4)
  - [x] Owner approved DR-052 (a)–(p) and the evidence push (2026-11-15)
  - [x] CI green on `ddebf67` (run 43735619510); owner approved merge; merged as `a786d44` (PR #7, 2026-11-15 17:25 UTC)
  - [x] Main CI on `a786d44` (run 43741030157) — success (both jobs: lint/types/unit/security/build; integration + E2E)
- [ ] M6 WooCommerce integration ([plan](milestones/M6_PLAN.md))
  - [x] Branch `feature/m6-woocommerce` from `a786d44`; plan written
  - [x] Owner approved D-1…D-4 (DR-016, DR-053), 2026-11-15
  - [ ] Slices 1–10 (M6_PLAN §3) — all commits local, nothing pushed
    - [x] 1–2 schema, secret box, SSRF guard, Woo client, normalizer (`d0e65fd`)
    - [x] 3–4 connection API and signed webhook receiver (`64d2c20`); fixed a double-counted rate limit found by T-043
    - [x] 5 inbox processor, storefront conflicts, unmapped status (`b9bd126`); 15 integration tests, 7/7 mutations killed
    - [x] 6 backfill with cursor, overlap, 20-page cap, Retry-After, CREDENTIAL_ERROR (`3392fc5`); 7 tests, 9/9 mutations killed; full integration suite 231 passed, 1 skipped (pre-existing skip)
    - [x] 7 failed-job console API, poison → QUARANTINED, T-030 (`86b0611`); 7 tests, 9/9 mutations killed
    - [x] 8 web screens (017ff4a) · [x] 9 INT-WOO-V01 (local, M6_INT_WOO_V01.md) · [ ] 10 docs and evidence
- [ ] M7 hardening, QA, performance, KPI-01…08, premium UI acceptance review (concepts 3 and 6)
- [ ] M8 demo, documentation, release passport

## 4. Blockers

- None at the moment. Docker Desktop was started by Claude on 2026-11-15 (container `orderbridge-db-1` healthy).

## 5. Next exact action

Slices 8 and 9 are done on `feature/m6-woocommerce` (local store: `node tools/woocommerce-local/woo.mjs setup`; evidence in docs/milestones/M6_INT_WOO_V01.md). Next: slice 10 (docs 06/07/08 incl. Template E from M6_INT_WOO_V01, 09/10/12/18 DR-054, traceability, `npm run openapi`, M6 report, screenshots), then gates and the consolidated review. DR-054 as-built list so far:
- storefront commercial edits are never applied (M2-D3 item freeze); recorded as revision + STOREFRONT_CONFLICT
- storefront cancel blocked by any live shipment (no system shipment cascade)
- customer row holds the latest storefront address (no per-order address column; the raw payload keeps the snapshot)
- "completed" without shipment evidence: CONFIRMED with the note as the history reason
- "completed" on an order OrderBridge has ON_HOLD releases the hold (found by INT-WOO-V01, F-1)
- Egyptian governorate codes from WooCommerce (EGC…) are shown as names (INT-WOO-V01, F-2)
- WooCommerce's ping is unsigned: answered 200, not stored; no separate "Test connection" action (connect and rotate make the test call)
- disable is terminal and the same store URL cannot be reconnected (V1.1 candidate)
- initial JS bundle at 99.0% of budget (R-031)
- SYNC_FAILURE opens after 3 consecutive transient failures, at once on a permanent or credential failure; it is not auto-resolved on recovery (docs/02 §6.3)
- key rotation keeps the failure count and queues a backfill
- backfill reads ≤ 20 pages per run; PARTIAL is continued by the scheduler; first run reaches 30 days back
- store address re-checked against SSRF rules on every run
- `order.deleted` deliveries are ignored; an integration disabled after acceptance → inbox IGNORED
- jobs console filter `RETRYING` replaces docs/07 `FAILED` (no stored FAILED state); poison jobs QUARANTINED at once; dead-lettered inbox jobs show in the console but do not open SYNC_FAILURE
