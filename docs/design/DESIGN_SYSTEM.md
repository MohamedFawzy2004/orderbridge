# Design System

| Field | Value |
|---|---|
| Status | **APPROVED** (owner, 2026-11-08 — DR-002, DR-003). Promoted from `DESIGN_SYSTEM_PROPOSAL.md`; this is the single design-system source named in CLAUDE.md §9 |
| Date | 2026-11-08 |
| Lead tool | UI UX Pro Max 2.15.0 — `--design-system` query (density 8, variance 3, motion 2) plus targeted searches, run read-only; **nothing persisted** by the tool |
| Applies to | Internal operations app (`apps/web`). A future landing page may differ but must not leak its palette into the app (runbook §1) |
| Related | [04_UX_SPECIFICATION.md](../04_UX_SPECIFICATION.md), [ADR-0008](../decisions/ADR-0008-i18n-rtl.md) |

## 1. Direction

**"Operations cockpit"** — calm neutral surfaces, high information density, legible statuses, clear hierarchy, informative timelines. Accent colour is reserved for action and focus; status colours are reserved for meaning. (Runbook §2; tool style match: *Minimalism & Swiss*, enterprise dashboards.)

**Avoid:** purple/AI gradients, decorative icon tiles, nested cards inside cards, fake "AI insights", emoji as icons, colour-only statuses, motion that hides state changes, hero-style layouts inside the app.

### 1.1 What was taken from the tool and what was changed

| Tool output | Used? | Reason |
|---|---|---|
| Style: Minimalism & Swiss | Yes | Fits dense B2B operations |
| Primary `#5B52F0` (signal indigo action, §11; was `#2563EB`) | Yes | 5.37:1 with white (computed) |
| Accent `#EA580C` (orange) | **Changed** — brand mark / non-text only; text use `#C2410C` | White on `#EA580C` is 3.56:1 (fails 4.5:1 for normal text) |
| Background `#EFF6FF` (blue-tinted) | **Changed** to neutral `#F8FAFC` canvas | Tinted canvas competes with status colours in dense tables |
| Foreground `#1E40AF` | **Changed** to neutral `#0F172A` body text | Blue body text reduces hierarchy contrast with links/actions |
| Border `#BFDBFE` | **Changed** | Decorative dividers `#E2E8F0`; interactive control borders `#64748B` (4.76:1) to meet 3:1 non-text contrast |
| Heading font Fira Code | **Changed** — Fira Code only for IDs/tracking numbers/amount columns | Monospace headings hurt scanability; DR-003 |
| Body font Fira Sans | Proposed (DR-003 alternative: IBM Plex Sans) | |
| Arabic pairing Noto Naskh Arabic + Noto Sans Arabic | Partly — **Noto Sans Arabic** for UI; Naskh not needed in dense UI | Sans pairs better with Fira Sans at small sizes |
| Landing-page pattern output | Ignored | Not applicable to the app |
| RTL product search | Ignored (off-topic match) | RTL rules here are general practice, labelled fallback |

All contrast ratios below were **computed** with the WCAG 2.x relative-luminance formula during M0 (script in session scratchpad, not committed). They must be re-verified against the implemented CSS in M1.

## 2. Tokens

### 2.1 Colour (light mode first; dark mode not planned for MVP)

> **Superseded for the shipped app by §12** (final signature, dark "Logistics Intelligence" workspace). The light values below are the M0–M8 record; the live token values and their computed contrast are in §12.1.

| Token | Value | Use | Contrast (computed) |
|---|---|---|---|
| `--color-canvas` | `#F8FAFC` | App background | — |
| `--color-surface` | `#FFFFFF` | Tables, panels, drawers | — |
| `--color-surface-subtle` | `#F1F5F9` | Zebra rows, hovered row | — |
| `--color-text` | `#0F172A` | Body text | 17.85 on surface; 17.06 on canvas |
| `--color-text-muted` | `#475569` | Secondary text, helper | 7.58 on surface; 7.24 on canvas |
| `--color-text-subtle` | `#64748B` | Timestamps, placeholders (never sole label) | 4.76 on surface |
| `--color-border-divider` | `#E2E8F0` | Decorative separators | 1.23 (decorative only) |
| `--color-border-control` | `#64748B` | Inputs, checkboxes, selects | 4.76 (≥ 3:1 non-text) |
| `--color-action` | `#5B52F0` | Primary buttons (white text), links (§11; was `#2563EB`) | white on it 5.37; on canvas 5.00 |
| `--color-action-strong` | `#1D4ED8` | Hover/pressed | white on it 6.70 |
| `--color-focus` | `#5B52F0` | 2 px focus ring + 2 px offset | 5.37 vs white |
| `--color-brand` | `#EA580C` | Logo mark, non-text brand accents only | — |
| `--color-brand-text` | `#C2410C` | Brand-coloured text if ever needed | 5.18 on surface |
| `--color-danger` | `#B91C1C` text / `#FEF2F2` bg | Breached, errors, destructive | 6.47 on white; 5.91 on bg |
| `--color-danger-solid` | `#DC2626` | Destructive button (white text) | 4.83 |
| `--color-warning` | `#92400E` text / `#FFFBEB` bg | Due soon, needs review | 6.84 on bg |
| `--color-warning-icon` | `#B45309` | Warning icons | 5.02 on white |
| `--color-success` | `#166534` text / `#F0FDF4` bg | Resolved, matched, complete | 6.81 on bg |
| `--color-success-icon` | `#15803D` | Success icons | 5.02 on white |
| `--color-info` | `#075985` text / `#F0F9FF` bg | Informational, waiting external | 7.09 on bg |

