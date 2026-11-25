# Signature redesign — direction

**Status:** IMPLEMENTED on the branch, PROPOSED for owner acceptance. **Branch:** `feature/signature-control-tower` (not merged on its own; carried into `feature/final-signature-release`, see [FINAL.md](FINAL.md)). **Baseline:** main `ecfd425` (premium redesign, PR #14).
`docs/design/DESIGN_SYSTEM.md` stays the authority; §11 records what this direction changes.

## 1. Audit of the baseline (what read as generic)

| # | Finding | Where |
|---|---|---|
| A1 | Every module is the same rounded white panel with an icon tile and the same shadow ("SaaS card kit"). | `Panel` in `components/ui.tsx`, all Overview modules |
| A2 | Tracked uppercase eyebrows above headings and table headers. | Overview header, intelligence heading, recent-issues table |
| A3 | Indigo radial gradient wash behind the page title. | `hero-band` utility |
| A4 | Hover lift on cards that are not one action. | `card-lift` utility |
| A5 | The "map" is a diagram of stages; Egypt does not appear anywhere, yet the product is Egypt-first. | `OperationsNetwork` |
| A6 | Network and carrier panels count a sample (the 100 newest shipments), labelled as such but still a sample. | `useRecentShipments` |
| A7 | Charts are mostly stacked bars; flows between statuses and carrier × stage are not visible at all. | Overview intelligence grid |

## 2. Plan

**Subject.** A merchant's operations lead in Cairo, at a desk, mid-morning: what is moving, where, what is stuck and who owns it. The product is Egypt-first; parcels concentrate in the Nile Delta and the two big cities.

**Colour (brief palette, refined for contrast).**

| Name | Hex | Role |
|---|---|---|
| Midnight | `#0B1224` | Shell and the one dark "deck" on the Overview |
| Harbor | `#172440` | Raised surfaces on navy (active nav, deck controls) |
| Signal indigo | `#635BFF` | Action (4.7:1 with white text), focus ring, selected state |
| Cyan | `#06B6D4` | Navy only: the active-nav rule and the map ramp's top end (2.4:1 on white, so never on light) |
| Operational teal | `#14B8A6` | Navy only; on light the existing `#0F766E` text / `#0D9488` mark |
| Light canvas | `#F4F7FC` | Page background |

Chart colour (validated with the dataviz validator, OKLab ΔE, all checks PASS):
- Map on the deck, sequential cyan ramp: `#1D5F7C #0A7A99 #0A9CBC #2CC7E3 #93EBF9` (dark, ordinal, light end 2.65:1).
- Carrier × stage heatmap on white, sequential indigo ramp: `#A9A3FF #8A82FB #645AEA #4F45D4 #33299E` (light, ordinal, light end 2.24:1; white text on steps 3–5 ≥ 5.0:1, body text on steps 1–2 ≥ 5.6:1).
- Stage meaning, three hues only, all pairs: on the delivery path / delivered / off the path. Deck `#7A72FF #1F9E6B #C9781A`; light `#5B52F0 #178A5C #C4610F`. Preparing and stopped stay neutral gray. Four or more stage hues failed colour-vision separation in every combination tried, so position and labels carry the stage, colour carries only the three meanings.

**Type.** Fira Sans and Fira Code stay (approved DR; no font dependency change). Sentence-case headings, no eyebrows. Figures use tabular numerals; the deck's headline numbers are the only large type on the page.

**Layout (Overview).**

```
Control tower                         Window [7 d|30 d|90 d]  Updated 10:42  [Refresh]
KPI strip (server KPIs, unchanged numbers)
┌───────────────── deck (Midnight) ──────────────────────────┐ ┌ Needs attention ┐
│ [Egypt map | Delivery network]   Carrier ▾   Metric ▾       │ │ breached first   │
│  Egypt choropleth          Delta & Cairo magnified          │ │ …                │
│  ranked governorates (text, every number)                   │ └──────────────────┘
└─────────────────────────────────────────────────────────────┘
Performance
  Status flow (recorded changes, Sankey) ··············· | SLA this vs last week
  Carrier × stage (heatmap, exact counts) ·············· | Exception severity
  COD statements (OWNER/FINANCE) | Returns | Recent issues
```

Left-aligned throughout; numbers right-aligned in tables.

**Principles.**
1. One dark deck per screen at most; everything else is flat and light. Boldness is spent on the map.
2. Every number shown is counted by the server for a stated window; samples are not used where an aggregate exists.
3. Geography means governorate of the shipping address, counted. Nothing moves on the map; no positions, routes or GPS.
4. Colour never carries meaning alone: every mark has its number as text and a table or list equivalent.
5. Structure over decoration: no gradients, no hover lift, no icon tiles, no eyebrows.

## 3. Review against the brief

| Plan item | Generic default? | Change |
|---|---|---|
| Navy sidebar + indigo accent | Yes: the default SaaS dashboard look (and `#635BFF` is a well-known payments brand colour). The brief pins this palette, so it stays. | Distinctiveness comes from the Egypt deck and the Delta magnifier, which only make sense for this product, not from the palette. |
| Gradient hero band | Yes | Removed; flat title row with the window control. |
| Five KPI cards | Partly | Numbers and definitions unchanged (server KPIs); the card chrome is flattened into one strip. |
| Abstract network as the only "map" | No longer enough | Kept as the second view of the deck, now fed by exact counts; the first view is the governorate map. |
| Stage colours (seven hues) | Failed validation | Three meanings plus gray. |

## 4. Implemented vs proposed

| Item | State | Where |
|---|---|---|
| Read-only aggregates: shipments by governorate × carrier × status; applied status changes | Implemented (API, contracts, OpenAPI, integration tests) | `apps/api/src/modules/reporting/shipment-aggregates.ts` |
| Egypt governorate map with Delta inset, ranked list, filters | Implemented | `apps/web/src/pages/overview/Deck.tsx`, `map/EgyptMap.tsx` |
| Delivery-stages network fed by exact counts | Implemented (second deck view) | `OperationsNetwork.tsx` |
| Status flow (Sankey) with table | Implemented | `StatusFlow.tsx` |
| Carrier × stage heatmap | Implemented | `CarrierHeatmap.tsx` |
| Shipment window 7 / 30 / 90 days | Implemented | `OverviewPage.tsx` |
| COD net remitted by matching status | Implemented | `OverviewPage.tsx` (`CodAmounts`) |
| Severity table (open, past SLA, no owner) | Implemented | `OverviewPage.tsx` (`SeverityTable`) |
| Flat panels, no eyebrows, no gradients, no hover lift | Implemented app-wide | `components/ui.tsx`, `styles/app.css` |
| Order header fact row, journey as divided rows | Implemented | `OrderDetailPage.tsx`, `OrderJourney.tsx` |
| COD collected → fees → net waterfall | **Not built**: statement-level collected and fee totals do not exist | — |
| Delivery time or failure rate by governorate | **Proposed**: needs delivered-at and failure counts in the aggregate, plus a denominator rule | — |
| Map keyboard focus on shapes | **Proposed**: the ranked list is the keyboard path today | — |
| Arabic governorate labels on the map | **Proposed**: the contracts hold Arabic names; the map shows English while the UI is English-first | — |
| Dark mode | Not planned (DESIGN_SYSTEM §2.1) | — |

## 5. Critique log

**Pass 1 (rendered demo, 1440 / 1024 / 390 / 360):** chart colours missing in the build (Tailwind drops theme variables no class uses) → `@theme static`; inset framed Alexandria and the sea → moved to the Delta label points; empty governorates nearly invisible → `deck-empty` lightened (1.45:1 on the deck, step 1 is 1.83:1 against it); Sankey labels collided → last column's label hangs under its node; dashed legend shown with no backward arcs → shown only when drawn; white ink on the two lightest map steps → dark ink; heatmap names truncated → wider column; phone heatmap scrolls → visible hint.

**Pass 2 (Impeccable, degraded):** `⚠️ DEGRADED: single-context (no sub-agents were requested for this run)`. Assessment B: `impeccable detect --json` on the Overview, order detail, journey, shell, `ui.tsx` and `app.css` → `[]` (exit 0). Browser overlay injection not run; axe ran instead (map and network views at 1440 and 390: 0 violations). Assessment A (design review): specificity is carried by the Egypt deck and Delta inset, not the palette (which the brief pins); remaining generic tells found and fixed: gradient top rule, hover lift and shadow on KPI tiles, shadows on tables and settings panels, eyebrows on every page header, the order header's tile row (its payment tile repeated the badge), and journey lanes as cards inside a card. Nielsen notes: visibility of status good (every module states window and source); match with the real world good (governorates, Cairo time, EGP); recognition over recall good (ranked list beside the map); the remaining weak spot is map-shape interaction being mouse-only (list is the equivalent).
