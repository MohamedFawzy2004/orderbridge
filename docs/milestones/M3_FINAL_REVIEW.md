# M3 final review

| | |
|---|---|
| Date | 2026-11-10 |
| Scope | Branch `feature/m3-shipments-exceptions` (`2b04f41..HEAD`) against the M3 authorization, CLAUDE.md, [M3_PLAN.md](M3_PLAN.md) and the approved decisions D1–D10 |
| Author | Claude Code, the implementer. **Self-review**, not an independent audit. No score or rating is given |
| Companion | [M3_REPORT.md](M3_REPORT.md) (acceptance criteria and evidence), [M3_RELEASE_READINESS.md](M3_RELEASE_READINESS.md) |

## 1. Findings from the review pass and what was done

Found by running the scale fixture, the Playwright suite, the secret scan and by checking docs against code. Every fix has a test that fails without it, except where noted.

| ID | Finding | Severity | Action | Status |
|---|---|---|---|---|
| F-1 | The outbox relay's transaction expired at Prisma's 5 s default on a 2,000-row batch: two round trips per event and consumer. On a real backlog the relay would fail every tick and nothing downstream (rules, SLA effects, unassignment) would run | High (worker stalls under load) | One set-based `INSERT … SELECT FROM unnest(…) ON CONFLICT DO NOTHING` per batch, explicit transaction limits matching DR-042 (DR-048) | Fixed (`3d26ad4`); `worker.int.test.ts` 4/4; scale fixture PASS |
| F-2 | `Promise.all` on a transaction client ran overlapping queries on one connection (`loadWorkspaceSla`, `getCalendar`, event-import `toDto`, order `load`). pg 8 warns; pg 9 will refuse | Medium (future breakage, undefined ordering) | Reads made sequential inside transactions; pool-only `Promise.all` kept | Fixed (`6a136d2`); warning gone from the integration run (checked with `--trace-deprecation`) |
| F-3 | FR-050 / DR-010 approved "CSV + simulated Bosta", but only the `SIMULATED` mode flag existed: no adapter seam, no simulated reader | Medium (approved scope gap) | `adapters.ts`: `GENERIC_CSV` and `BOSTA_SIMULATED` (invented `invented_*` layout, remapping → 422 `LAYOUT_MISMATCH`); import reads through `adapterFor(carrier)` | Fixed (`edb1011`); 8 unit contract tests + 1 API test |
| F-4 | Bulk bar had assign/snooze/start only; D7 approved resolve and close too | Medium (approved scope gap) | "Resolve…" dialog with shared code and note, "Close issues"; write-off code only when every selected row is COD | Fixed (`3220eb2`); web test |
| F-5 | US-024: after a lost claim (409 `ALREADY_CLAIMED`) the UI said only "already claimed", not by whom | Low | Message names the holder from the reloaded data, in the drawer and in the list | Fixed (`4bf6afb`); web test |
| F-6 | docs/09 claimed database-level tamper protection for M3 history as TESTED without a test | Medium (unsupported claim) | Test as the runtime role: UPDATE/DELETE refused on the four history tables, DELETE on exceptions, identity and breach-permanent triggers fire; migrator role also stopped | Fixed (`79fa9e0`) |
| F-7 | Status-code editor: "Version N saved." never appeared. The editor is keyed by version, so saving remounted it and dropped its own `saved` state. Found by the E2E journey | Medium (no success confirmation on a write, CLAUDE.md §9) | Saved version held by the page; confirmation shown while the shown version is the one saved and nothing was edited since | Fixed (this pass); new `statusMapping.test.tsx` fails before the fix |
| F-8 | Below 1024 px the issue opens as its own page, but its title was an `<h2>` and the page had no `<h1>` | Low (structure for screen-reader navigation) | `asPage` option: title is `<h1>` and sections `<h2>` on the page; drawer keeps `<h2>`/`<h3>` | Fixed (this pass); E2E checks the `<h1>` has focus |
| F-9 | No hostile-file test drove the carrier-status import route itself (docs/09 PARTIAL) | Medium (control unverified at the route) | API test: ZIP → 415, JSON type → 415, > 5 MB → 413, empty → 422, 5,001 rows → `TOO_MANY_ROWS`, formula text stored verbatim, control character stripped, over-long cell fails only its row | Fixed (this pass) |
| F-10 | E2E specs written earlier asserted that onboarding lands on the Action Center; the product (M1 onboarding) sends a new owner to Team. The sign-out network guard also counted the Action Center's first load still in flight. The journey's status file and the screenshot file also sent a new shipment straight from `CREATED` to `OUT_FOR_DELIVERY`, which the approved diagram (docs/02 §6.2) does not allow; the API correctly reported both rows as "not a possible next status" | Low (test expectations and test data, product unchanged) | Tests now assert Team after onboarding, then that the workspace index opens the Action Center; the guard waits for the first load; both files start with a pickup event; the wait for the worker's issue counted rows immediately after each reload, before the list had loaded, and now waits for the list on every reload. (A suspected unnamed-row accessibility defect was checked in real Chromium and ruled out: rows are named from their content, so no product change was made) | Fixed (this pass) |
| F-11 | Secret scan flagged a fictional database URL in a redaction test | Low | Marked `secret-scan: allow` on that line with the reason | Fixed (this pass) |
| F-16 | Three M3 web mutations built their `Idempotency-Key` from ids (`{batch}:{revision}:{mode}`, `{batch}:discard`, `{shipment}:{version}:{to}`). The API accepts UUIDs only, so in the real app a carrier status import could never be committed or discarded, and a shipment could never be cancelled or declared lost. Mocked web tests did not catch it because the mock never checked the header. Found by the E2E journey | High (core M3 workflow unusable in the browser) | All three use the shared `useIdempotencyKey()` (stable UUID per request body, so a retry replays). `api()` and `apiUpload()` now refuse a non-UUID key before sending, so a mocked web test fails on the same mistake | Fixed (this pass); new `client.test.ts` (2); E2E commit step |
| F-17 | Opening an issue (drawer or full page) tried to focus its title at open time, but the title renders only after the issue loads, so focus stayed outside the issue: keyboard and screen-reader users did not land on what they opened. Unit tests did not check focus after the load. Found by the E2E keyboard journey | Medium (T-055 focus management, SCR-06) | The detail focuses its own title once loaded; until then the drawer keeps focus on itself, inside the focus trap | Fixed (this pass); `actionCenter.test.tsx` asserts the title takes focus after the load (fails without the fix, checked by disabling it); E2E keyboard journey |
| F-18 | The issue drawer's accessible name ("Issue EX-1001") was built from the list rows, so it became "Issue EX-" once a resolved issue left the current view, and for any deep link to an issue not on the current page or tab | Low (screen-reader label of the open dialog) | The drawer is named from the issue's own data (shared query cache, no extra request), falling back to the row | Fixed (this pass); `actionCenter.test.tsx` deep-link case (fails without the fix); E2E resolve step |
| F-19 | The order's Money panel still said "Shipments, carrier fees and COD settlements come in later milestones" (M2 copy); shipments now exist | Low (misleading copy) | Now reads "Carrier fees and COD settlements come in later milestones" | Fixed (this pass); seen in the screenshot review |
| F-20 | Issue detail "Why this exists" lists the rule's evidence with raw keys and enum values (`sourceEventId`, `trackingNumber`, `DELIVERY_FAILED`) instead of readable labels | Low (readability for operations staff; no data exposure: the keys are the workspace's own data) | None in M3; label the evidence keys per rule type in the M7 UX hardening pass | Open |
| F-21 | Settings → Business hours showed "in {zone} time" with the placeholder unfilled and the zone appended in brackets. `t()` silently left missing variables in place, so no test noticed | Low (visible copy defect) | Zone passed to the message; in unit tests `t()` now throws on any unfilled placeholder (the app still never throws), so every rendered message in the web suite is checked | Fixed (this pass); seen in the screenshot review; `businessHours.test.tsx` fails without the fix (checked); full web suite passes with the stricter `t()` |
| F-22 | Shipments list and order panel label the receipt time of the newest event "Last event (Cairo)". The page subtitle says it shows how current each row is, and the API stores receipt time in `last_event_at` by design, but the label reads like the carrier's event time (the screenshot shows 8:35 for an event that occurred at 6:35) | Low (ambiguous label) | Owner decided 2026-11-11: rename. Column, order panel and page subtitle now say "Last update received" (copy only, like F-19) | Fixed |
| F-12 | The Action Center partial index is not chosen by the planner at 600 exceptions (660 with the neighbour workspace): sequential scan with top-N heapsort, 0.29 ms execution | Low (fine at fixture size) | None; re-check at larger volumes (R-015) | Open |
| F-13 | Worker throughput on the fixture: about 58 events/s before the relay fix (12,000 events in 207 s); about 134 events/s after it (13,200 events in 98.7 s, 2026-11-11) | Low for pilot volumes (≤ 1,000 orders/month) | Recorded as R-029 | Open |
| F-14 | Initial JS grew from 504.0 KiB (M2) to 526.4 KiB of the 560 KiB budget | Low | Recorded as R-031; route-level splitting is the next step if it grows | Open |
| F-15 | Worker logs: failures log names and sanitized messages, but no log-capture test covers the M3 routes | Low | docs/09 keeps it PARTIAL | Open |