Rules: components use semantic tokens only (no raw hex); orange brand never used for warning/danger; red never used for brand.

### 2.2 Status badge mapping (icon + text + colour)

| Meaning | Token | Icon (SVG set, e.g. Lucide) | Examples |
|---|---|---|---|
| Critical / breached / failed | danger | `alert-octagon` | Breached, Delivery failed, Lost, Rejected, Currency mismatch |
| Attention / due soon / review | warning | `alert-triangle` | Due soon, Needs review, Partial, Short paid, On hold |
| In progress / neutral flow | info | `loader` (static icon, no spin) / `clock` | In transit, In progress, Waiting external |
| Done / good | success | `check-circle` | Delivered, Resolved, Matched, Complete, Finalized |
| Inactive / terminal neutral | muted | `circle` | Cancelled, Closed, Draft |

Icon library choice (Lucide or Radix Icons) confirmed in M1 with licence check.

### 2.3 Typography

| Role | Font | Size / line-height (px) | Weight | Notes |
|---|---|---|---|---|
| Page title | Fira Sans | 24 / 32 | 600 | One per page |
| Section title | Fira Sans | 18 / 28 | 600 | |
| Body | Fira Sans | 14 / 20 (compact) · 16 / 24 (comfortable, forms) | 400 | Forms always 16 px to avoid mobile zoom |
| Table cell | Fira Sans | 14 / 20 | 400 | `font-variant-numeric: tabular-nums` |
| Metric value | Fira Sans | 28 / 36 | 600 | Tabular numerals |
| Label | Fira Sans | 13 / 18 | 500 | Never below 12 px |
| Helper / timestamp | Fira Sans | 12 / 16 | 400 | |
| IDs, tracking, amounts column | Fira Code | 13 / 20 | 400 | Optional per DR-003 |
| Arabic UI | Noto Sans Arabic | +1 px vs Latin role, line-height +4 px | same | Arabic needs more vertical room |

Licences: Fira Sans, Fira Code and Noto Sans Arabic are bundled from `@fontsource/*` 5.3.0, whose package metadata declares **OFL-1.1** (verified in M1 on 2026-11-08 from the installed packages; see [DEPENDENCY_REVIEW](../dependencies/DEPENDENCY_REVIEW.md)). Icons: `lucide-react` 1.61.0, **ISC**. Fonts are self-hosted (no third-party font CDN at runtime — privacy and CSP).

### 2.4 Spacing, layout, density

- 4 px base, **8-point rhythm**: `--space-1` 4, `--space-2` 8, `--space-3` 12, `--space-4` 16, `--space-6` 24, `--space-8` 32 (density 8 → dashboard scale 8–32).
- Density presets: **compact** (table row 36 px, cell padding 8/12) default on ≥ 1024 px; **comfortable** (row 44 px, padding 12/16) default on touch and selectable by user.
- Radius: 6 px controls, 8 px panels; no nested cards.
- Shadows: only for overlays (drawer, dialog, popover).
- Max reading width 1600 px; nav 240 px expanded / 64 px rail.

### 2.5 Motion

- Durations 150–250 ms, `ease-out` enter, faster exit; only opacity/transform.
- No row enter animations; no spinners for < 300 ms operations (avoid flicker); skeletons for initial loads.
- `prefers-reduced-motion: reduce` → transitions off except opacity ≤ 100 ms.

## 3. Component guidance

### 3.1 Table anatomy
Header (sticky, sortable buttons with `aria-sort`) · column chooser · filter bar with visible active-filter chips · selection checkbox column · row overflow menu (`⋯`, labelled "Actions for order 10482") · row click opens detail (drawer/page) · pagination "Load more" with count text · bulk action bar (bottom, sticky, shows count + Clear) · empty/no-results rows · numeric columns right-aligned (logical `text-align: end`) with tabular numerals · truncated text shows full value in tooltip **and** is available to screen readers.

