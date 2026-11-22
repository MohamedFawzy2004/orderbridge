# 04 — UX Specification

| Field | Value |
|---|---|
| Status | **APPROVED BASELINE** (M0, owner 2026-11-08) — no UI exists; no screenshots exist |
| Date | 2026-11-08 |
| Design lead tool | UI UX Pro Max 2.15.0 (read-only query run during M0; nothing persisted) — see [design/DESIGN_SYSTEM.md](design/DESIGN_SYSTEM.md) |
| Inputs | [02](02_REQUIREMENTS.md) (FR, permissions, states), [03](03_USER_STORIES.md), [reference/08 runbook](reference/08_UI_UX_SKILLS_RUNBOOK.md) |
| Not used in M0 | Impeccable (post-implementation critique tool per runbook §1) |

## 1. Principles

1. **Action first.** Default landing page is the Action Center, not a vanity dashboard.
2. **Several truths, side by side.** Order, shipment, exception, return and settlement statuses are shown as separate labelled badges — never merged (ADR-0005).
3. **Status never by color alone.** Every status badge = icon + text + color token.
4. **Server-confirmed success only.** Buttons show pending state; success toast only after 2xx; failures keep user input and offer retry. No optimistic updates on state transitions or money.
5. **Dense, legible tables.** Compact density default for desktop; comfortable density toggle; sticky headers; tabular numerals for money and IDs.
6. **PII is masked by default** and revealed per permission with audit.
7. **Money is explained, not just shown.** Every discrepancy shows expected, actual, difference and the reason codes.
8. **Keyboard parity** for every operator workflow.

## 2. Information architecture

```mermaid
flowchart TD
    shell["App shell: workspace switcher · global search · user menu · demo banner (demo only)"]
    shell --> ac["Action Center (SCR-05)"]
    shell --> ov["Overview (SCR-04)"]
    shell --> ord["Orders (SCR-07)"]
    shell --> shp["Shipments (SCR-10)"]
    shell --> ret["Returns (SCR-11)"]
    shell --> cod["COD reconciliation (SCR-13)"]
    shell --> an["Analytics (SCR-16)"]
    shell --> adm["Admin"]
    ac --> exd["Exception detail (SCR-06)"]
    ord --> odd["Order detail (SCR-08)"]
    ord --> imp["Import wizard (SCR-09)"]
    ret --> rd["Return detail (SCR-12)"]
    cod --> cimp["Statement import (SCR-14)"]
    cod --> rec["Reconciliation workspace (SCR-15)"]
    adm --> int["Integrations (SCR-17)"]
    adm --> jobs["Jobs console (SCR-18)"]
    adm --> team["Team and roles (SCR-19)"]
    adm --> set["Settings (SCR-20)"]
    adm --> aud["Audit log (SCR-21)"]
```

**Navigation by role** (items hidden when the role has no read permission; server still enforces):

| Nav item | OWNER | OPERATIONS_MANAGER | SUPPORT_AGENT | FINANCE | VIEWER |
|---|---|---|---|---|---|
| Action Center | ✓ | ✓ | ✓ | ✓ (COD category) | ✓ (read-only) |
| Overview | ✓ | ✓ | — | ✓ | ✓ |
| Orders / Shipments | ✓ | ✓ | ✓ | ✓ (reconciliation fields) | ✓ |
| Returns | ✓ | ✓ | ✓ | ✓ | ✓ |
| COD reconciliation | ✓ | settlement status only (in order/shipment views) | — | ✓ | — |
| Analytics | ✓ | ✓ | — | ✓ (COD) | ✓ |
| Integrations / Jobs | ✓ | ✓ (health, jobs) | — | — | — |
| Team | ✓ | — | — | — | — |
| Settings (tabs filtered by permission; see SCR-20) | ✓ all tabs | Carrier accounts & status mappings; My account | My account | Fee agreements; My account | My account |
| Audit log | ✓ | scoped | own actions | scoped | — |

Desktop: collapsible start-side navigation (240 px / 64 px). Tablet: collapsed rail. Mobile (< 768 px): top bar + bottom navigation with 4 items (Action Center, Orders, Returns, More) — ≤ 5 items rule.

## 3. Screen specifications

