# SS-01…SS-12: screenshot test cases (M8)

These are the twelve screenshot cases from `docs/04_UX_SPECIFICATION.md` §9. All were captured
from the **running fictional demo**: the built app served by `npm run demo:start`
(`DEMO_MODE=true`) after `npm run demo:reset`. Each role signed in with its own account, in its own
browser context. Nothing was mocked or edited afterwards.

- **Spec:** [`e2e/demo/ss-cases.demo.ts`](../../../../e2e/demo/ss-cases.demo.ts)
- **Command:** `npm run build`, then `DEMO_SCREENSHOTS=1 npx playwright test -c playwright.demo.config.ts ss-cases`
- **Capture:** see [`metadata.json`](metadata.json) for the commit, browser and time. The run used a
  clean checkout of `6defe1d` (`workingTreeDirty: false`; recaptured after the `8744a4e` fixes) in Chromium 156.0.8078.4, locale en-GB,
  time zone Africa/Cairo, on 2026-11-22.
- **Checks on every capture:** the page must not scroll sideways, and axe (WCAG 2.0/2.1/2.2 A and
  AA tags) must report nothing. **Result: 12 of 12 passed with no findings.** axe cannot check
  everything; manual screen-reader testing is still NOT RUN (A-05).
- **Data:** all fictional. Nile Crafts Demo Store (24 orders) and Sahara Home Goods (5,000 CSV
  orders). No real person, merchant, store or money.

| ID | Screen | Role | Viewport | State shown | File |
|---|---|---|---|---|---|
| SS-01 | SCR-05 Action Center | Operations manager | 1440×900 | Default view; S1–S4; two issues past their SLA ("Breached") | [SS-01.png](SS-01.png) |
| SS-02 | SCR-05 Action Center | Support agent | 360×780 (full page) | Phone cards | [SS-02.png](SS-02.png) |
| SS-03 | SCR-06 Exception drawer | Support agent | 1440×900 | Resolve form saved empty: "Required." under Resolution and Note | [SS-03.png](SS-03.png) |
| SS-04 | SCR-07 Orders list | Owner | 1920×1080 | 5,000-order workspace; filters: source CSV, status Confirmed, placed from a date (2,558 match) | [SS-04.png](SS-04.png) |
| SS-05 | SCR-08 Order detail | Operations manager | 1024×768 (full page) | One store order in two parcels; the store then cancelled it, so a storefront-conflict banner links to EX-1012 | [SS-05.png](SS-05.png) |
| SS-06 | SCR-08 Order detail | Viewer | 390×844 (full page) | Masked phone and street; no status, shipment, note or contact actions | [SS-06.png](SS-06.png) |
| SS-07 | SCR-09 Import preview | Operations manager | 1440×900 (full page) | 200 rows: 195 ready, 3 errors, 2 duplicates, each with its reason | [SS-07.png](SS-07.png) |
| SS-08 | SCR-12 Return detail | Support agent | 768×1024 | 1 of 2 baskets approved; recording 2 received is refused with the cap | [SS-08.png](SS-08.png) |
| SS-09 | SCR-15 Reconciliation line | Finance | 1440×900 | Short payment: carrier reported EGP 690.00, expected EGP 740.00; decision dialog | [SS-09.png](SS-09.png) |
| SS-10 | SCR-15 Review bar | Finance | 1440×900 (full page) | Statement in review; **Approve** disabled for the member who imported it, with the reason shown | [SS-10.png](SS-10.png) |
| SS-11 | SCR-05 Action Center | Operations manager | 1440×900 | Mirrored layout (`dir="rtl"`) | [SS-11.png](SS-11.png) |
| SS-12 | SCR-04 Overview | Owner | 320×256 (full page) | 400 % zoom of a 1280×1024 window; KPIs and charts reflow into one column | [SS-12.png](SS-12.png) |

## What these captures do not show, and what to know when reading them

- **SS-11 is not an Arabic screen.** The app has no Arabic copy and no pseudo-locale yet (Arabic strings
  are V1.1 in `docs/02_REQUIREMENTS.md`, ADR-0008). SS-11 sets `dir="rtl"` on `<html>` with the English copy. The layout mirrors
  correctly. In this English-in-RTL capture the bidi algorithm moves some punctuation and numbers,
  for example ".Demo" and "days ago 3". That is how English text behaves in an RTL paragraph; it
  says nothing about Arabic copy. A review with Arabic text belongs with the Arabic copy itself (V1.1, ADR-0008).
- **Full-page phone captures show the bottom navigation in the middle of the page** (SS-02, SS-06,
  SS-12). The bar is fixed to the bottom of the viewport, and a full-page capture stitches the
  page together under it. On a phone it stays at the bottom of the screen.
- **SS-04** shows the 5,000-order workspace with a date filter, so 2,558 orders match. The list
  loads 50 rows at a time.
- **SS-03, SS-08 and SS-09** show a dialog in front of a page. The dialog backdrop now dims the
  drawer as well (fixed in `78e5369` after the first capture showed the drawer bright).

## Findings from reviewing the captures

| # | Severity | Finding | Status |
|---|---|---|---|
| 1 | P2 | SCR-08 had no storefront-conflict banner (doc 04). | **Fixed** (`5b52a14`), unit-tested, shown in SS-05 |
| 2 | P3 | A form dialog opened from the issue drawer left the drawer bright behind its backdrop. | **Fixed** (`78e5369`) |
| 3 | P3 | Shipments phone cards scrolled sideways by up to 12 px at 400 % zoom (long label next to a status badge). | **Fixed** (`7e7304b`); reflow check now clean |
| 4 | P3 | Overview KPIs showed medians of 0 min because the seed ran every workflow within seconds. | **Fixed in the seed** (`78e5369`, `5d4dfc7`): 20 min first action, 23 h reconciliation, 3 d return cycle |
| 5 | P3 | Order detail at 1024 px: the Items table is wider than its column, so "Line total" is cut off until you scroll. It is a labelled, keyboard-focusable scroll region (doc 04), but nothing shows that it scrolls. | **Fixed** (`8744a4e`): cards or table chosen by the panel's width (container query), not the window's |
| 6 | P3 | Copy: "At most 1 were approved." (should be singular for 1). | **Fixed** (`8744a4e`): "Approved: 1. Enter that number or fewer." |
| 7 | P3 | The timeline calls a store cancellation after pickup "Store and carrier disagree"; the issue title is more precise. | **Fixed** (`8744a4e`): "Store changed a shipped order" (doc 02: storefront change after fulfilment) |
| 8 | Note | With two parcels on one order, the COD panel says "Expected amount unknown: more than one shipment could match". This is deliberate: OrderBridge never guesses which parcel the cash belongs to (CLAUDE.md §7). | By design |