### 3.2 Money, dates, PII
- Money: `EGP 1,250.00`; negative `−EGP 50.00` (true minus sign) with semantic word ("short", "refund decision") nearby; never colour-only; amounts formatted from string minor units via BigInt helper.
- Dates: relative for recency ("2 h ago") **plus** absolute on focus/hover and in exports; always workspace timezone; timezone abbreviation shown in headers of time columns ("Time (Cairo)").
- PII: masked phone `+20 1•• ••• •123`, masked address "Giza, Dokki, ••••"; reveal button with key icon, text "Reveal", logs audit; revealed value hidden again on navigation.

### 3.3 Dialogs, drawers, toasts, validation
- Drawer for detail/review; dialog only for confirmation of destructive/irreversible actions (states consequence in plain words, e.g. "Finalizing locks 182 lines. Corrections will need an adjustment.").
- Toast for completed server actions (with "View" link); errors in-place (inline + summary), not toast-only.
- Unsaved changes: confirm before leaving import wizard / forms with edits.
- Undo: not offered for state transitions (they are audited commands); offered only for note drafts and filter changes.

### 3.4 Loading, empty, stale
- Skeletons sized to final layout (no CLS).
- Empty states give the reason and one next action ("No exceptions right now. Import carrier updates to check for new issues.").
- Stale data label when > 5 min since load, with Refresh.

## 4. RTL mirroring rules
- Use logical properties/utilities exclusively (`ms/me/ps/pe/start/end`, `border-s`, `text-start`).
- Mirror: navigation position, drawer side, chevrons/back arrows, progress steppers, breadcrumbs separators.
- Do **not** mirror: logo, numbers, amounts, tracking IDs, phone numbers, timestamps, checkmarks, media icons; wrap LTR tokens in `<bdi>`.
- Test with pseudo-locale and Arabic sample strings (long names) at 360 px and 1440 px.

## 5. Keyboard map (app-wide)

| Key | Action | Scope |
|---|---|---|
| `/` | Focus search | global |
| `g` then `a` / `o` / `r` / `c` | Go to Action Center / Orders / Returns / COD | global |
| `j` / `k` | Next / previous row | lists |
| `Enter` | Open focused row | lists |
| `x` | Toggle row selection | lists with selection |
| `a` | Claim / assign to me | Action Center |
| `Esc` | Close drawer/dialog, return focus | overlays |
| `?` | Shortcut help | global |

Shortcuts are single-key only when focus is not in a text field; all can be disabled in user preferences (WCAG 2.1.4).

## 6. Live-region policy
- One polite live region per page for results ("48 orders", "Claimed EX-1042", "18 of 20 assigned, 2 failed").
- Assertive only for blocking errors (session expired, offline).
- No announcements for background polling unless the user's open item changed ("This exception was updated by Karim — reload").

## 7. Pre-delivery checklist (per screen, from runbook §5)
Breakpoints 360/390/768/1024/1440/1920 · 200%/400% zoom · keyboard-only path · focus visible and not obscured · SR names/roles · contrast + non-colour cues · reduced motion · long Arabic/English strings · loading/empty/no-results/error/offline/stale · conflict and permission denial · no PII leak to unauthorized roles · screenshot metadata (viewport, SHA, browser, seed).

## 8. M1 implementation status

| Item | Where | Evidence |
|---|---|---|
| Colour, radius and type tokens (§2.1, §2.3) | `apps/web/src/styles/app.css` (`@theme`), generating utilities such as `bg-surface`, `text-text-muted`, `border-border-control`, `text-page-title` | Hex values are this document's §2.1 values; four tinted backgrounds added as tokens (`danger-bg`, `warning-bg`, `success-bg`, `info-bg`) |
| Computed contrast (T-060) | `apps/web/src/design/contrast.test.ts` reads the shipped CSS and checks 58 text pairs (≥ 4.5:1) and 39 non-text pairs (≥ 3:1) since the final signature (was 18 and 7); spot-checks the §12.1 values 15.13, 4.70, 3.84 and 6.16 | Passing in `npm run test:unit` |
| Fonts | Self-hosted via `@fontsource` (no CDN) | CSP `font-src 'self'` |
| Focus, reduced motion | 2 px focus-visible ring + offset; `prefers-reduced-motion` stops transitions and the skeleton shimmer | E2E keyboard test checks a visible focus indicator |
| Components | `apps/web/src/components/ui.tsx` (Button, TextField, SelectField, ErrorSummary, StatusBadge, Notice, PageHeader, Panel, EmptyState, SkeletonRows), `states.tsx`, `ConfirmDialog.tsx` (Radix) | Web unit tests (`shell.test.tsx`) |
| Shell (SCR-22) | `apps/web/src/layout/AppShell.tsx`: skip link, demo banner, offline banner, rail at `md`, 240 px nav at `lg`, bottom nav with "More" sheet below `md` | E2E 360 px test; axe on 7 screens |
| Phone pattern for tables | Team renders a row list below `md`; the Audit log does not yet ([M1_UI_AUDIT](../milestones/M1_UI_AUDIT.md) P2-2) | — |
| Dark mode | The app is dark-only since the final signature (§12); there is no light/dark switch | `contrast.test.ts` |
| Arabic / RTL | Logical properties throughout and `dir` on `<html>`; no Arabic catalogue in M1, so RTL rendering is **NOT TESTED** | — |

