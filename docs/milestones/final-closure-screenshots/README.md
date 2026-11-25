# Final closure screenshots

Captured from the running fictional demo by `e2e/demo/screenshots.demo.ts`:

```
DEMO_SCREENSHOTS=1 SCREENSHOT_SET=final-closure-screenshots npx playwright test -c playwright.demo.config.ts screenshots
```

Clean checkout of commit `c2d313f`, Chromium 156.0.8078.4, locale en-GB, time zone Africa/Cairo, built app served in demo mode (`DEMO_MODE=true`) on a fresh `npm run demo:reset`. Every name, store, order, phone number and amount is fictional. These are real captures of the running app, not mockups. Full record: [metadata.json](metadata.json). Result: **128 captures, 58 checks, 0 axe violations (37 axe scans, WCAG 2.0–2.2 A/AA tags), 0 overflow findings.**

File names: `<screen>-<width>.png` is the full page at that width; `<screen>-viewport-<width>.png` is the first screen only (1440×900 or 1920×1080), what a reviewer sees without scrolling; map and chart captures are the element alone.

## Primary desktop captures (1440×900 and 1920×1080)

| Screen | Viewport 1440×900 | Viewport 1920×1080 | Full page |
| --- | --- | --- | --- |
| Control Tower (Overview) | [1440](overview-viewport-1440.png) | [1920](overview-viewport-1920.png) | [1440](overview-1440.png) · [1920](overview-1920.png) |
| Orders | [1440](orders-viewport-1440.png) | [1920](orders-viewport-1920.png) | [1440](orders-1440.png) · [1920](orders-1920.png) |
| Order Command Center (order journey) | [1440](order-journey-viewport-1440.png) | [1920](order-journey-viewport-1920.png) | [1440](order-journey-1440.png) · [1920](order-journey-1920.png) |
| Shipments | [1440](shipments-viewport-1440.png) | [1920](shipments-viewport-1920.png) | [1440](shipments-1440.png) · [1920](shipments-1920.png) |
| Action Center | [1440](action-center-viewport-1440.png) | [1920](action-center-viewport-1920.png) | [1440](action-center-1440.png) · [1920](action-center-1920.png) · [issue drawer](action-center-detail-1440.png) |
| Returns | [1440](returns-viewport-1440.png) | [1920](returns-viewport-1920.png) | [1440](returns-1440.png) · [1920](returns-1920.png) |
| Return detail | [1440](return-detail-viewport-1440.png) | [1920](return-detail-viewport-1920.png) | [1440](return-detail-1440.png) |
| COD statements | [1440](cod-statements-viewport-1440.png) | [1920](cod-statements-viewport-1920.png) | [1440](cod-statements-1440.png) · [1920](cod-statements-1920.png) |
| COD reconciliation (statement lines) | [1440](cod-statement-viewport-1440.png) | [1920](cod-statement-viewport-1920.png) | [1440](cod-statement-1440.png) · [1920](cod-statement-1920.png) |
| Integrations | [1440](integrations-viewport-1440.png) | [1920](integrations-viewport-1920.png) | [1440](integrations-1440.png) · [1920](integrations-1920.png) |
| Integration detail | [1440](integration-detail-viewport-1440.png) | [1920](integration-detail-viewport-1920.png) | [1440](integration-detail-1440.png) |
| Team | [1440](team-viewport-1440.png) | [1920](team-viewport-1920.png) | [1440](team-1440.png) · [invite refused in demo](demo-refused-invite-1440.png) |
| Settings | [1440](settings-viewport-1440.png) | [1920](settings-viewport-1920.png) | [1440](settings-1440.png) |
| Audit log | [1440](audit-viewport-1440.png) | [1920](audit-viewport-1920.png) | [1440](audit-1440.png) |
| Authentication (sign in) | [1440](sign-in-1440.png) | — | [390](sign-in-390.png) |

## Geographic map, charts and drill-down (element captures)