Each screen lists: purpose · primary/secondary actions · data · states · table behaviour · keyboard · mobile · PII masking · permissions · screen-reader announcements. Common states for every data screen: **loading** (skeleton matching final layout, no CLS), **empty** (explains why + next action), **no results** (shows active filters + "Clear filters"), **error** (problem title + request ID + Retry), **offline** (banner "You're offline — changes are not saved"), **stale** (label "Updated 12 min ago" + Refresh when data age > 5 min), **forbidden** (SCR-22), **conflict** (409 dialog "This item changed since you opened it" with Reload).

### SCR-01 Sign in
- **Purpose:** enter safely. **Primary:** Sign in. **Secondary:** Forgot password.
- **Data:** email, password. **States:** invalid (generic message), locked/backoff ("Too many attempts. Try again in N minutes"), session expired banner ("You were signed out"), CSRF/network error.
- **Keyboard:** natural tab order; Enter submits; error summary focused on failure.
- **Mobile:** single column, inputs ≥ 44 px tall. **Permissions:** guests only (signed-in users redirected).
- **SR:** error summary `role="alert"`; fields linked via `aria-describedby`.

### SCR-02 Password reset
- Request form (always same confirmation text) and confirm form (new password with strength guidance, no composition rules beyond length ≥ 12 and breach-list check per SEC-001). Expired/used token state with "Request a new link".

### SCR-03 Onboarding and invitation acceptance
- Create workspace (name, timezone preselected `Africa/Cairo`, currency fixed EGP with explanation). Invitation accept page shows workspace name and role; invalid token → 410 state.
- **SR:** step heading announced on each step.

### SCR-04 Overview
- **Purpose:** what needs my attention today. **Primary:** open Action Center filtered by tile. **Secondary:** change window (week/month).
- **Data:** KPI-01…KPI-08 tiles (role-filtered), Action Center preview (top 5), integration health summary, last statement status.
- **States:** "Not enough data yet" per tile; partial sync warning; stale label.
- **Tiles:** value + definition tooltip (numerator/denominator/window/timezone) + trend vs previous window; no decorative charts.
- **Mobile:** tiles stack 1-column; preview list becomes cards. **SR:** each tile is a `section` with heading and text value; trend expressed in text ("down 12% vs last week").