Known gaps from the M1 Impeccable audit, as of the M1 hardening pass ([M1_RELEASE_READINESS](../milestones/M1_RELEASE_READINESS.md)): **fixed**: controls are 44 px on a coarse pointer (`pointer-coarse:min-h-11`, 36 px kept for mouse), the brand-mark stroke uses `--color-surface`, and audit actions show plain-language labels. **Open**: Audit log has no phone row list (P2-2), one 609 kB bundle (P2-4), `text-[0.8125rem]` on the request-ID cell (P3-1), one single-word last line in password help text (P3-2).

## 9. Control Tower layer (premium UI, 2026-11-14)

**Status: PROPOSED.** Ships on branch `feature/orderbridge-premium-ui`. It becomes approved only when the owner merges the PR. It adds to §1–§8 and changes none of their rules. The approved tokens keep their values, with three exceptions listed below. Rationale, evidence and the open decisions are in [premium-ui/CONTROL_TOWER.md](premium-ui/CONTROL_TOWER.md).

**Direction.** The structure is deep navy: the sidebar plus the briefing header. Work happens on bright surfaces. Electric blue is used for actions. Teal marks progress and operational emphasis. Amber, orange and red mean status only. Gradients appear in two places: the briefing header bar and the map's route line. There is no 3D and no decorative imagery.

### 9.1 Token changes and additions (`apps/web/src/styles/app.css`)

| Token | Value | Use |
|---|---|---|
| `canvas` | `#f3f5f9` (was `#f8fafc`) | Page background. Cards (`surface`, white) now separate from it visibly |
| `text-subtle` | `#5b687c` (was `#64748b`) | Keeps ≥ 4.5:1 on the darker canvas and on `surface-subtle` |
| `radius-panel` | `10px` (was `8px`) | Cards |
| `nav`, `nav-raised`, `nav-active`, `nav-border` | `#0b1b33`, `#132a4d`, `#1a3a66`, `#1f3a60` | Sidebar structure |
| `nav-text`, `nav-muted`, `nav-strong` | `#c3cfdf`, `#9fb1c9`, `#ffffff` | Text on navy |
| `nav-line`, `nav-focus` | `#2dd4bf`, `#60a5fa` | Active-item edge line; focus ring inside `.on-nav` |
| `ops`, `ops-bg` | `#0f766e`, `#e6f6f3` | Eyebrow labels, progress (journey "done") |
| `action-bg` | `#eef4ff` | Selected tab, open row |
| `bar-danger/warning/success/info/ops/action/neutral` | `#dc2626` `#d97706` `#16a34a` `#0284c7` `#0d9488` `#2563eb` `#7b8aa0` | Chart marks only (non-text, ≥ 3:1 on white) |
| `shadow-panel`, `shadow-raised` | Two soft shadows | Cards; menus and popovers |

Every new text pair is checked at ≥ 4.5:1 and every new non-text pair at ≥ 3:1. The checks read the shipped CSS, in `apps/web/src/design/contrast.test.ts` (47 tests).

### 9.2 Shell
- **Sidebar:** navy, with two groups ("Operate", "Workspace").
  - Workspace identity tile: initial, name, role.
  - Active item: `nav-active` fill plus a teal start-edge line.
  - Action Center badge: the open-issue count, red when any issue is past SLA. It has sr-only text and reuses the queue's exact server count.
  - Collapse to a 72 px rail is the existing behaviour.
- **Header:** white and sticky. Shows the workspace switcher and the user menu with an initial avatar. Phones keep the bottom nav and the "More" sheet.

### 9.3 Visualization kit (`apps/web/src/components/viz.tsx`)
- **Components:**
  - `StackedBar`, `Donut`, `BarList` and `ColumnChart` are hand-written SVG and CSS with no chart library.
  - `MetricTile` and `Legend` complete the kit.
- **Accessibility:** every mark is `aria-hidden`. The numbers are always printed next to the mark as text, so meaning never depends on colour or shape.
- **Missing data:** `ColumnChart` draws a missing value (`null`) as a dashed "not loaded" column, never as zero.
- **Motion:** none. Under `prefers-reduced-motion` nothing changes.

### 9.4 Honesty rules for numbers
1. **Exact counts:** use the server's exact counts wherever the API returns them (tab counts, `totalCount`, return view counts).
2. **Samples:** a module built from the first page (≤ 100 records) labels itself as a sample. It never presents that sample as a total.
3. **Incomplete coverage:** a day or bucket the loaded rows do not fully cover shows "not loaded", never an undercount.
4. **Delivered share:** described as "a share of these shipments, not a success rate".
5. **No tracking or AI claims:** no live-tracking claims, no predictions, no AI wording.

