# Final signature screenshots

Captured from the running fictional demo by `e2e/demo/screenshots.demo.ts`:

```
DEMO_SCREENSHOTS=1 SCREENSHOT_SET=final-signature-screenshots npx playwright test -c playwright.demo.config.ts screenshots
```

Clean checkout of commit `3bc543d`, Chromium 156.0.8078.4, locale en-GB, time zone Africa/Cairo, built app served by `npm run demo:start` (`DEMO_MODE=true`). Every name, store, order, phone number and amount is fictional. Full capture record, including the 54 checks (axe on every surface at 1440 and 390, reflow at 200 % and 400 %, keyboard, reduced motion): [metadata.json](metadata.json). Result: 82 captures, 0 axe violations, 0 overflow findings.

**Before** is the light premium redesign merged to `main` as `ecfd425` ([redesign-screenshots](../redesign-screenshots/)); the file names match, so any capture can be compared one to one.

| Screen | Before (`ecfd425`) | After (final signature) |
|---|---|---|
| Overview, 1440 | [before](../redesign-screenshots/overview-1440.png) | [after](overview-1440.png) |
| Overview, 1920 | [before](../redesign-screenshots/overview-1920.png) | [after](overview-1920.png) |
| Overview, 390 | [before](../redesign-screenshots/overview-390.png) | [after](overview-390.png) |
| Overview, 400 % zoom (320 CSS px) | [before](../redesign-screenshots/zoom400-overview-320.png) | [after](zoom400-overview-320.png) |
| Overview, RTL layout | [before](../redesign-screenshots/rtl-overview-1440.png) | [after](rtl-overview-1440.png) |
| Order command center, 1440 | [before](../redesign-screenshots/order-journey-1440.png) | [after](order-journey-1440.png) |
| Order command center, 390 | [before](../redesign-screenshots/order-journey-390.png) | [after](order-journey-390.png) |
| Action Center, 1440 | [before](../redesign-screenshots/action-center-1440.png) | [after](action-center-1440.png) |
| Action Center issue drawer | [before](../redesign-screenshots/action-center-detail-1440.png) | [after](action-center-detail-1440.png) |
| Orders, 1920 | [before](../redesign-screenshots/orders-1920.png) | [after](orders-1920.png) |
| Shipments, 1440 | [before](../redesign-screenshots/shipments-1440.png) | [after](shipments-1440.png) |
| Returns, 1024 | [before](../redesign-screenshots/returns-1024.png) | [after](returns-1024.png) |
| COD statement, 1440 | [before](../redesign-screenshots/cod-statement-1440.png) | [after](cod-statement-1440.png) |
| Integrations, 768 | [before](../redesign-screenshots/integrations-768.png) | [after](integrations-768.png) |
| Team, Settings, Audit | [team](../redesign-screenshots/team-1440.png) · [settings](../redesign-screenshots/settings-1440.png) · [audit](../redesign-screenshots/audit-1440.png) | [team](team-1440.png) · [settings](settings-1440.png) · [audit](audit-1440.png) |
| Sign in | [before](../redesign-screenshots/sign-in-1440.png) | [after](sign-in-1440.png) |
| Sidebar collapsed; phone "More" sheet | [collapsed](../redesign-screenshots/sidebar-collapsed-1440.png) · [sheet](../redesign-screenshots/phone-more-sheet-390.png) | [collapsed](sidebar-collapsed-1440.png) · [sheet](phone-more-sheet-390.png) |
| Demo refusal (invite) | [before](../redesign-screenshots/demo-refused-invite-1440.png) | [after](demo-refused-invite-1440.png) |

Widths (`<screen>-<width>.png`): overview, action-center, orders, order-journey, shipments, returns, cod-statements, cod-statement and integrations at 360, 390, 768, 1024, 1440 and 1920 px; action-center-detail, return-detail, integration-detail, team, settings, audit and sign-in at 1440 and 390; the `rtl-` set (overview, action-center, orders, order-journey, cod-statement) at 1440 and 390.

**Not in this set:** the map's other modes (Delivery performance, Open issues), a selected governorate and the Table view are not captured as files. They were checked with axe at 1440 and 390 (41 scans, 0 violations; FINAL_SIGNATURE_REPORT §2) and are exercised by the unit tests.