### SCR-05 Action Center
- **Purpose:** which issue should I fix first? **Primary:** open exception, Claim, Assign. **Secondary:** Snooze, bulk assign, filters.
- **Tabs:** Mine · Unassigned · Breached · All · Snoozed (counts in tab labels).
- **Columns:** select · priority (breach/due-soon icon+text) · severity · type · linked entity (order no. / tracking, LTR-isolated) · carrier · assignee · SLA due (relative + absolute on hover/focus) · age · last update.
- **Ordering:** fixed per [02 §6.3.3](02_REQUIREMENTS.md#633-action-center-ordering-deterministic); user can secondary-sort only within a tab via explicit "Sort by" (resets to default).
- **Row click:** opens SCR-06 as a start→end side drawer on ≥ 1024 px, full page on smaller screens; URL updates (`/exceptions/{id}`) for deep linking.
- **Bulk:** checkbox column; bulk bar appears at bottom with count, actions, "Clear selection"; result dialog lists per-item outcome.
- **Keyboard:** `j`/`k` move row focus, `Enter` open, `x` select, `a` assign to me (claim), `/` focus search, `Esc` close drawer (focus returns to row). Shortcut help `?`.
- **Mobile:** cards with severity, type, entity, SLA, assignee; swipe actions **not** used (accessibility); actions in overflow menu.
- **PII:** none shown in list (customer name initial + masked phone suffix only on hover card for permitted roles).
- **Permissions:** VIEWER sees read-only (no checkboxes, no actions); SUPPORT sees Claim but not Assign-to-others; FINANCE sees COD category only.
- **SR:** table with `aria-sort`; live region (polite) announces "Claimed exception EX-1042" / bulk result summary; breach status in cell text.

### SCR-06 Exception detail
- **Purpose:** can I safely resolve it? **Primary:** next legal transition button(s) computed from state machine. **Secondary:** assign, snooze, note, escalate, open linked order/shipment/return.
- **Layout:** header (type, severity, status badge, SLA countdown text), "Why this exists" (rule trigger + evidence: event, values), linked entity summary (separate order / shipment / settlement badges), action history timeline, notes, resolution form (code + note required).
- **States:** conflict (version), already resolved by someone else, closed > 30 days (reopen disabled with explanation + "Create linked exception").
- **SR:** status change announced; form errors in summary.

### SCR-07 Orders list
- **Purpose:** find an order fast. **Primary:** open order. **Secondary:** New order, Import CSV, Export.
- **Filters:** status, date range (workspace tz), payment method, has open exception, carrier, search (order no., tracking, phone last 4).
- **Columns:** order no. · placed at · customer (masked) · items count · COD due (EGP, right-aligned, tabular) · order status · shipment status (primary shipment; "+1" if more) · open exceptions count · settlement status (FINANCE/OWNER).
- **Table:** server cursor pagination ("Load more" + page size 50), sticky header, column visibility menu, horizontal scroll region labelled "Orders table, scroll horizontally" on narrow screens **only** below 768 px when card view is off.
- **Mobile:** card list default; toggle "Table view" available.
- **SR:** result count announced after filter change ("48 orders").

### SCR-08 Order detail
- **Purpose:** what happened and what's next? **Primary:** context-dependent (e.g. "Create return" when delivered; "Hold"; "Cancel" leading to CANCEL_REQUESTED explanation). **Secondary:** add note, reveal PII, link shipment.
- **Sections:** status strip (Order · Shipment(s) · Return · Settlement badges) → items & money breakdown (each money field labelled separately) → customer (masked) → shipments (each with last event and attempts) → unified timeline (filter by source) → open exceptions.
- **Edge:** multiple parcels, storefront conflict banner ("Store says cancelled; carrier says delivered — see exception EX-…").
- **SR:** timeline as ordered list with time and source in text.

### SCR-09 Import wizard (orders / carrier status)
- Steps: 1 Upload (type, size limits shown) → 2 Encoding & mapping (detected encoding confirm; column mapping with sample values) → 3 Preview (valid / warnings / errors counts; error rows table with reasons; download error report) → 4 Commit choice (All-or-nothing / Valid rows only) → 5 Result (batch ID, counts).
- **Unsaved changes** confirmation on leaving steps 2–4. **SR:** step changes announced; counts announced.

### SCR-10 Shipments list
- Columns: tracking (LTR) · carrier · order no. · status · last update received (receipt time of the newest event; owner decision F-22, 2026-11-11) · attempts · days since last event · stuck flag. Filters: status, carrier, stuck, not-applied events present. Shows "Data as of last import ‹time›" (no live provider).

### SCR-11 Returns list / SCR-12 Return detail
- **List:** status tabs (Needs review · Approved/in transit · Received · Resolution needed · Closed), outside-window flag, item count, age.
- **Detail:** item table (ordered qty · delivered · already returned · requested · approved · received · condition), policy panel (merchant's window — never legal wording), action area per state, resolution form with "Decision — no money is transferred" helper text and cap shown.
- **Edge:** no eligible quantity → explanation instead of form.

### SCR-13 COD statements list
- Columns: statement ref · carrier · statement date · lines · header total vs Σ lines · counts by matching status (MATCHED / NEEDS_REVIEW / REJECTED) · review status · imported by · approved by. Primary: Import statement.

### SCR-14 Statement import and preview
- Same wizard pattern as SCR-09 plus: header total check, duplicate file warning, "This is a correction of…" link option, decimal/encoding warnings ("3 rows have more than 2 decimals — rejected").

### SCR-15 Reconciliation workspace
- **Purpose:** where did the money mismatch? **Layout:** summary bar (expected Σ, received Σ, difference, counts by reason) → line table with filters by reason code → line drawer with **side-by-side expected vs actual** (collected, fee, adjustments, net) and computed difference, candidate shipments, decision form (Match / Accept discrepancy / Mark final settlement / Reject) requiring reason.
- **Review bar:** Submit for review / Return / Approve / Finalize — buttons disabled with explanation (e.g. "You imported this statement — another approver is required").
- **Money display:** `EGP 950.00`; negatives as `−EGP 50.00` with text "short"; differences labelled "Short by EGP 50.00" / "Over by EGP 30.00" (not color alone).
- **SR:** decision outcome announced; amounts read as currency.

### SCR-16 Analytics
- KPI drill-downs with definitions, window selector, timezone label, table alternative for every chart, "insufficient data" states.

### SCR-17 Integrations
- WooCommerce card: status, store URL, last webhook received, last sync, consecutive failures, credential "last updated" (never value), actions: Test connection, Sync now, Rotate secrets, Disable. Warning when failures approach provider disable threshold.

### SCR-18 Jobs console
- Filters: status (Failed, Dead, Quarantined), type, date; columns: type, entity, attempts, last error (sanitized), next run; actions Retry / Discard (reason) with confirmation.

### SCR-19 Team and roles
- Members table (name, email, role, status, last active), invitations (pending, expires), actions: invite, change role, remove (confirmation shows consequences: "4 assigned exceptions will become unassigned"). Last-owner guard message.

### SCR-20 Settings
- Tabs, each shown only to roles holding its permission ([02 §5](02_REQUIREMENTS.md#5-permission-matrix-proposed-default--dr-019)): Workspace (name, timezone) · Business hours & holidays · SLA policies · Return policy (OWNER) · Carrier accounts & status mappings (OWNER, OPERATIONS_MANAGER) · Fee agreements (OWNER, FINANCE) · Security — MFA policy (OWNER).
- **My account** tab for every user (also reachable from the user menu): active sessions with "Sign out" per session and "Sign out all devices" (FR-002), MFA enrolment and recovery codes (FR-010), password change.

### SCR-21 Audit log
- Filters: actor, action, target type, date; columns: time (workspace tz), actor, action, target, request ID (copy button). Read-only; export formula-safe.

### SCR-22 System states and demo banner
- 403 ("You don't have access to this. Ask a workspace owner."), 404 (also used for other-tenant IDs), 500 with request ID, offline banner, maintenance.
- **Demo banner:** persistent, non-dismissible top bar with `role="region"` and `aria-label="Demo notice"`, shown when `GET /api/v1/meta` says `demoMode: true` (on the sign-in pages and in the app shell). **As built (M8):** "Demo — fictional data. Account, team and store-connection changes are switched off." The planned "Changes reset daily" is not used: the demo is local and reset by hand (`npm run demo:reset`), with no schedule (hosting is DR-018), so the copy says only what is true.

## 4. Wireflows

### 4.1 Action Center → resolve (desktop ≥ 1024 px)

```text
+--------------------------------------------------------------------------------------+
| [≡] OrderBridge  Workspace ▾        [/ Search orders, tracking]         [?] [User ▾] |
+-----------+--------------------------------------------------------------------------+
| ▸ Action  | Action Center                                         [Bulk: 0 selected]  |
|   Center  | [Mine 4] [Unassigned 7] [Breached 2] [All 23] [Snoozed 1]   Filters ▾     |
|   Overview| +--+----------+----+------------------+-------------+--------+---------+  |
|   Orders  | |☐ |Priority  |Sev |Type / entity      |Carrier      |Owner   |SLA due  |  |
|   Shipments| +--+----------+----+------------------+-------------+--------+---------+  |
|   Returns | |☐ |⚠ Breached|S2  |Delivery failed    |Carrier A    |—       |2h ago   |  |
|   COD     | |  |          |    |#10482 · TRK‑88412 |             |[Claim] |         |  |
|   ...     | |☐ |◷ Due soon|S1  |Delivery reversed  |Carrier B    |Karim   |in 1h20m |  |
+-----------+--------------------------------------------+-----------------------------+
                                                         | Drawer: EX-1042  [Esc ✕]    |
                                                         | Delivery failed · S2 · OPEN |
                                                         | Why: 2nd failed attempt     |
                                                         | Order ● Processing          |
                                                         | Shipment ● Delivery failed  |
                                                         | Settlement ● Not received   |
                                                         | [Claim] [Start] [Snooze ▾]  |
                                                         | Resolution code [▾]         |
                                                         | Note [________________]     |
                                                         | [Resolve]                   |
                                                         +-----------------------------+
```

### 4.2 Mobile (360 px) Action Center card

```text
+------------------------------+
| ☰  Action Center      [🔍]  |
| [Mine 4][Unassigned 7][⋯]    |
| +--------------------------+ |
| | ⚠ Breached · S2          | |
| | Delivery failed          | |
| | #10482 · TRK‑88412       | |
| | Unassigned · due 2h ago  | |
| | [Claim]          [⋯]     | |
| +--------------------------+ |
| [Action] [Orders] [Returns] [More] |
+------------------------------+
```
(Icons shown here are placeholders for SVG icons; emoji are never used as icons — design system rule.)

### 4.3 COD reconciliation line review

```text
Statement ST-2026-11-02 · Carrier A · DRAFT
Expected EGP 48,250.00 | Received EGP 47,300.00 | Difference −EGP 950.00
Reasons: AMOUNT_SHORT 3 · FEE_UNKNOWN 1 · DUPLICATE_LINE 1
+------+-----------+-------------+-------------+-------------+--------------+
| Line | Tracking  | Expected    | Net paid    | Difference  | Status       |
| 14   | TRK‑55120 | EGP 950.00  | EGP 900.00  | Short 50.00 | Needs review |
+------+-----------+-------------+-------------+-------------+--------------+
Drawer → Expected: collected 1,000.00 − fee 50.00 = 950.00 (agreement v3)
         Actual:   collected 1,000.00 − fee 100.00 = 900.00
         Reason: FEE_MISMATCH, AMOUNT_SHORT
         Decision: (•) Accept discrepancy  ( ) Mark final settlement  ( ) Reject
         Reason note [___________]   [Save decision]
```

## 5. User journeys

```mermaid
journey
    title Operations manager — morning triage
    section Arrive
      Sign in: 4: Karim
      Land on Action Center: 5: Karim
    section Triage
      Review breached tab: 3: Karim
      Bulk-assign unassigned to agents: 4: Karim
      Open delivery-reversed exception: 3: Karim
    section Act
      Check shipment timeline: 4: Karim
      Add note and set waiting external: 4: Karim
```

```mermaid
journey
    title Finance — statement reconciliation
    section Import
      Upload courier statement: 3: Hany
      Confirm encoding and mapping: 3: Hany
      Review preview diagnostics: 4: Hany
    section Reconcile
      Filter needs-review lines: 4: Hany
      Compare expected vs actual: 4: Hany
      Record decisions with reasons: 3: Hany
    section Approve
      Submit for review: 4: Hany
      Second approver approves and finalizes: 5: Nour
```

```mermaid
journey
    title Support agent — partial return
    section Request
      Open delivered order: 4: Mariam
      Select 1 of 3 units: 4: Mariam
    section Process
      Manager approves: 4: Karim
      Record receipt and condition: 4: Mariam
      Record refund decision: 3: Karim
```

Journey scores are design intentions (expected effort), **not** measurements.

## 6. Responsive, zoom and RTL

| Breakpoint | Layout |
|---|---|
| 360 / 390 px | Single column; bottom nav; tables → cards (table toggle with labelled horizontal scroll); drawers → full-screen pages; sticky primary action at bottom above nav |
| 768 px | Collapsed nav rail; tables with priority columns; drawer full-width overlay |
| 1024 px | Side drawer for details; full tables with column chooser |
| 1440 px | Default design target; drawer + list side by side |
| 1920 px | Max content width 1600 px for reading areas; tables may use full width |

- **Zoom 200%:** behaves like ~720 px layout; no clipped actions. **400%:** behaves like ~360 px; content reflows (WCAG 1.4.10); only data tables may scroll horizontally inside a labelled region.
- **RTL:** logical properties only; navigation moves to the end side automatically; drawers open from the inline-end; chevrons/arrows mirrored; **not mirrored:** logos, numbers, tracking IDs, phone numbers, currency amounts, charts' time axis direction (decision documented per chart), media controls. Mixed-direction strings wrapped with `<bdi>`/`dir="ltr"` spans.
- **Locale formatting:** `Intl.DateTimeFormat` with workspace timezone; `Intl.NumberFormat` with `currency: 'EGP'` from string minor units (BigInt-safe helper); numerals Latin by default, Arabic-Indic optional (V1.1).

## 7. Accessibility requirements (WCAG 2.2 AA)

- Visible focus (2 px focus ring token, offset 2 px, contrast ≥ 3:1 against adjacent colors); focus not obscured by sticky headers/bars (2.4.11).
- Target size ≥ 24×24 CSS px minimum (2.5.8); 44×44 for primary touch targets on mobile.
- Dialogs/drawers: focus trap, `Esc` closes, focus returns to trigger; `aria-modal`, labelled by heading.
- Live regions: polite for results/toasts; assertive only for errors that block work. Toasts persist ≥ 6 s and are also available in a notifications list.
- Tables: real `<table>` semantics with `<th scope>`; sortable headers as buttons with `aria-sort`.
- Forms: visible labels, inline errors + error summary on submit, no placeholder-only labels.
- Reduced motion: all transitions disabled or reduced to opacity under `prefers-reduced-motion`.
- Dragging not required for any action (2.5.7).
- Accessible authentication (3.3.8): password managers and paste allowed; no cognitive tests.
- Timing adjustable (2.2.1): the 12 h idle session limit (DR-017) is shorter than WCAG's 20-hour exception, so the app warns ≥ 2 minutes before idle expiry with a "Stay signed in" action, and preserves unsaved form input (draft in session storage) across re-authentication.
- Redundant entry (3.3.7): wizards (SCR-09, SCR-14) keep earlier answers when the user goes back; mapping choices are offered again from the saved mapping profile.
- Language of parts (3.1.2): Arabic customer names and addresses inside English UI carry `lang="ar"` and `dir="auto"`.

## 8. Fictional seed-data requirements (for M2+ development, screenshots, demo)

- Deterministic generator with fixed seed; **all names, phones, addresses fictional** (phones in a clearly fictional pattern, e.g. `+20 100 000 0xxx` reserved-looking ranges marked as fictional in README; no real-looking person data copied from anywhere).
- 3 workspaces (to prove isolation), 5 users per role mix, 5,000 orders / 3,000 shipments in the performance fixture; small fixture (200 orders) for screenshots.
- Coverage: every state of every machine; every exception type; returns with partial quantities; COD statements covering all 16 vectors; long Arabic and English names (60+ chars); long external IDs; missing phone; Arabic-Indic digits in an import file; mixed RTL/LTR addresses.
- Carrier names generic (`Carrier A`, `Carrier B`) except the `BOSTA_SIMULATED` adapter label, which must show "Simulated" in UI.

## 9. Screenshot test cases (to be captured from a running build — none exist in M0)

Each capture records viewport, browser + version, commit SHA, seed version, locale/dir.

| ID | Screen / state | Viewport | Locale/dir | Role |
|---|---|---|---|---|
| SS-01 | SCR-05 Action Center default, mixed severities incl. breached | 1440 | en / ltr | OPERATIONS_MANAGER |
| SS-02 | SCR-05 Action Center mobile cards | 360 | en / ltr | SUPPORT_AGENT |
| SS-03 | SCR-06 Exception drawer with resolution form validation error | 1440 | en / ltr | SUPPORT_AGENT |
| SS-04 | SCR-07 Orders list 5k fixture, filters applied | 1920 | en / ltr | OWNER |
| SS-05 | SCR-08 Order detail with 2 shipments + storefront conflict banner | 1024 | en / ltr | OPERATIONS_MANAGER |
| SS-06 | SCR-08 Order detail as VIEWER (masked PII, no actions) | 390 | en / ltr | VIEWER |
| SS-07 | SCR-09 Import preview with row errors | 1440 | en / ltr | OPERATIONS_MANAGER |
| SS-08 | SCR-12 Return detail partial quantities + cap message | 768 | en / ltr | SUPPORT_AGENT |
| SS-09 | SCR-15 Reconciliation drawer expected vs actual | 1440 | en / ltr | FINANCE |
| SS-10 | SCR-15 Approve disabled for importer (SoD message) | 1440 | en / ltr | FINANCE |
| SS-11 | SCR-05 Action Center RTL pseudo-locale | 1440 | pseudo / rtl | OPERATIONS_MANAGER |
| SS-12 | SCR-04 Overview at 400% zoom (≈ 320 px effective) | 1280 @400% | en / ltr | OWNER |
