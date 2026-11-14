# Hybrid Premium Control Tower — OrderBridge redesign

| Field | Value |
|---|---|
| Branch | `feature/orderbridge-premium-ui` (local, from origin/main 9db8dac). Not pushed |
| Scope | OrderBridge web UI only. No API, schema, contract or M5–M8 change. ClientFlow CRM not touched |
| Status | Implemented and unit-checked. **Integration and E2E NOT RUN**, because Docker Desktop is down. Owner approval needed to push and open the PR |
| Design rules | [DESIGN_SYSTEM.md §9](../DESIGN_SYSTEM.md#9-control-tower-layer-premium-ui-2026-11-14) |

## 1. Design summary

The direction blends concept 3 and concept 6:
- **Structure:** deep navy for the sidebar and the briefing bar.
- **Content:** bright, card-based content areas.
- **Accents:** electric blue for actions; controlled teal for progress and emphasis.
- **Status colours:** amber, orange and red only.
- **Restraint:** two gradients in total (the briefing bar and the route line). No 3D, no imagery, no chart library.

Three tokens of the approved system changed value: `canvas`, `text-subtle` and `radius-panel`. The rest are additions. All new pairs are contrast-tested.

## 2. Screens improved

| Screen | Change |
|---|---|
| Shell (all screens) | Navy sidebar with groups "Operate" and "Workspace" and a workspace identity tile. Active state uses a teal edge line. The Action Center badge shows the exact open count, red when any issue is past SLA. White sticky header with an avatar |
| **Overview** (new route, SCR-04) | KPI row, Operations map, SLA compliance, most urgent now, exception mix, carrier performance, returns overview, order intake, shipment status |
| **Order detail** | Order journey panel above the existing panels (four separate lanes) |
| **Action Center** | Shift briefing (SLA share, owner shortcuts, severity mix). Card table with a banded header. Priority accent edge. Highlighted active tab and open row |
| Orders list | Card table, banded header, hover rows, eyebrow |
| Shipments list | Card variant of `DataTable`, eyebrow |
| Returns list | Restyled tabs and card table; `?view=` deep link, used by the overview's "Returns to review" tile |
| Imports, carriers, reports | Pick up the shell, tokens and card styling. No structural change (see §6) |

## 3. Signature elements

- **Operations map.**
  - **Geography:** the API has no geo or governorate field per shipment, so the map is a *delivery-network* board, not a geographic map.
  - **Layout:** five route stations (preparing → delivered) with exception branches below them (failed, coming back, lost or stopped), plus a carrier × stage heat table.
  - **Source:** built from the 100 most recent shipments and labelled as such.
  - **Disclaimer:** it says "not live tracking". A geographic version is in decision request C-2.
- **Order journey.**
  - **Lanes:** Order, Shipment, Return and Issues each follow their own state machine and never overwrite one another.
  - **States:** off-path states (on hold, delivery failed, rejected, waiting) are shown as off-path, not forced onto the line.
  - **Times:** only where the loaded history has them.
- **Shift briefing.** A numbers-only summary of the Action Center queue, whose owner buttons switch the tab.

## 4. Idea classification

| Class | Meaning | Ideas |
|---|---|---|
| **A** (done) | UI only, existing data, no risk to contracts | Tokens and shell; viz kit; list and table polish; Action Center briefing; order journey; plural-safe copy; `relative` on horizontal scroll containers (fixes a 273 px page overflow at 768 px caused by sr-only labels escaping the scroller) |
| **B** (done, with safeguards) | UI aggregation over existing endpoints | Overview page from the exceptions, shipments, returns and orders list endpoints, with the honesty rules in DESIGN_SYSTEM §9.4; nav badge query (`limit=1`, counts only); returns `?view=` deep link |
| **C** (not built, owner decision) | Needs backend or API change | C-1 server overview aggregate endpoint; C-2 regional aggregate for a geographic map; C-3 pilot KPI-01…08 computation (FR-051) |
| **D** (rejected) | Conflicts with scope or honesty | Live-tracking map, ETA predictions, "AI insights", COD lane or tiles (M5), 3D or animated globe, a new chart or map dependency (bundle budget) |

## 5. Decision request (one batch)

Recorded here; the owner has not decided any of these yet. Until then, nothing in class C is built.

1. **Spec conflict, SCR-04 / FR-051 vs this Overview.**
   - **Spec:** SCR-04 asks for KPI-01…08 tiles, with a trend vs the previous window and "no decorative charts". M0 finding F-33 (merge Overview and Analytics) is still open for M7.
   - **This branch:** an *operational snapshot* with data charts (not decorative). The page states it is not the pilot KPIs (`ov.scopeNote`).
   - **Options:**
     - (a) accept the snapshot as SCR-04 for now and add KPI-01…08 in M7 *(recommended)*;
     - (b) move the snapshot under Analytics (SCR-16) and keep SCR-04 for the KPIs;
     - (c) remove the Overview route from this PR.
2. **C-1, server aggregate endpoint** (`GET /workspaces/:id/overview`).
   - **Gives:** exact SLA, severity and carrier × stage counts beyond the first 100 records, in one request.
   - **Needs:** an API contract, permission scoping per role (FINANCE sees COD issues only), and integration tests.
   - **Recommended:** schedule it with M7 performance work. Not needed while pilot volume is under about 100 open issues.
3. **C-2, regional map.**
   - **Gives:** a governorate-level map of shipments.
   - **Needs:** a governorate aggregate from customer addresses (PII-adjacent, so a privacy review is required) and a map asset or library within the bundle budget.
   - **Recommended:** defer. The network board answers "where are shipments stuck" without geo data.
4. **C-3, KPI-01…08 computation.** Needs definitions and a time window per the PRD §9 metrics. Belongs to M7 together with F-33.

## 6. Remaining polish ideas (not done)

- **Import screens:** the import wizard and status import are not restructured; they only inherit the shell and tokens. A stepper header would suit them.
- **Return detail:** could reuse the journey lane component for the return's own history.
- **Order detail on phones:** the Items table hides the unit-price and line-total columns behind a horizontal scroll. This predates the redesign; a row-card pattern would fix it.
- **Returns filter bar:** the helper text under "Return or order number" misaligns the row. This also predates the redesign.
- **Copy:** an Arabic catalogue is still missing. The RTL check used forced `dir="rtl"` with English strings.
- **Bundle budget:** the initial JS is now 550.5 KiB of 560 KiB (R-031). Split the `en-ui` strings into the lazy routes before M5.

## 7. Evidence

### 7.1 Checks
Run on 2026-11-14 on Windows 11, Node from the repo toolchain. Commit is in [PROGRESS.md](PROGRESS.md).

| Check | Command | Result |
|---|---|---|
| Format | `npm run format:check` | PASS |
| Lint | `npm run lint` | PASS (0 warnings) |
| Typecheck | `npm run typecheck` | PASS |
| Unit tests | `npm run test:unit` | PASS: contracts 5/5, API 141/141, web 134/134 (106 before; +28 for overview model, overview page states and journey lanes) |
| Build | `npm run build` | PASS |
| Bundle | `npm run check:bundle` | PASS: initial JS 550.5 KiB raw / 171.4 KiB gzip (budget 560; was 540.5). Overview is a lazy route (18 kB) |
| Secrets | `npm run security:secrets` | PASS (no findings) |
| Integration (real PostgreSQL) | `npm run test:integration` | **NOT RUN**: Docker Desktop not running |
| E2E and axe (Playwright) | `npm run test:e2e` | **NOT RUN**: needs the API and the test DB |

### 7.2 Screenshots

**After, preview captures (not release evidence):** see [`mock-previews/`](mock-previews/) and its `metadata.json`.
- **What they show:** the real production build of this branch in Chromium.
- **Data:** the API is answered in the browser by fictional fixtures (`page.route`) because the real API and DB could not run.
- **Purpose:** they show layout, styling and states only. They prove nothing about API behaviour.
- **Results:** at 360, 390, 768, 1024, 1440 and 1920 px across six screens:
  - 0 console errors;
  - 0 px horizontal page overflow after the fix in §4 A;
  - same result in forced RTL at 1440 and 390.

**Before, baseline:** the committed milestone captures of the running app. These are the M3 baselines:
- [m3 action-center-1440](../../milestones/m3-screenshots/action-center-1440.png) and [390](../../milestones/m3-screenshots/action-center-390.png);
- [m3 order-detail-shipment-1440](../../milestones/m3-screenshots/order-detail-shipment-1440.png);
- [m3 shipments-list](../../milestones/m3-screenshots/shipments-list-1440.png).

The M4 baselines:
- [m4 returns-list-1440](../../milestones/m4-screenshots/returns-list-1440.png) and [390](../../milestones/m4-screenshots/returns-list-390.png);
- [m4 order-detail-returns-1440](../../milestones/m4-screenshots/order-detail-returns-1440.png).

There was no Overview before; it was a "Planned" nav item.

**Still owed (NOT RUN):** before and after captures of the *running* app with the seeded fictional DB, using the `e2e/screenshots-m4.e2e.ts` pattern, desktop and mobile. Run them once Docker is available.

### 7.3 Accessibility notes
- **Charts:** marks are hidden from assistive tech and every value is printed as text.
- **Sidebar:** focus ring colour on navy is `nav-focus` (≥ 3:1).
- **Heat table:** a keyboard-focusable scroll region with a caption.
- **Badges:** have sr-only text.
- **Shift briefing:** owner buttons are ≥ 44 px.
- **Reduced motion:** honoured; the only motion is colour transitions of 150 ms.
- **Not done:** an axe run and manual screen-reader passes. Both need the E2E environment (NOT RUN).
