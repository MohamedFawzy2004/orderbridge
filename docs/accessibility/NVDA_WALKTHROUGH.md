# NVDA walkthrough for the owner (A-05)

**Status: NOT RUN.** No person has done this walkthrough yet. Automated checks (axe, keyboard
order, zoom reflow, reduced motion, contrast) run in the demo suites and are reported in
[FINAL_CLOSURE_REPORT.md](../milestones/FINAL_CLOSURE_REPORT.md). They do not replace a
screen-reader pass, and nothing in this repository claims one has passed.

About 20 minutes. Record what you hear, not what you expect to hear.

## Before you start

1. Start the demo: `npm run demo:start`, then open <http://localhost:4173> in **Firefox** (NVDA's
   best-supported browser). Chrome is a useful second run.
2. Start NVDA. Write down the NVDA version, the browser and its version.
3. Useful keys: **H** next heading, **D** next landmark, **B** next button, **F** next form field,
   **T** next table, **Ctrl+Alt+arrows** move in a table, **Insert+F7** elements list, **Insert+Space**
   switch browse/focus mode, **Ctrl** stop speech.
4. The demo accounts are `owner@demo.orderbridge.test` and the others listed in
   [DEMO_GUIDE.md](../demo/DEMO_GUIDE.md). The shared password is in the git-ignored
   `.demo/demo.env`.

## Steps

Mark each step **Pass**, **Fail** (with what you heard) or **Not done**.

| #   | Screen                      | Do                                                                                                       | Expect to hear                                                                                                                          |
| --- | --------------------------- | -------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Sign in (SCR-01)            | Tab through the form. Submit once with an empty password.                                                | Each field's label; the error is announced and linked to its field; focus moves to the error or field.                                  |
| 2   | Sign in                     | Sign in as the owner.                                                                                    | The page title or main heading of the Control Tower after sign-in.                                                                      |
| 3   | Control Tower               | Press **D** through the landmarks, then **H** through the headings.                                      | Banner, navigation, main; one level-1 heading, then section headings in reading order (KPIs, map deck, queue, charts).                  |
| 4   | Control Tower KPIs          | Move through the KPI strip. Open one "what it counts" button, then press **Esc**.                        | Each KPI name, value with its unit, and window; the button announces expanded/collapsed; Esc returns focus to the button.               |
| 5   | Map deck                    | Use **B** to the "Colour the map by" buttons and switch to "Delivery performance".                       | Each mode button announces pressed/not pressed; the change does not move focus unexpectedly.                                            |
| 6   | Map deck                    | Choose a governorate from the ranking (for example Cairo), then follow "Open these shipments".           | The selected governorate and its counts; the link name; the Shipments page heading after the link.                                     |
| 7   | Status flow / heatmap       | Find the status-flow table alternative and the "Carriers by stage" table with **T**.                     | Table caption, column and row headers announced while moving with Ctrl+Alt+arrows.                                                      |
| 8   | Action Center (SCR-05)      | Open the Action Center; move through the queue table; open one issue.                                    | Row count or caption, column headers; opening an issue announces the drawer or page heading and focus lands inside it.                  |
| 9   | Exception detail (SCR-06)   | Change the status or add a note; submit.                                                                 | A pending state, then the server's result as a status message; on refusal, the reason. Close the drawer: focus returns to the row.      |
| 10  | Returns (SCR-11/12)         | Open a return and move through its timeline.                                                             | The return's state and each timeline entry in order, with dates read in full.                                                           |
| 11  | COD reconciliation (SCR-15) | Open a statement; move through the line-matching table.                                                  | Amounts read with currency ("EGP"), match status per line, reasons for "Needs review".                                                  |
| 12  | Team / Settings             | As the owner, open Team and try to send an invite.                                                       | The demo refusal message is announced (the demo blocks invitations); no silent failure.                                                 |
| 13  | Viewer role                 | Sign out, sign in as `viewer@…`, open an issue.                                                          | Action buttons are absent or announced as unavailable; nothing implies a change was saved.                                              |

## Report

Copy this block into [OWNER_ACCEPTANCE_CHECKLIST.md](../OWNER_ACCEPTANCE_CHECKLIST.md) item H4, or
send it with your approval.

```
Tester:            (name)
Date:
NVDA version:
Browser + version:
Steps passed:      (e.g. 1-8, 10-13)
Steps failed:      (number + what was heard)
Steps not done:
Overall:           PASS / FAIL / PARTIAL
```

A failed step is a release finding for the accessibility gate; it is fixed and re-checked, not
waived.
