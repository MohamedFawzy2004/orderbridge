# Signature redesign: data sources

**Status:** PROPOSED (owner review). **Branch:** `feature/signature-control-tower` (not merged on its own; carried into `feature/final-signature-release`, see [FINAL.md](FINAL.md)). **Date:** 2026-11-24.

Every figure the redesigned screens draw, where it comes from, who can read it, and whether it is exact or a sample. Rule: nothing is drawn that the server did not count or store; no trend line without per-period values; no position, route or GPS on any map.

## 1. Overview (SCR-04)

| Module | Endpoint (GET, under `/api/v1/workspaces/:id`) | Permission | Window | Exact or sample |
|---|---|---|---|---|
| Pilot KPIs (8 tiles) | `/overview/kpis?period=current\|previous` | `report.read` (unchanged) | Server KPI windows (week Sat–Fri, month), Cairo time | Exact (server) |
| Shipments across Egypt: map, ranked governorates, headline total | `/reports/shipments-by-governorate?days=7\|30\|90` (**new**) | `order.read` | Shipments created in the last N × 24 h | Exact (server aggregate) |
| Shipments across Egypt: delivery-stages view | same response, grouped by stage in the browser | `order.read` | same | Exact |
| Status flow (Sankey and table) | `/reports/shipment-transitions?days=7\|30\|90` (**new**) | `order.read` | Applied status changes whose carrier time falls in the last N × 24 h | Exact (server aggregate) |
| Carriers by stage (heatmap) | `/reports/shipments-by-governorate` (same response as the deck) | `order.read` | same as the deck | Exact |
| Order and shipment health: shipments by current status | `/reports/shipments-by-governorate` | `order.read` | same as the deck | Exact |
| Order and shipment health: orders per day | `/orders?…` (unchanged) | `order.read` | Last 7 days, Cairo days | Exact when the list is complete; otherwise labelled partial |
| Operational highlights, Most urgent now, SLA performance, Exception mix, Recent issues | `/exceptions?…` (unchanged) | `exception.read` (unchanged) | Open now | Exact counts from `counts`; mixes from the list, labelled a sample when `hasMore` |
| Returns overview | `/returns?…` (unchanged) | `return.read` (unchanged) | All returns | Exact (`counts`) |
| COD reconciliation insights (lines and **new** money by matching status) | `/cod/statements?…` (unchanged) | `cod.read` full (OWNER, FINANCE); others see "not available for your role" and no request is made | Up to the 6 most recent statements (the subtitle states how many) | Exact server totals per statement, summed as `bigint` |

**Shipment window.** One control (7 / 30 / 90 days, default 30, kept in the URL as `?window=`) drives every aggregate above marked with N. The server accepts only those three values (`days` outside them → 422). KPIs keep their own periods and are not affected.

**Governorate.** Taken from the order's stored shipping address field `governorate` and matched on the server to one of the 27 ISO 3166-2:EG codes (`packages/contracts/src/geography.ts`: English, Arabic and common spellings, WooCommerce `EGC`-style codes). Text that matches none is counted as **Unrecognized**; an empty field as **Not given**. The matcher never guesses (for example "Nasr City" is not mapped to Cairo). Only codes and counts leave the server: no address text, customer data or tracking number is in either response (asserted in `reporting-aggregates.int.test.ts`).

**Open issues on the map.** A shipment counts "with open issues" if it has at least one exception in OPEN, ASSIGNED, IN_PROGRESS or WAITING_EXTERNAL.

**Status changes.** Only events the server applied (`applied = true`, `from_status <> to_status`). Refused transitions (ILLEGAL_TRANSITION) and unmapped carrier codes are excluded and the chart says so. A change back along the journey is drawn as a dashed arc.

**COD money.** Per statement, the server returns net remitted per matching status (`totals[status].amountMinor`) and the lines total (EGP lines only). The Overview adds these exactly; it does not compute fees, expected remittance or variance. A collected → fees → net waterfall is **not** drawn: collected amount and fee exist only per line and can be missing. When the per-status parts differ from the lines total, the panel says so instead of reconciling them.

## 2. Map boundaries

| Item | Value |
|---|---|
| Source | geoBoundaries gbOpen, EGY ADM1, simplified release |
| URL (pinned commit) | `https://github.com/wmgeolab/geoBoundaries/raw/9469f09/releaseData/gbOpen/EGY/ADM1/geoBoundaries-EGY-ADM1_simplified.geojson` |
| SHA-256 of the downloaded file | `6f521038eaf80b2925677b05f1fcb65f5f976bfd61ebbe0aef369c85895336a2` |
| Upstream data | OpenStreetMap contributors (via geoBoundaries / wmgeolab) |
| Licence | Open Data Commons Open Database License 1.0 (ODbL): attribution required; a derived database is distributed under ODbL |
| Processing | `scripts/build-egypt-map.mjs`: equirectangular projection (cos 27°), Douglas–Peucker 0.45, islands under 6 units² dropped, 0.1-unit rounding, label point inside the largest polygon |
| Output | `apps/web/src/pages/overview/map/egypt-governorates.ts` (27 shapes; licence header in the file); lazy chunk `EgyptMap-*.js`, 29.8 kB (11.9 kB gzip) |
| Attribution on screen | Under the map: "Boundaries © OpenStreetMap contributors, ODbL, via geoBoundaries. Generalized for an overview, not survey-accurate." |
| Downloaded | Once, with owner approval, for this redesign. The raw GeoJSON is not committed. |

Boundaries are generalized; they imply no position on any boundary. The map shows counts per governorate only: no parcel, route, depot or live movement is drawn, and no address is sent to any map service (there is no map service; the shapes ship with the app).

## 3. What is not shown, and why

| Idea | Why not |
|---|---|
| Live parcel positions, routes, depots | No GPS or position data exists; addresses must not be geocoded or sent to third parties. |
| Trend lines for KPIs or map counts | The server keeps no per-day history for them. |
| Forecasts, conversion rates, carrier "scores" | Not counted anywhere; would be invented. |
| COD waterfall (collected → fees → net) | Statement-level collected and fee totals do not exist; per-line values can be missing. |
| Delivery time by governorate | Would need delivered-at per shipment in the aggregate; proposed, not built (see the report). |