## 2. Code review notes (correctness, security, concurrency)

- **State machines stay separate.** Order (O1–O13), shipment (S1–S6), exception (E1–E11) each have their own table, enum and transition function. Shipment events never write the order's status; O8–O13 read shipments and exceptions as guards only (DR-046).
- **FR-021.** `decideEvent` is a pure function over (current state, last applied event, new event, mapping) with unit cases for every branch named in the master prompt: old `IN_TRANSIT` after `DELIVERED`, duplicate, same-state scan, illegal newer jump, conflicting terminal outcomes, `UNKNOWN`, lost then found, reversal. Application runs under a row lock on the shipment in one transaction with the event row, the audit row and the outbox row.
- **Concurrency.** Claims use a conditional update, so two concurrent claims give one 200 and one 409 `ALREADY_CLAIMED` (T-070, real PostgreSQL). Every other write carries `expectedVersion`. Bulk runs item by item with per-item results; one failure never rolls back the others.
- **Worker.** Leases with owner-checked completion; exponential backoff to `DEAD` with a sanitized error; one delivery job per (consumer, event) under a unique idempotency key; the consumer's effect and its `processed_events` row commit together, so a repeated delivery has no second effect. Rules re-read state before acting (DR-039).
- **Tenancy and permissions.** Every route resolves rows inside the session's workspace; another workspace's id answers like a missing one. The route inventory test covers 61 paths / 70 operations. FINANCE sees COD exceptions only; SUPPORT_AGENT can reveal contact details only while an active exception on that order is assigned to them (D6), audited and rate limited.
- **Database.** One additive migration; composite `(workspace_id, id)` foreign keys; partial unique indexes for tracking numbers, incident keys, event keys and fingerprints; append-only triggers on history tables; a breach stamp cannot be cleared. Upgrade check with fictional M2 data: 523 ms, all M1/M2 row counts unchanged.
- **Money.** M3 adds no monetary fields. COD exceptions keep their category and permission branch but no M3 rule raises them (M5).
- **Not invented.** No real carrier status mapping, no live adapter (database check forbids `LIVE`), no rule types beyond the approved catalogue ("unreachable" and "address issue" are `MANUAL`).

