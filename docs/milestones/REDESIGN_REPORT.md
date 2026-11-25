# Premium visual redesign — report

**Status:** MERGED. Implemented on `feature/premium-visual-redesign` and merged to `main` as `ecfd425` ([PR #14](https://github.com/MohamedFawzy2004/orderbridge/pull/14), 2026-11-24). Not deployed. *(Updated 2026-11-24; this line said "not merged" before the merge. Superseded visually by the final signature, [FINAL_SIGNATURE_REPORT](FINAL_SIGNATURE_REPORT.md).)*
**Date:** 2026-11-23 · **Code commit:** `b80b835` · **Baseline ("before"):** main `975971e`
**Scope:** frontend presentation only. No API, schema, permission, KPI formula, COD rule or backend change; `git diff 975971e..HEAD` touches only `apps/web`, `e2e` and `docs`.

## What changed

| Area | Result |
|---|---|
| Overview (Control Tower) | Hero band; five large KPI cards then a compact row (KPI-01 … KPI-08 kept, values and windows from the server); comparison with the server's `period=previous` (points for ratios, faster/slower, more/less in the same currency; none for live, missing or cross-currency values); definitions behind accessible "What … counts" buttons; no KPI sparklines because the API keeps no per-day history. |
| Operations map | Abstract delivery-flow network, labelled **Not live tracking**: fixed stage slots, curved routes, node size by count, carrier and "open issues only" filters, legend, stage details, stacked bar with every number as text (the only form on phones), carrier × stage table. |
| Operations intelligence | Order and shipment health, SLA performance (KPI-01 this vs last week), carrier performance (a share, not a success rate), COD reconciliation insights (OWNER/FINANCE only; other roles see "Not available for your role" and no request is sent), exception mix, returns overview, recent issues table. Each panel names its source, window and denominator. |
| Order command center | Hero with status and payment badges and summary tiles; tabs Overview / Shipments / Returns / COD / Activity (deep-linkable `?tab=`, arrow keys, Home/End; COD only for a COD order and `cod.read`); journey lanes kept separate (ADR-0005); sticky action rail (status actions, open issues, customer). A refund decision is still labelled a decision, not a transfer. |
| Shell | Indigo sidebar with brand mark, grouped navigation (Operate, Finance, Workspace), counters; header with workspace switcher, section breadcrumb, order search, user menu. |
| Other screens | Inherit the tokens, panels and tables; Team, Settings and Audit get the Workspace eyebrow; Settings tabs on a card surface. |
| Design system | `DESIGN_SYSTEM.md` §10; new tokens covered by the contrast tests. |

## Evidence

Environment: Windows 11 Home, Node v24.19.0, Chromium 156.0.8078.4 (Playwright), PostgreSQL in Docker (`orderbridge-db-1`). Machine: 16 GB RAM; slower once Docker Desktop was running.

| Check | Command | Result |
|---|---|---|
| Types | `npm run typecheck` | DONE — 0 errors |
| Lint | `npx eslint . --max-warnings=0` | DONE — 0 problems |
| Format | `npx prettier --check .` | DONE — clean |
| Unit (all workspaces) | `npm run test:unit` | DONE — scripts 26/26, contracts 25/25, API 294/294, web 240/240 |
| Integration (real PostgreSQL) | `npm run test:integration` | DONE — 328 passed, 1 skipped (opt-in `M3_SCALE=1` scale fixture), 0 failed |
| E2E | `npx playwright test` | DONE — 38 passed, 0 failed, 8 skipped (opt-in screenshot specs and WooCommerce-local; skipped is not passed) |
| Build and bundle | `npm run build` · `npm run check:bundle` | DONE — initial JS 534.4 KiB raw / 166.8 KiB gzip (budget 560 KiB) |
| Contrast | `apps/web/src/design/contrast.test.ts` | DONE — 56/56 |
| After screenshots | `DEMO_SCREENSHOTS=1 SCREENSHOT_SET=redesign-screenshots npx playwright test -c playwright.demo.config.ts screenshots` | DONE — 82 shots from a clean checkout of `b80b835`; 54 checks, 0 findings: axe clean on 33 scans, no overflow on 18 reflow checks (200 % and 400 %), first Tab stop "Skip to main content", 0 of 25 Tab stops without a visible indicator, 0 finite animations running under reduced motion |

Screenshots: before `docs/milestones/m8-screenshots/`, after `docs/milestones/redesign-screenshots/` (same file names, widths 360/390/768/1024/1440/1920, RTL at 1440/390, `metadata.json`).

## Defects found and fixed during verification

1. 200 % text overflowed the order page (E2E text-size smoke) and the Overview: layouts now use container queries (rem-based), not viewport breakpoints.
2. axe `label-content-name-mismatch` (WCAG 2.5.3) on the workspace switcher (every page) and the eight network nodes: names now come from visible plus sr-only text. Node names also use the singular for one shipment.
3. Journey timestamps ran together at 1440 with the rail beside them: lane labels sit above the steps until the lane is 48rem wide.
4. The header search slid over the workspace switcher at 1024: they now share the space and the switcher truncates.

## Open items

- Owner review of the redesign and the decision to push and open a PR.
- RTL is checked with `dir="rtl"` and English copy, which reorders some numbers ("min 22", "of 2 2"); the m8 baseline shows the same. A real Arabic bundle is still needed to judge RTL typography.
- Manual screen-reader sample of the new Overview and order tabs: NOT RUN.
- Full-page phone captures show the fixed bottom navigation and the sticky sidebar mid-page; capture artifacts, also in the baseline.
- Web unit tests timed out under default parallelism while the machine was loaded; they passed with `--maxWorkers=2` and later at default parallelism (240/240). No timeout was raised.