### 9.5 Operations overview (SCR-04 operational snapshot)
- **Route:** `/w/:id/overview`.
- **Roles:** OWNER, OPERATIONS_MANAGER, FINANCE and VIEWER. The workspace home stays the Action Center (SCR-05).
- **Data:** read from four existing list endpoints. No new API.
- **Modules:**
  - KPI row: open, past SLA, unassigned, returns to review, orders in the last 7 days.
  - **Operations map**, signature element: five route stations, three exception branches, and a carrier × stage heat table.
  - SLA compliance.
  - Most urgent now: top 5 issues.
  - Exception mix.
  - Carrier performance.
  - Returns overview.
  - Order intake: 7 days, local time.
  - Shipment status.
- **Failures:** each module fails on its own:
  - a 403 shows "Not available for your role";
  - any other error shows a message plus Retry.
- **Spec conflict:** SCR-04/FR-051 asks for KPI-01…08 tiles with no decorative charts, and F-33 is still open. Owner decision requested in CONTROL_TOWER.md §5.

### 9.6 Order journey (order detail)
- **Lanes:** one lane per state machine: Order, Shipment (latest), Return (latest), Issues (most urgent). Lanes never merge or overwrite each other (§6 of CLAUDE.md, ADR-0005).
- **Step states:** done (teal), current (blue ring), problem (amber), to do (hollow).
- **Off-path states:** shown after the steps: on hold, delivery failed, rejected, waiting.
- **Times:** shown only when the loaded history contains them.
- **Data:** built from the queries the order panels already make. No extra requests.
- **Layout:** vertical below `sm`, horizontal above.

### 9.7 Shift briefing (Action Center)
- **Placement:** a navy header bar above the tabs.
- **Content:** SLA share with a stacked bar; owner buttons (past SLA, unassigned, mine, snoozed) that switch the tab; a severity bar list.
- **Numbers only:** it shows no issue titles, because the queue below is the list.
- **Data:** shares its query with the overview.
- **Failure:** renders nothing on error, because the queue shows the error.

## 10. Premium redesign (2026-11-23)

**Status: PROPOSED.** Frontend presentation only, on top of §9. No API, schema, permission, KPI formula or COD rule changes. It becomes approved only when the owner merges it. Before/after evidence: `docs/milestones/m8-screenshots/` (before, main `975971e`) and `docs/milestones/redesign-screenshots/` (after).

**Direction.** Approved concepts: 6 (Operations Control Tower and map), 3 (order journey with a contextual action layout), 4 (operations intelligence), and a 3 + 6 hybrid sidebar.
- Deep navy/indigo for structure, bright surfaces for work.
- Violet (`insight`) marks analytics; teal (`ops`) marks progress; blue is for actions.
- Amber, red and green mean status only.
- Bento grids, stronger type, restrained shadows.
- Two gradients only: the navy shell's vertical deepening and the faint hero band behind signature page titles. No decorative imagery.

### 10.1 Token changes and additions (`apps/web/src/styles/app.css`)

| Token | Value | Use |
|---|---|---|
| `canvas`, `surface-subtle` | `#f4f6fb`, `#f1f4f9` | Page background; quiet fills |
| `surface-sunken` | `#e9edf5` | Tracks behind bars and gauges |
| `nav`, `nav-deep`, `nav-raised`, `nav-active`, `nav-border` | `#0b1230`, `#070c22`, `#151e47`, `#1f2b62`, `#26316b` | Indigo shell (replaces the §9.1 navy values) |
| `nav-text`, `nav-muted`, `nav-focus`, `nav-glow` | `#c7cfe8`, `#9aa6cb`, `#7ea6ff`, `#6d5efc` | Text and focus on the shell; brand mark gradient end |
| `insight`, `insight-bg`, `bar-insight` | `#6d28d9`, `#f3effe`, `#7c3aed` | Analytics labels and marks |
| `radius-control`, `radius-panel` | `8px`, `14px` | Controls; cards |
| `shadow-panel`, `shadow-raised`, `shadow-lift` | Soft layered shadows | Cards; menus; card hover |
| `text-display` | `2rem / 2.25rem` | KPI values |

Utilities: `nav-surface`, `hero-band`, `card-lift` (hover lift; the global reduced-motion rule removes its transition). Keyframes `ob-flow` animate the network route only under `motion-safe`. Every new pair is checked by `apps/web/src/design/contrast.test.ts` (56 tests: text ≥ 4.5:1, marks ≥ 3:1).