## 3. UI/UX review

**UI UX Pro Max** (local search, 2.15.0). Queries and verified matches:

| Query | Match used | Applied |
|---|---|---|
| "bulk action selection table" (ux) | Data Entry / Bulk Actions: checkbox column + action bar; Responsive / Table Handling: cards on phones | Action Center: selection column, sticky bulk bar with per-item results; mobile cards |
| "keyboard shortcuts discoverable" (ux) | Accessibility / Keyboard Navigation (High); Skip Links | j/k/Enter/x/a/`/`/Esc/? with a `?` dialog listing them, shortcuts ignored while typing in a field; the shell already has "Skip to main content" |

**Impeccable** was **not run** (open tooling decision A-1: its launcher downloads an unverified binary). The review followed its audit checklist by reading the code and the screenshots captured from the running app. No 0–20 score is given, because the measured detector part is missing.

UI observations: see §3.1, filled from the capture in [m3-screenshots/](m3-screenshots/).

### 3.1 Screens reviewed

Captured from the running app by `e2e/screenshots-m3.e2e.ts` (fictional data, Chromium bundled with Playwright; viewport, commit and time in [metadata.json](m3-screenshots/metadata.json)). The findings below came from a first capture on an uncommitted tree; the committed images were recaptured from a clean checkout of `6e9f4d8`, after the fixes (F-17, F-19, F-21 no longer visible). Reviewed by looking at each image:

