# Owner acceptance checklist — hands-on walkthrough

| | |
|---|---|
| Purpose | A person (the owner, or someone the owner chooses) runs the fictional demo on their own machine and checks, by hand, that OrderBridge does what the documents say. This is the human evidence the automated tests cannot give (HB-3) |
| Build under test | Latest: [`v1.0.0-portfolio`](https://github.com/MohamedFawzy2004/orderbridge/releases/tag/v1.0.0-portfolio) on `main` (PR #15 merged as `cd2d45d`); see [FINAL_CLOSURE_REPORT](milestones/FINAL_CLOSURE_REPORT.md). Written for `main` at `975971e` (PR #11 and PR #12 merged; [CI run 45056602967](https://github.com/MohamedFawzy2004/orderbridge/actions/runs/45056602967) green, both jobs) |
| Time needed | About 60 minutes: 10 to set up, 35 for the tasks, 15 for the optional checks |
| Data | Fictional only. Do not type real names, phone numbers, addresses or payment details anywhere |
| Record results | Tick each box, and write anything unexpected in §6. A task that was not done stays unticked: it is NOT RUN, not passed |

## 1. Set up (once)

Needs Windows, macOS or Linux with **Node.js 24** (≥ 24.11, < 25), **npm 11** and **Docker Desktop running**. Run these in the repository folder (`D:\Projects\OrderBridge`), one at a time:

```powershell
git switch main
```

```powershell
git pull --ff-only
```

```powershell
npm ci
```

```powershell
npm run setup:env
```

```powershell
npm run db:up
```

```powershell
npm run build
```

```powershell
npm run demo:reset
```

```powershell
npm run demo:start
```

- [ ] `npm run demo:start` prints `Fictional demo: http://localhost:4173` and keeps running. Leave that window open.
- [ ] Open **http://localhost:4173** in a browser. The sign-in page shows the fictional-demo banner.

**Accounts.** All five share one password. It is the value of `DEMO_USER_PASSWORD` in the file **`.demo/demo.env`** in the repository folder, which `demo:reset` writes. It is never committed or printed; open the file to read it.

| Role | Email |
|---|---|
| Owner | `owner@demo.orderbridge.test` |
| Operations manager | `ops@demo.orderbridge.test` |
| Support agent | `support@demo.orderbridge.test` |
| Finance | `finance@demo.orderbridge.test` |
| Viewer (read-only) | `viewer@demo.orderbridge.test` |

Tip: use a separate private window for each role, so you can switch without signing out.

**Reset at any time:** press Ctrl+C in the `demo:start` window, then run `npm run demo:reset` and `npm run demo:start` again. Everything you changed is replaced by the original fictional data.

## 2. Core tasks (about 35 minutes)

Each row: who to sign in as, what to do, and what you should see. Workspace "Nile Crafts Demo Store (fictional)" unless the row says otherwise.

### Operations manager — the Action Center

- [ ] **A1. Sign in** as `ops@`. You land on the **Action Center** with a loading placeholder, never a blank page, while it loads. The queue lists issues, most urgent first, with S1–S4 badges.
- [ ] **A2. Breached deadlines.** At least two issues are marked **Breached** and sit at the top.
- [ ] **A3. Open an issue** (click its row). A side panel shows the owner, the SLA due time, the linked order and the notes.
- [ ] **A4. Resolve with empty fields.** Choose **Resolve** and save without a resolution or note. You see "Required." and nothing is closed.
- [ ] **A5. Work an issue.** Assign an open issue to yourself, add a note, then resolve it with a resolution and a note. It leaves the open queue, and the order's timeline shows it.
- [ ] **A6. Report a problem** with an order number that does not exist (for example `999999`). It is refused before anything is saved. Then report one for an existing order number: a new issue appears in the queue.
- [ ] **A7. Keyboard.** Press `?` on the Action Center: a list of keyboard shortcuts opens. Close it with Esc.

### Operations manager — orders, shipments and import

- [ ] **B1. Orders list.** Open **Orders**. Filters and search work; the list shows 50 rows at a time.
- [ ] **B2. Storefront conflict.** Open the store order with store number **9102** (Orders › filter Source: WooCommerce; the page shows "Order ID 9102" under the title; it was split into the parcels `NCX60117EG` and `NCX60118EG`). Its OrderBridge number (#1023, #1024…) can differ after each reset, so go by the store number. An orange banner says the store and OrderBridge disagree about the order. Its shipment statuses are not overwritten.
- [ ] **B3. CSV import.** **Orders › Import CSV**. While the saved mappings load, the form below does **not** jump. Upload **`docs/demo/sample-orders.csv`** (9 fictional rows), then **Check rows**. The preview shows **5 valid**, **2 invalid** (USD currency; missing customer name) and the **2 rows sharing `OWN-DUP-1`** as duplicates, before anything is saved. Commit the import: only the 5 valid orders are added.
- [ ] **B4. Shipments.** Open **Shipments**; open one shipment and see its carrier events in time order.

### Viewer — read-only and privacy

- [ ] **C1. Sign in** as `viewer@`. Open any order that is with the courier. The phone number and street are masked (`•••`).
- [ ] **C2. No actions.** There are no buttons to change the order, the issue, a return or a statement.
- [ ] **C3. Server refusal (optional, technical).** In the browser's developer tools, the API answers 403 if a viewer action is forced (for example by replaying a request). Skip if not comfortable.

### Support agent — returns

- [ ] **D1. Sign in** as `support@`. Open **Returns** and the approved return that contains the **Palm-leaf basket** (1 of 2 approved).
- [ ] **D2. Quantity guard.** **Record what arrived…** › enter **2** units received for the basket › Save. It is refused: you cannot receive more than was approved.
- [ ] **D3. Decision is not a payment.** Open a return with a refund decision. The page says the decision is a record and no money has been transferred.

### Finance — COD reconciliation

- [ ] **E1. Sign in** as `finance@`. Open **COD reconciliation** and the statement in **Draft**. The short line (W2-2) shows the carrier reported **EGP 690.00** against **EGP 740.00** expected. It is not matched automatically; it waits for a decision with its reason.
- [ ] **E2. Separation of duties.** Open the statement **In review** that you imported. **Approve** is disabled, with the reason shown: the importer cannot approve their own statement.
- [ ] **E3. Money display.** Amounts show the currency (EGP) and two decimals everywhere you look.

### Owner — volume, KPIs, demo restrictions, audit

- [ ] **F1. Sign in** as `owner@`. Switch workspace to **Sahara Home Goods (fictional)**. **Orders** says "5000 orders match · Showing 50 of 5000"; filtering and paging stay quick. (Sahara's Action Center is empty in the reset demo: it has orders but no open issues. The Action Center at volume was timed separately, A-08.)
- [ ] **F2. Overview.** Back in Nile Crafts, open **Overview**: KPI tiles and charts show values (not zeros), each with its definition.
- [ ] **F3. Demo restriction.** **Team › Invite member**: the invitation is refused with the demo-restriction message, and no member is added. **Integrations**: changing the store connection is refused the same way.
- [ ] **F4. Audit log.** Open **Audit log**: your own actions from this walkthrough (for example the resolved issue in A5, done as `ops@`) are listed with actor and time.
- [ ] **F5. Banner.** Every page you visited showed the fictional-demo banner.

### Reset

- [ ] **G1.** Stop `demo:start` (Ctrl+C), run `npm run demo:reset`, start again. The issue you resolved in A5 is open again, and the queue matches the start.

## 3. Phone and accessibility (optional, about 15 minutes)

- [ ] **H1. Narrow screen.** Make the window about 390 px wide (or use the browser's device toolbar). The navigation becomes a menu; lists become cards; nothing needs sideways scrolling except tables that say so.
- [ ] **H2. Zoom.** Zoom the browser to 200 %. All text stays readable and no content is cut off.
- [ ] **H3. Keyboard only.** Sign in and resolve one issue using only Tab, Shift+Tab, Enter, Space and Esc. The focus outline is always visible.
- [ ] **H4. Screen reader (A-05).** With NVDA (Windows) or VoiceOver (macOS), sign in and open an issue. Headings, buttons and status messages are announced. This is the manual pass the release still lacks; please note the reader and browser used. A step-by-step NVDA script with expected announcements and a report block: [NVDA walkthrough](accessibility/NVDA_WALKTHROUGH.md).

## 4. What the demo cannot show (do not tick, do not claim)

- No real carrier connection: Bosta is an adapter target; the courier in the demo is simulated.
- The store in the demo is simulated. A real local WooCommerce store was tested separately (INT-WOO-V01, [M8 report](milestones/M8_REPORT.md)).
- No payment or refund is ever made. A refund decision is a record.
- No hosted version, HTTPS, monitoring or alerting exists.
- No merchant or operator has used it yet ([usability study](usability/USABILITY_STUDY.md), NOT RUN).

## 5. After the walkthrough

- [ ] Stop the demo (Ctrl+C). Optionally `npm run db:down` to stop PostgreSQL.
- [ ] Give the results to Claude or record them here, with the date, the browser and the operating system. They become the HB-3 evidence in the [release checklist](13_RELEASE_CHECKLIST.md).

## 6. Findings

| Task | What happened | Expected | Severity (your view) |
|---|---|---|---|
| | | | |

| Tester | Date | Browser and OS | Tasks passed / total | Signature |
|---|---|---|---|---|
| | | | | |
