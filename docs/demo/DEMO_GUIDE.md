# Demo guide, walkthrough and video storyboard

| | |
|---|---|
| Date | 2026-11-22, Africa/Cairo |
| What | How to run the fictional OrderBridge demo on your own machine, what to show in it, and a storyboard for a short screen recording |
| Where it runs | **Locally only.** No hosted demo exists. A public demo needs hosting (DR-018, owner decision), HTTPS and a live smoke test first (doc 13, `DEMO_READY`) |
| Data | Fictional only. Two fictional merchants, five fictional staff accounts. No real person, merchant, store, carrier account or money |
| Evidence | Screens below are from [SS-01…SS-12](../milestones/m8-screenshots/ss/README.md), captured from this demo |

## 1. Run it

Needs Node 24, npm 11 and Docker Desktop, as in the [README](../../README.md#local-setup).

```bash
npm ci
npm run setup:env      # once: git-ignored .env with fresh random secrets
npm run db:up          # PostgreSQL 18 in Docker
npm run build
npm run demo:reset     # recreates only the orderbridge_demo database, then seeds it through the real API
npm run demo:start     # http://localhost:4173, demo mode on
```

- **Accounts:** `owner@`, `ops@`, `support@`, `finance@` and `viewer@demo.orderbridge.test`. They share one password, kept in the git-ignored `.demo/demo.env` that `demo:reset` writes. It is never committed or printed.
- **Reset at any time:** stop `demo:start`, then run `npm run demo:reset`. The reset refuses any database whose name does not end in `_demo`, and any database something is still connected to.
- **What demo mode changes:** a banner on every page says the data is fictional. Account, team and store-connection changes are refused with `DEMO_RESTRICTED` before anything runs. No email or storefront call leaves the process. The server refuses to start if the database holds any workspace that is not a demo workspace. The full list is in [DR-058](../18_DECISION_REGISTER.md), still PROPOSED.

## 2. Walkthrough (about 15 minutes)

Each step names the account to sign in with. Sign in to different roles in separate browser windows, or one after the other.

| # | Account | Where | What to show | Point to make |
|---|---|---|---|---|
| 1 | Operations manager | Action Center (opens first) | The queue, most urgent first; S1–S4 badges; two issues marked **Breached** (SS-01) | The question the product answers: what went wrong, who owns it, what happens next |
| 2 | Operations manager | Open an issue | The drawer: owner, SLA due time, linked order, notes. Try **Resolve** with empty fields to see "Required." (SS-03) | Nothing is closed without a resolution and a note |
| 3 | Operations manager | Report a problem | Enter an order number. An unknown number is refused before anything is saved | An issue is always tied to an order or a shipment (FR-023) |
| 4 | Operations manager | Orders › the WooCommerce order with store number 9102 (its OrderBridge number can change after a reset) | The storefront-conflict banner: the store cancelled an order already split into two parcels (SS-05) | Order, shipment, issue, return and COD each keep their own status. One never overwrites another |
| 5 | Viewer | Same order | Phone and street are masked; no action buttons (SS-06) | Roles are enforced by the server, not only hidden in the UI |
| 6 | Support agent | Returns › the partly approved return | 1 of 2 approved; recording 2 received is refused (SS-08) | Quantities can never exceed what was approved or delivered |
| 7 | Finance | COD › the statement in review | The short line: the carrier reported EGP 690.00 against EGP 740.00 expected (SS-09) | A short payment is never matched automatically. It goes to review with its reason |
| 8 | Finance | Same statement, review bar | **Approve** is disabled for the person who imported the statement, with the reason shown (SS-10) | Separation of duties, enforced by the API and the database |
| 9 | Owner | Switch workspace › Sahara Home Goods | 5,000 orders, filters, 50 rows at a time (SS-04) | Built for volume: keyset pagination, server-side filters |
| 10 | Owner | Overview | The KPI strip from the seeded history (first action, reconciliation in 23 h, return cycle 3 d), then **Shipments across Egypt**: switch the map between shipments, delivery performance and open issues | Every KPI and map value is counted by the server. The map shows shipments per governorate of the shipping address, not positions |
| 10a | Owner | Overview › map › choose Cairo, then **Open these shipments** | The governorate's breakdown by stage and carrier, then the Shipments list filtered to Cairo, the carrier, the stage and the window | A number on the Overview always leads to the records behind it |
| 11 | Owner | Team › Invite member | The invitation is refused with the demo-restriction message | Demo mode blocks account changes on the server |
| 12 | Owner | Audit log | Who did what, and when | Every sensitive action is audited |

**Dates on the Order Journey** follow each order's own timeline after every reset: placed, confirmed and moved before its shipment is created, and every carrier event after that (checked on the database by the demo E2E suite).

**What not to claim during a demo:**
- There is no real carrier connection. Bosta is an adapter target, and the carrier in the demo is simulated.
- The WooCommerce store in the demo is simulated. A real local WooCommerce run is documented separately (INT-WOO-V01).
- There is no live tracking. The Egypt map counts shipments by the governorate written in the shipping address; nothing on it is a position, route or GPS fix.
- Nothing is paid or refunded. A refund decision is a record, not a transfer.
- No real users have tried it yet. Usability sessions are NOT RUN ([study](../usability/USABILITY_STUDY.md)).

## 3. Video storyboard (2–3 minutes, not recorded yet)

**Status: NOT RECORDED.** This is a plan. A recording must come from the running demo, with the commit SHA stated in the description and a visible demo banner.

| Shot | Length | Screen | Voice-over (draft) |
|---|---|---|---|
| 1 | 0:00–0:15 | Action Center, operations manager, 1440 px | "Small online shops in Egypt run on cash on delivery. When a parcel goes wrong, someone has to notice, decide and follow up. OrderBridge puts every problem in one queue, most urgent first." |
| 2 | 0:15–0:35 | Open a breached issue; assign it; add a note | "Each issue has an owner and a deadline. Here the deadline has passed, so it is at the top." |
| 3 | 0:35–0:55 | Store order 9102 with the conflict banner and the order journey | "The store cancelled this order after it was handed to the courier. OrderBridge doesn't overwrite the delivery status. It opens an issue for a person to decide." |
| 4 | 0:55–1:20 | Return with one of two baskets approved; the refused quantity | "Returns follow their own steps. You can't receive more than was approved." |
| 5 | 1:20–1:50 | COD statement: the short line, then the disabled Approve button | "Courier statements are checked line by line. A short payment is never matched on its own, and the person who imported a statement can't approve it." |
| 6 | 1:50–2:10 | Sahara workspace, 5,000 orders, filters | "It is built for thousands of orders, not a handful." |
| 7 | 2:10–2:30 | Overview KPIs, then the audit log | "Every number comes from what actually happened, and every action is recorded." |
| 8 | 2:30–2:40 | Demo banner close-up; text card | "Fictional data. Portfolio project. Not a hosted service." |

**Recording rules:** 1440×900 browser window; reset the demo just before recording; no real names, emails or phone numbers on screen; no edited UI or composited screens.

## 4. Screens

A hands-on version of this walkthrough, with expected results to tick, is the [owner acceptance checklist](../OWNER_ACCEPTANCE_CHECKLIST.md).

Desktop and phone captures of the running demo, each recorded with its browser, viewport and commit:

- **SS-01…SS-12:** the UX-spec screenshot cases, desktop and phone, each with axe and overflow checks. [SS README](../milestones/m8-screenshots/ss/README.md)
- **Final closure set (latest, dark design):** clean 1440×900 and 1920×1080 viewports of every screen, the three map modes, a selected governorate and its drill-down, the status flow and the carrier heatmap. [Index](../milestones/final-closure-screenshots/README.md)
- **The ten main surfaces:** 360, 390, 768, 1024, 1440 and 1920 px, with zoom, keyboard, reduced-motion and RTL checks. [m8-screenshots](../milestones/m8-screenshots/)
