# Final signature: Logistics Intelligence (data rules)

**Status:** PROPOSED (owner review). **Branch:** `feature/final-signature-release`. **Date:** 2026-11-24.
**Design tokens and layout:** [DESIGN_SYSTEM §12](../DESIGN_SYSTEM.md#12-final-signature-logistics-intelligence-2026-11-24). **Earlier data sources (unchanged):** [DATA_SOURCES.md](DATA_SOURCES.md).

The final signature adds no new aggregate. It reads the same `shipments-by-governorate` response as the signature control tower (cells of region × carrier × current status, each with `shipments` and `withOpenIssues`, for shipments created in the last 7, 30 or 90 days) and adds one optional filter to the existing shipment list so the map can open the shipments behind a number. This file records how every new figure is computed, so nothing on the screen is an estimate.

## 1. Map modes (`apps/web/src/pages/overview/aggregates.ts`)

| Mode | Value per governorate | Ramp | Notes |
|---|---|---|---|
| Shipments | Sum of `shipments` over the governorate's cells after the carrier and stage filters | `geo-1…5` (cyan) | Steps are fifths of the largest value on the map (`stepOf`) |
| Delivery performance | `delivered ÷ finished`, where finished = DELIVERED, DELIVERY_FAILED, RETURN_INITIATED, RETURN_IN_TRANSIT, RETURNED, LOST (`OUTCOME_STATUSES`) | `perf-1…5` (teal) | Rated only when finished ≥ `MIN_OUTCOMES` = 3; otherwise "—" and no fill. Steps are fixed fifths of 100 %. Ignores the stage filter (a stage filter would change the denominator), so the stage picker is disabled in this mode. CANCELLED is not a delivery attempt and is excluded; shipments still moving are not finished |
| Open issues | Sum of `withOpenIssues` | `risk-1…5` (rose) | Same definition of "open" as DATA_SOURCES (OPEN, ASSIGNED, IN_PROGRESS, WAITING_EXTERNAL) |

The headline number is the sum (or, for performance, the pooled ratio `Σ delivered ÷ Σ finished`) over the governorates in scope, never an average of percentages. "Unrecognized" and "Not given" are listed apart, are never drawn on the map, and have no area.

**Delivered share is not an SLA or a carrier success rate.** It is the share of shipments created in the window that have reached a final outcome and were delivered. A shipment created late in the window may not have finished yet, so the rate is about the finished subset only, and the subtitle and legend say "of N finished".

## 2. Areas

A display grouping of the 27 governorates, used only to narrow the map and the stage network. It is not an administrative unit and has no effect on the server.

| Area | Governorates (ISO 3166-2:EG) |
|---|---|
| Greater Cairo | C, GZ, KB |
| Nile Delta | DK, GH, MNF, BH, KFS, DT, SHR |
| Alexandria and the north coast | ALX, MT |
| Canal zone and Sinai | IS, PTS, SUZ, SIN, JS |
| Upper Egypt | FYM, BNS, MN, AST, SHG, KN, LX, ASN |
| Red Sea and New Valley | BA, WAD |

A unit test checks that every governorate is in exactly one area (`aggregates.test.ts`).

## 3. Drill-down to the shipment list

**Open these shipments** builds `/w/:id/shipments?governorate=…&carrierAccountId=…&status=a,b&from=<window start>` (`drillPath`). The list reads these parameters once on load and drops any that do not validate (`urlFilters.ts`, unit-tested).

| Parameter | Server behaviour |
|---|---|
| `governorate` (**new, optional, additive**) | One of the 27 codes (`z.enum`), otherwise 422. The server finds the distinct stored `governorate` texts of the workspace's orders, keeps those that the same matcher as the aggregate maps to the code, and filters on them. So the list shows the same shipments the map counted, including other spellings, and never another workspace's rows. The keyset cursor is bound to the filter (a cursor from another filter is refused). Integration tests: `shipments-governorate.int.test.ts` (spellings, tenant isolation, cursor binding, 422, every role, outsider gets the same answer for a real and a random workspace) |
| `carrierAccountId`, `status` (comma list), `from` | Existing filters, unchanged |

Unrecognized governorates cannot be filtered by code, so their link opens the window only.

## 4. Pilot KPI strip

Values, windows, definitions and the previous-period comparison are unchanged (FR-051; DATA_SOURCES §1). Only the layout changed: one divided strip instead of five large cards plus a row. No sparklines or per-day series were added: the API keeps no KPI history.

## 5. Demo data

`npm run demo:reset` now also creates a second fictional carrier ("Fictional Delta Courier") and 36 fictional orders with shipments spread across Egypt's regions, created and moved through the real API and carrier-event CSV imports (preview, then commit). Nile Crafts Demo Store goes from 24 to 60 orders and from 15 to 51 shipments. Every name, phone number, address and tracking number is invented; the demo banner and the `(fictional)` labels are unchanged.