### 10.2 Pilot KPI cards (KPI-01 … KPI-08)
- Five large cards, then a compact row; the order follows `PROMINENCE` in `KpiPanel.tsx`. Laptop widths lay them out 2 + 3, wide screens 5 in a row.
- Values, windows and permissions are the server's (FR-051). Each definition sits behind an "What … counts" button (`aria-expanded`, Esc closes).
- **Comparison:** from the server's `period=previous` answer, requested only after the current period loads. Ratios differ in percentage points from rounded tenths (integer arithmetic); durations say faster/slower; amounts say more/less in the same currency. A different currency, a live window (KPI-03) or a missing value gives no comparison.
- **No sparklines on KPIs:** the API keeps no per-day KPI history.

### 10.3 Operations network (Overview)
- An abstract delivery-flow diagram, not geography. Labelled "Not live tracking". Positions are fixed stage slots; node size follows the shipment count.
- Data: the 100 most recent shipments' latest stored status. Filters: carrier, "with open issues only".
- Each node is a button whose name carries its count; hover, focus or press shows the stage details (count, share, issues, by-carrier bars).
- The stacked "Shipments by stage" bar repeats every number as text and is the only form on phones (the canvas is hidden below `sm`). The carrier × stage table sits in a disclosure.

### 10.4 Operations intelligence (Overview)
Each panel names its source, window and denominator:
- **Order and shipment health:** orders placed per day for 7 days (exact buckets in the workspace zone; an incomplete fetch says so) as an area chart with printed values and an sr-only list; recent shipments by status.
- **SLA performance:** KPI-01 this week vs last week (two server values, no line, says why); open issues by deadline.
- **Carrier performance:** per carrier, a share of these shipments, not a success rate.
- **COD reconciliation insights (OWNER, FINANCE only):** line counts and the NEEDS_REVIEW amount summed from the six latest statements' server totals; no recalculation. Other roles see "Not available for your role" and no request is made.
- **Exception mix, Returns overview, Recent operational issues table.**
- **Highlights:** exact server counts with links; the orders sparkline appears only when all 7 days are loaded.

### 10.5 Order command center (order detail)
- **Hero:** order number, status and payment badges, placed time, source; summary tiles (order total, cash to collect or prepaid, units, payment) from the order's stored fields.
- **Tabs:** Overview (journey lanes, items, money), Shipments, Returns, COD (only for a COD order and `cod.read`), Activity (timeline and notes). Deep-linkable with `?tab=`; arrow keys, Home and End move between tabs; tabs wrap on phones.
- **Rail:** status actions, open issues and customer, sticky from `lg`; below the content on phones.
- Layout follows the space each part gets, not the viewport (container queries), so 200 % text never overflows: the rail sits beside the content from a 56rem container, and each journey lane puts its label above the steps until the lane is 48rem wide.
- Lanes keep separate state machines (ADR-0005). A return never changes the order lane; a refund decision is labelled a decision, not a transfer.

### 10.6 Shell
- Brand mark with gradient, name and tagline; grouped navigation (Operate, Finance, Workspace); counters for open issues and returns waiting for review; active item with gradient fill and teal edge.
- Header: workspace switcher, section breadcrumb (from `xl`), order search (order number, ID or customer → Orders `q`), user menu.
- Team, Settings and Audit pages carry the "Workspace" eyebrow; Settings' workspace and account tabs sit on a card surface.

## 11. Signature control tower (2026-11-24)

**Status:** PROPOSED with the redesign branch `feature/signature-control-tower`. Direction, audit and review against the brief: `docs/design/signature/DIRECTION.md`. Data behind every figure: `docs/design/signature/DATA_SOURCES.md`. Where this section and §9–§10 disagree, this section wins.

### 11.1 Tokens (`apps/web/src/styles/app.css`)
| Token | Value | Use |
|---|---|---|
| `canvas` | `#f4f7fc` | Page background |
| `action`, `action-strong`, `focus`, `bar-action` | `#5b52f0`, `#4a40d8`, `#5b52f0`, `#5b52f0` | Brief's electric indigo, darkened for 5.37:1 with white text |
| `nav`, `nav-raised`, `nav-active`, `nav-line` | `#0b1224`, `#172440`, `#1d2d52`, `#06b6d4` | Midnight shell; cyan rule on the active item (navy only) |
| `deck`, `deck-raised`, `deck-sunken`, `deck-line`, `deck-text`, `deck-muted`, `deck-accent(-strong)`, `deck-control`, `deck-empty` | see file | The one dark surface on the Overview; `deck-theme` re-points surface, text, border, focus and chart variables inside it |
| `geo-1…5` | `#1d5f7c #0a7a99 #0a9cbc #2cc7e3 #93ebf9` | Map ramp on the deck (sequential cyan; validator: dark, ordinal, PASS) |
| `heat-1…5` | `#a9a3ff #8a82fb #645aea #4f45d4 #33299e` | Heatmap ramp on white (sequential indigo; light, ordinal, PASS); white text on steps 3–5 ≥ 5.0:1 |
| `flow-path/done/off/idle`, `deck-path/done/off/idle` | `#5b52f0 #178a5c #c4610f #8592a8`; `#7a72ff #1f9e6b #c9781a #6f7ea0` | Stage meaning, three hues plus gray (four or more stage hues failed colour-vision separation) |