| Screen | File | Observations |
|---|---|---|
| Action Center, empty | [action-center-empty-1440](m3-screenshots/action-center-empty-1440.png) | Empty state explains when issues appear; tabs show `(0)` counts |
| Action Center, two issues | [action-center-1440](m3-screenshots/action-center-1440.png) | Priority, severity, issue, link, assignee, SLA due (Cairo) and age columns; status shown by text and icon, not colour alone; "2 issues shown" and last-updated time |
| Issue drawer | [action-center-drawer-1440](m3-screenshots/action-center-drawer-1440.png) | Title has focus (visible ring) after load (F-17); only server-allowed commands; evidence shown with raw keys (F-20); two filled buttons (Claim, Resolve…) compete for primary emphasis (Nit) |
| Keyboard shortcuts | [action-center-shortcuts-1440](m3-screenshots/action-center-shortcuts-1440.png) | Labelled dialog listing every shortcut |
| Action Center, 390 px | [action-center-390](m3-screenshots/action-center-390.png) | Cards instead of the table; filters stack; no horizontal scroll |
| Issue page, 390 px | [issue-page-390](m3-screenshots/issue-page-390.png) | Own page with "Back to Action Center"; title is the focused `<h1>` (F-8, F-17); command buttons wrap |
| Status codes | [carrier-status-codes-1440](m3-screenshots/carrier-status-codes-1440.png) | "Version 1 saved." confirmation (F-7) |
| Import preview | [shipment-import-preview-1440](m3-screenshots/shipment-import-preview-1440.png) | Counts in words, explicit commit policy choice, Back and Discard |
| Shipments | [shipments-list-1440](m3-screenshots/shipments-list-1440.png), [shipments-list-390](m3-screenshots/shipments-list-390.png) | States that statuses come from imported files, not a live connection; cards on phones |
| Order with shipment | [order-detail-shipment-1440](m3-screenshots/order-detail-shipment-1440.png) | Shipment panel, open issue card, timeline with carrier and issue entries; Money note was stale (F-19) |
| Business hours and SLA | [settings-business-hours-1440](m3-screenshots/settings-business-hours-1440.png) | Saturday–Thursday 10:00–18:00, Friday closed, closed days, stuck threshold, SLA hours per severity; intro showed an unfilled `{zone}` (F-21) |

Capture artifacts, not defects: full-page captures at 390 px draw the fixed bottom navigation in the middle of the long page, and at 1440 px the sticky sidebar background ends at the first viewport height. The bottom padding of the page content clears the bottom navigation in a normal viewport (checked by the overflow assertions in `auth.e2e.ts` and `orders.e2e.ts`).

## 4. Items carried from M1 and M2

| Item | M3 status |
|---|---|
| E-1 DB statement, lock and idle-in-transaction timeouts | **Reduced:** DR-042 sets them per role (API 15 s / 5 s / 30 s, worker 60 s / 10 s / 60 s) with tests of the rendered options. Not load-tested |
| E-2 in-memory sign-in throttle | **Open**, not touched (pre-staging) |
| E-3 CSP `'unsafe-inline'` styles | **Open**, not touched (pre-staging) |
| E-4 email failure after registration | **Open**, not touched (pre-staging) |
| R-026 no retention purge for import files and raw rows | **Open**; M3 adds carrier-status files to the same store (pre-staging, before any real data) |
| R-012 10 moderate `npm audit` advisories in the dev-only ESLint chain | Unchanged |
| A-1 tooling launcher | Open; Impeccable not run |
| Schema drift caveat (hand-written FKs) | Now 6 FKs outside the Prisma model (2 M1/M2 + 4 M3); a future `prisma migrate dev` will propose dropping them and must be edited by hand (ADR-0006) |

## 5. Remaining issues

1. **NOT RUN on CI:** the branch has not been pushed. CI results apply only after the PR exists.
2. **Scale fixture is local only:** p95 58 ms on the machine in M3_REPORT (two workspaces); CI does not run it (25-minute job limit).
3. **NOT TESTED:** manual screen-reader sample (T-056 manual part), manual RTL review, real browser zoom, slow or offline network in a browser.
4. **NFR-001** (all list endpoints p95 ≤ 500 ms) not measured for the shipments list.
5. F-12 to F-15 above.
6. Scratch databases `orderbridge_m2_upgrade_check`, `orderbridge_m2_mp_upgrade_check` and `orderbridge_m3_upgrade_check` remain in the local container (fictional data only) until the owner says to drop them.
7. DR-015 validation interviews: NOT CONDUCTED; a gate before M4/M5 per the roadmap.

## 6. Verdict

M3 scope is implemented and tested locally with the evidence in M3_REPORT. No open finding is a security, tenancy, money or data-loss defect. GO / NO-GO: see [M3_RELEASE_READINESS.md](M3_RELEASE_READINESS.md).