| View | 1440 | 1920 |
| --- | --- | --- |
| Map, mode **Shipments** | [1440](map-shipments-1440.png) | [1920](map-shipments-1920.png) |
| Map, mode **Delivery performance** | [1440](map-performance-1440.png) | [1920](map-performance-1920.png) |
| Map, mode **Open issues** | [1440](map-issues-1440.png) | [1920](map-issues-1920.png) |
| Selected governorate (Cairo) with its breakdown | [1440](map-cairo-selected-1440.png) | [1920](map-cairo-selected-1920.png) |
| Drill-down: Shipments list filtered to Cairo (`?governorate=EG-C`) | [1440](shipments-cairo-drilldown-1440.png) | [1920](shipments-cairo-drilldown-1920.png) |
| Deck view **Delivery stages** (Cairo selected) | [1440](map-stages-1440.png) | [1920](map-stages-1920.png) |
| Deck view **Table** | [1440](map-table-1440.png) | [1920](map-table-1920.png) |
| Status flow (Sankey) | [1440](status-flow-1440.png) | [1920](status-flow-1920.png) |
| Carriers by stage (heatmap) | [1440](carrier-heatmap-1440.png) | [1920](carrier-heatmap-1920.png) |

## Mobile and responsive

| Screen | 360 | 390 | 768 | 1024 |
| --- | --- | --- | --- | --- |
| Overview | [360](overview-360.png) | [390](overview-390.png) | [768](overview-768.png) | [1024](overview-1024.png) |
| Action Center | [360](action-center-360.png) | [390](action-center-390.png) · [drawer](action-center-detail-390.png) | [768](action-center-768.png) | [1024](action-center-1024.png) |
| Orders | [360](orders-360.png) | [390](orders-390.png) | [768](orders-768.png) | [1024](orders-1024.png) |
| Order journey | [360](order-journey-360.png) | [390](order-journey-390.png) | [768](order-journey-768.png) | [1024](order-journey-1024.png) |
| Shipments | [360](shipments-360.png) | [390](shipments-390.png) | [768](shipments-768.png) | [1024](shipments-1024.png) |
| Returns | [360](returns-360.png) | [390](returns-390.png) · [detail](return-detail-390.png) | [768](returns-768.png) | [1024](returns-1024.png) |
| COD statements / statement | [360](cod-statements-360.png) · [statement](cod-statement-360.png) | [390](cod-statements-390.png) · [statement](cod-statement-390.png) | [768](cod-statements-768.png) | [1024](cod-statements-1024.png) |
| Integrations | [360](integrations-360.png) | [390](integrations-390.png) · [detail](integration-detail-390.png) | [768](integrations-768.png) | [1024](integrations-1024.png) |
| Team, Settings, Audit | — | [team](team-390.png) · [settings](settings-390.png) · [audit](audit-390.png) | — | — |
| Phone "More" sheet | — | [390](phone-more-sheet-390.png) | — | — |

Also: [collapsed sidebar](sidebar-collapsed-1440.png), [400 % zoom (320 CSS px)](zoom400-overview-320.png), and the RTL smoke (`dir="rtl"`, English copy): [overview](rtl-overview-1440.png), [Action Center](rtl-action-center-1440.png), [orders](rtl-orders-1440.png), [order journey](rtl-order-journey-1440.png), [COD statement](rtl-cod-statement-1440.png), each also at 390.

## What changed since the final signature set

Compare with [final-signature-screenshots](../final-signature-screenshots/README.md) (same file names for the full-page captures):

- **Overview:** the Nile Delta inset carries the governorate ranking, and a chosen governorate's breakdown sits under the national map, so both columns stay level. The lower grid is two balanced columns. Full page at 1440: 3,787 → 3,381 px tall.
- **Map deck header:** the view tabs stay beside the title at 1440 instead of wrapping under it.
- **KPI strip:** figures lead (digits 24 px, units 13 px and muted), so long values such as "23 h 0 min" fit an eighth of the strip.
- **Status flow:** the drawing is only as tall as its content (viewBox 1000×292 with the demo data, was 330), with no empty band under few transitions.
- **Carriers by stage:** narrower minimum width (36 rem), so the heatmap fits at 1440 without a scrollbar, and full carrier names.
- **Order journey:** demo events now read in time order: placed, confirmed and processing before the shipment is created, and every carrier event after it (seed fix, not a UI change).