The deck, map, heatmap and flow tokens sit in an `@theme static` block: components name them at runtime (`var(--color-geo-${step})`), which Tailwind cannot see, so they must always be emitted.

**Removed:** `hero-band`, `card-lift`, `shadow-panel`, `shadow-lift`, keyframes `ob-flow`, the gradient KPI top rule and page eyebrows (`PageHeader` has no `eyebrow` prop). Panels are flat: border, no shadow, no icon tile. `shadow-raised` stays for menus and tooltips.

### 11.2 Principles
1. One dark deck per screen at most; everything else flat and light.
2. Every number on the Overview is counted by the server for a stated window; samples are not used where an aggregate exists.
3. Geography means the governorate of the shipping address, counted. Nothing moves on the map: no positions, routes or GPS.
4. Colour never carries meaning alone: every mark has its number as text and a table or list equivalent.
5. Structure over decoration: no gradients, hover lift, icon tiles or eyebrows.

### 11.3 Overview
- **Header:** title, intro, workspace, data time; the shipment window (7 / 30 / 90 days, `aria-pressed` group, `?window=`) and Refresh.
- **Level 1:** pilot KPIs (§10.2, decoration removed).
- **Level 2:** the deck "Shipments across Egypt" (8 of 12 columns) beside Operational highlights and Most urgent now.
  - **Governorates view:** choropleth (`aria-hidden`), Nile Delta / Cairo / canal inset at about 3×, legend with count ranges, ODbL attribution, and the ranked list of governorates as `aria-pressed` buttons (the keyboard and screen-reader path). Unrecognized and Not given are listed apart.
  - **Delivery stages view:** the §10.3 network, now fed by the same exact aggregate.
  - Carrier, open-issues and governorate filters apply to both views. The map chunk loads lazily.
- **Level 3, Performance:** Status flow (Sankey; table always on phones, behind a disclosure from `sm`) | SLA performance; Carriers by stage (heatmap table, every count printed) | Exception mix (severity table: open, past SLA, no owner; ranked category bars) | Order and shipment health | Returns | Recent issues | COD insights (adds net remitted by matching status; bar only when no part is negative).

### 11.4 Other surfaces
- Order command center: flat header with one divided fact row (order total, cash to collect or prepaid, items); journey lanes are divided rows, not cards in a card.
- Shell: active item is `nav-active` with a cyan start rule; group headings in sentence case; identity tile flat.
- All pages: no eyebrows (the breadcrumb carries the section), no panel shadows.

## 12. Final signature: Logistics Intelligence (2026-11-24)

**Status:** PROPOSED with `feature/final-signature-release`, awaiting owner acceptance. Evidence: `docs/milestones/FINAL_SIGNATURE_REPORT.md`. Data rules for the Overview: `docs/design/signature/FINAL.md`. Where this section and §2.1 or §9–§11 disagree, this section wins.

The whole app is one dark workspace ("OrderBridge — Logistics Intelligence"). It is not an inverted light theme: every token was chosen for its role on the dark canvas and re-checked by `contrast.test.ts`. `html` sets `color-scheme: dark` (native selects, date pickers, scrollbars) and `accent-color: action` (checkboxes, radios).

