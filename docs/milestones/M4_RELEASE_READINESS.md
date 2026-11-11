# M4 release readiness: push, pull request and merge

| | |
|---|---|
| Date | 2026-11-11, Africa/Cairo |
| Author | Claude Code (implementer). **Self-assessment**, not an independent audit. No score or rating is given |
| Authorization | "ORDERBRIDGE — M4 COMPLETE EXECUTION" and "M4 EXECUTE, FINISH & VERIFY" (owner, 2026-11-11) |
| Companions | [M4_REPORT.md](M4_REPORT.md) (acceptance and evidence), [M4_FINAL_REVIEW.md](M4_FINAL_REVIEW.md) (findings), [M4_PROGRESS.md](M4_PROGRESS.md) |

The project is **not production-ready**. This document covers only pushing the M4 branch, opening its pull request, and the later merge decision. Nothing is deployed.

## 1. Branch and commits

- Branch `feature/m4-returns`, from `main` `213facf` (M3 merge; `main` CI run 42980344966 green). Pushed 2026-11-11 with owner approval; pull request MohamedFawzy2004/orderbridge#4.
- Code commits: `6893ad6` (API), `747c441` (web), `690aa4e` (review fixes), `033fc1f` (review test F-7); then documentation and screenshot commits.
- One additive migration: `20261111090000_m4_returns`. M1–M3 migrations unchanged.

## 2. Decisions

| Decision | Status |
|---|---|
| DR-049 (DR-015 interviews): build M4 on fictional data; interviews are a hard gate before any real-customer pilot | **APPROVED** 2026-11-11 |
| DR-007 decisions only: refund decision, exchange instruction, store-credit note, no action; no money movement | **APPROVED** 2026-11-11 |
| DR-008 no photo attachments in MVP | **APPROVED** 2026-11-11 |
| DR-050 order-level return basis; manager override with reason | **APPROVED** 2026-11-11 |
| DR-051 as-built workflow details (reopen target, re-recorded decision supersedes, in transit only via linked shipment, full-quantity approval, wrapping settings tabs) | **APPROVED** 2026-11-11 (owner, with the merge) |

## 3. Scope check

- US-028…US-033, FR-029…FR-036, R1…R13 and T-045…T-052: implemented and tested (M4_REPORT §1).
- Not in this branch: COD adjustments and reconciliation (M5; T-010 not applicable), WooCommerce (M6), photos (DR-008), automatic exchange orders, any payment, refund transfer or deploy. No AI features, no new dependency, no new service.
- Copy never claims money moved ("Decision recorded — no money has been transferred.") or legal rights (policy screen: "They are not the customer’s legal rights; check the law that applies to you separately.").

## 4. Security

docs/09 §12: BOLA, BFLA (71 paths / 81 operations), scoped SUPPORT cancel, quantity races, stale versions, money checks, history tampering, contact masking, worker consumer — all TESTED against real PostgreSQL. Secret scan clean; no real customer data (every fixture and E2E record is invented and labelled fictional).

## 5. Test evidence (local)

All on code commit `033fc1f`, 2026-11-11 18:27–18:33 (Africa/Cairo), one gate after another on the machine in M4_REPORT; uncommitted at the time: documentation only.

| Gate | Result |
|---|---|
| Format, lint (0 warnings), typecheck | PASS |
| Unit | 238/238 (scripts 5, contracts 5, API 141 in 9 files, web 87 in 10 files), 0 skipped |
| Integration, real PostgreSQL 18.6 | 158 passed, 1 skipped (opt-in M3 scale fixture, run separately: PASS), 0 failed, 101 s |
| E2E, Playwright 1.64.1 + Chromium | 29 passed, 4 skipped (opt-in screenshot specs), 0 failed, 2.7 min |
| OpenAPI drift | PASS, 71 paths / 81 operations |
| Secret scan / dependency review / audit | 295 files, no findings / 51 reviewed, no new dependency / 0 high or critical (10 moderate, dev-only, R-012) |
| Build / bundle | PASS / 540.5 of 560 KiB raw (168.6 KiB gzip) |

A skipped test is not counted as passed. None of this is CI evidence (§9).

## 6. Browser and accessibility limits

Automated: axe on every M4 screen in the journeys, keyboard paths in dialogs, focus on the return's `<h1>` after load, no horizontal overflow at 320–1920 px for the shell and 360/390/768 for the returns screens. **Not tested:** what a screen reader speaks, manual RTL review of the returns screens, real browser zoom, slow or offline network, browsers other than Chromium. Impeccable not run (A-1).

## 7. Migrations

Upgrade check on a new isolated database with 209,698 fictional rows (M3 scale fixture): M4 applied in 446 ms, all M1–M3 row counts unchanged, hand-written FKs kept (M4_REPORT §5.3). Forward-only, like M1–M3. Rollback before merchant data exists: drop the 6 new tables in reverse dependency order and `exceptions.return_id`.

## 8. Performance

M3 scale fixture passes on M4 code (Action Center p95 ≤ 1 s asserted; 377 s run). Returns lists not measured at volume (F-13). Bundle 540.5 of 560 KiB (R-031).

## 9. CI status

**PASS** on `678600b` (code and evidence as reviewed): run 43060742846, attempt 2, on `678600b`: lint, types, unit, security, build PASS; migrations on an empty database PASS; integration 158 passed, 1 skipped (opt-in scale fixture), 0 failed; E2E 29 passed, 4 skipped (opt-in screenshot specs), 0 failed. Attempt 1 failed before E2E because the runner could not resolve the Ubuntu package mirror while installing Playwright's system packages (integration had passed: 158 / 1 skipped); only that job was re-run, with no code change. This documentation commit, which records the decision and this result, gets its own CI run; the merge waits for it to be green.

## 10. Outstanding debt (tracked separately)

| Item | Status |
|---|---|
| R-032 Prisma relation loading overlaps queries in transactions (pg 9 blocker), pre-existing (F-4) | Open (M7) |
| R-033 refund decisions have no COD adjustment until M5 | Open until M5 |
| R-031 bundle at 96.5 % of budget | Open (before M5 screens) |
| R-001 / DR-015 merchant interviews NOT CONDUCTED | Open; gate before any real-customer pilot |
| E-1, E-2, E-3, E-4, R-026, R-012, A-1 | Unchanged from M3 |
| F-9 … F-14 (API cap wording, timeline link, extra request, label alignment, returns list at volume, pre-approval limit wording) | Open (M7) |
| Scratch databases `orderbridge_m2_upgrade_check`, `orderbridge_m2_mp_upgrade_check`, `orderbridge_m3_upgrade_check`, `orderbridge_m4_upgrade_check`, `orderbridge_m4_scale_upgrade_check` (fictional data) | Left in the local container until the owner says to drop them |

## 11. Push and open the pull request: GO / NO-GO

**GO, subject to owner approval.** All local gates pass on `033fc1f` (§5); every confirmed High or Medium M4 finding is fixed (M4_FINAL_REVIEW); no open finding is a security, tenancy, money or data-loss defect. Pushing needs the owner's explicit approval (CLAUDE.md §12).

## 12. Merge the pull request: GO / NO-GO

**GO.** The owner approved DR-051 and the merge on 2026-11-11, after CI passed on `678600b` (§9). Condition kept: CI green on the final pushed SHA (this documentation commit) before merging. Nothing is deployed.

## 13. Start M5: GO / NO-GO

**NO-GO** until M4 is merged, `main` CI is green after the merge, and the owner separately authorizes M5.