### 12.1 Tokens (`apps/web/src/styles/app.css`), computed contrast
| Token | Value | Use | Contrast |
|---|---|---|---|
| `canvas` / `surface` / `surface-subtle` / `surface-sunken` | `#0b1020` / `#141e35` / `#1a2742` / `#0f1729` | Page, panels, raised rows and secondary buttons, inputs | — |
| `text` | `#f1f5f9` | Body text | 15.13 on surface; 17.28 on canvas |
| `text-muted` / `text-subtle` | `#94a3b8` / `#8794aa` | Secondary text; timestamps | 6.46 / 5.40 on surface; subtle 5.83 on sunken |
| `border-divider` / `border-control` | `#263551` / `#6b7a99` | Decorative lines; input, checkbox and select borders | control 3.84 on surface, 4.14 on sunken (≥ 3:1) |
| `action` / `action-strong` | `#635bff` / `#5248ec` | **Fill only**: primary buttons, selected segments | white on it 4.70; as a non-text mark 4.03 on canvas |
| `action-text` / `action-text-strong` | `#a5a0ff` / `#c7c4ff` | Links and text in the action colour | 7.16 on surface; 8.18 on canvas |
| `focus` | `#8f89ff` | 2 px focus ring | 5.68 on surface |
| `danger`, `warning`, `success`, `info` (text) | `#fb7185`, `#fbbf24`, `#4ade80`, `#67e8f9` | Status text and icons, each with a dark `*-bg` tint | 6.16, 9.93, 9.51, 11.44 on surface |
| `danger-solid` | `#e11d48` | Destructive button fill (white text) | — |
| `nav`, `nav-deep`, `nav-raised`, `nav-active`, `nav-line` | `#0d1428`, `#090e1d`, `#172440`, `#1e2a50`, `#22d3ee` | Sidebar; cyan start rule on the active item | nav-text 12.08, nav-muted 7.67 on nav |
| `brand` / `brand-text` | `#ea580c` / `#fb923c` | Brand mark (non-text) / brand-coloured text | — |
| `ops`, `insight` (+ `*-bg`) | `#2dd4bf`, `#a78bfa` | Emphasis tints for operations and definitions | — |
| `bar-*` | danger `#f43f5e`, warning `#f59e0b`, success `#22c55e`, info `#22d3ee`, ops `#14b8a6`, action `#7a72ff`, neutral `#64748b`, insight `#8b5cf6` | Chart marks (always with the number as text) | — |
| `scrim` | `#02040a` | Dialog and sheet backdrop (`bg-scrim/70`) | — |
| `geo-1…5` / `perf-1…5` / `risk-1…5` | cyan `#1d5f7c…#93ebf9` / teal `#134e4a…#5eead4` / rose `#5c1f33…#fda4af` | The three map modes (shipments, delivered share, open issues) on the deck | step 3 on deck: 5.44 / 4.70 / 3.06 |
| `heat-1…5` | `#34388a #4840b8 #5b52f0 #8f89ff #c7c4ff` | Carriers-by-stage heatmap, dark to light | white ink on 1–3, canvas ink on 4–5 (tested) |

**Why action is split:** one indigo cannot be both a fill under white text and readable link text on a dark surface. `#635bff` (the brief's value) carries white text at 4.70:1 but reaches only 4.03:1 against the canvas, so link text uses `action-text`. Brief values refined: text `#F1F5F9`, canvas `#0B1020` and muted `#94A3B8` kept; critical `#F43F5E`, warning `#F59E0B`, success `#22C55E` and cyan `#22D3EE` kept for marks, with lighter values for status text.

`deck-theme` now only re-points surface, text and border tokens to the deck values; actions and chart colours are the app's own, so no button inside the deck puts white text on a light indigo.

### 12.2 Shell
- Sidebar groups (sentence case, `aria-labelledby` per list): **Control Tower** (Overview, Action Center), **Operations** (Orders, Shipments, Returns, COD reconciliation), **Network** (Carriers, Integrations, Sync jobs, Order import), **Workspace** (Team, Settings, Audit log). An item shows only when its role list includes the user's role and, for nested screens, `canReach(role, permission)` is true: the rule the router's `PermissionGate` applies, so there are no dead entries.
- Active item: longest whole-segment path match (`activeItem`), `aria-current="page"`, cyan start rule. Breadcrumb: group / item.
- Counters are the server's (open issues, returns to review); none are invented.
- Global search: "/" focuses it (ignored inside fields), `aria-keyshortcuts`. Workspace switcher, collapsible rail, user menu and the phone bottom bar (Action Center, Orders, Returns, More) keep their behaviour.
- The sidebar column paints the nav colour for the full page height; the nav inside is sticky.

### 12.3 Overview
- **Level 1:** the eight pilot KPIs as **one divided strip** (2, 4, then 8 across by container width), replacing §10.2's five large cards plus a compact row, so the map and the action queue sit above the fold at 1440 × 900. Each cell keeps its name, value, definition (portalled popover; Esc returns focus), window and previous-period comparison. Ratios keep a small ring. No sparklines: the API keeps no per-day KPI history.
- **Level 2:** "Shipments across Egypt" deck, views **Governorates / Delivery stages / Table**:
  - Colour the map by **Shipments** (cyan), **Delivery performance** (teal: delivered share of finished shipments, rated only with at least 3 finished) or **Open issues** (rose). One headline number per mode.
  - Filters: carrier, stage (disabled in performance mode, whose denominator ignores stage), area (Greater Cairo, Nile Delta, Alexandria and the north coast, Canal zone and Sinai, Upper Egypt, Red Sea and New Valley).
  - Hover card with exact numbers. Clicking a shape or a row in the ranked list selects a governorate and opens its breakdown (shipments, issues, delivered share, by stage, by carrier) with **Open these shipments**: the Shipments list filtered by governorate, carrier, stage statuses and window start (`GET …/shipments?governorate=`, additive, integration-tested).
  - The Table view lists every governorate with all three values and a link each.
- **Level 3:** as §11.3 (the status flow keeps the current distribution and historical transitions apart).

### 12.4 Other surfaces
Every screen uses the same tokens: flat panels with a 1 px border and a faint inner top highlight, sunken inputs, secondary buttons on `surface-subtle`, no light shadows or gradients (the Action Center briefing header is now flat).

