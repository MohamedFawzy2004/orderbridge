# Premium UI — design direction proposal (OrderBridge)

| Field | Value |
|---|---|
| Status | **AWAITING OWNER APPROVAL** — nothing in `apps/web/src` or `app.css` has changed |
| Branch / worktree | `design/premium-ui` from `origin/main` 9db8dac · `D:\Projects\OrderBridge-ui` |
| Preview | `apps/web/design-preview/` + `vite.preview.config.ts` (own Vite root, port 5181; not imported by `src/`, not in the production build) |
| Screenshots | `previews/{a,b}-{home,workbench,order}-{1440,390}.png`, `previews/metadata.json` (browser, commit, overflow check, console errors = 0) |
| Data | Fictional, static. No API, no DB, no COD/M5 data |

## 1. The two directions

| | **A · Refined Light Control Tower** (recommended) | **B · Dark Operations Control Tower** |
|---|---|---|
| Identity | Deep-navy navigation, white/neutral work areas, blue for interaction, teal for operational emphasis (SLA "on track", journey progress, selected-nav line), amber/red/green only for status | Same layout and components on a dark navy canvas; lighter status tints; blue action becomes `#60A5FA` with dark text |
| Queue | One sortable table, SLA meter first | Same table grouped into Breached / Due soon / On track sections |
| Risk | Low: keeps every approved §2.1 status/text value; adds navy + teal tokens | Higher: a second full colour set to maintain and contrast-test; DESIGN_SYSTEM §2.1 says dark mode is not planned for MVP |
| Effort | ~M (tokens, shell, 6 primitives, 3 signature screens, then list/detail polish) | ~M + dark tokens on every existing screen (≈ +30–40 %) |
| Portfolio | Reads as a calm, credible ops product; screenshots stay legible in case studies | Striking in a hero shot; can be offered later as a preview toggle |

**Recommendation: A**, with B kept as a design-preview only (not shipped) unless you approve a dark mode later.

## 2. What is the same in both
- **Shift briefing** on the Action Center: open issues by SLA (stacked count bar, numbers in text), needs-an-owner / assigned-to-you / waiting / S1 counts, "most urgent now" card, links to other queues.
- **Exception Workbench**: queue + selected issue side by side (≥ 1024 px), issue page alone on phones. Header shows severity, status, assignee, SLA meter (business hours, text + bar), and **only the commands `allowedCommands` returns** for the caller. Evidence (from the issue's `evidence` record), compact journey, masked customer with audited Reveal, activity + note composer.
- **Order Journey**: one lane per state machine — Order, Shipment, Exception, Return — each with its own exact state and timestamps. **No merged status. No COD lane** (M5 not built; nav keeps "COD reconciliation · Planned").
- Phone: bottom navigation (existing SCR-22 pattern), queue as cards, journey lanes vertical.

## 3. Token changes (need approval)
Existing approved tokens keep their names and values in A. New tokens: `--color-nav #0B1B33`, `--color-nav-text #B9C6D8`, `--color-nav-active #18345C`, `--color-nav-line #2DD4BF` (non-text), `--color-ops #0F766E`, `--color-ops-bg #E7F6F3`, `--color-on-action #FFFFFF`, `--color-action-bg #EEF4FF`, status `*-bar` fills (`#DC2626/#D97706/#16A34A/#0284C7`, non-text). Canvas `#F8FAFC → #F3F5F9` and muted/subtle text nudged (`#475569 → #44526A`, `#64748B → #5B687C`) for the navy pairing. Measured: **every text pair ≥ 4.5:1 and non-text ≥ 3:1 in both directions** (26 pairs each; e.g. nav text on nav 9.95:1, teal on white 5.47:1). The contrast unit test will be extended to the new tokens.

## 4. Advanced UX — classification (only A and approved B are built)

| Idea | Class | Note |
|---|---|---|
| Exception Workbench split view, legal-actions-only bar, evidence panel, activity | **A** | Existing list/detail endpoints, `allowedCommands`, `evidence` |
| Order Journey lanes (order/shipment/exception/return) | **A** | Order status history, shipment events, exceptions by `orderId`, returns |
| Order ↔ return ↔ issue links | **A** | Existing ids on each record |
| Shift briefing: counts from `ExceptionCounts` | **A** | all / mine / unassigned / breached / snoozed |
| Briefing: due-soon, waiting, S1 counts | **B** | Counted client-side from the first page (≤ 100); shown as "100+" past that, never estimated |
| Briefing "elsewhere": returns needing review | **A/B** | Return tab counts; shipments-failed only if the list filter exists, otherwise omitted |
| SLA meter (share of business-hours budget used) | **B** | From `slaDueAt` + `createdAt` + workspace calendar already used for `dueSoon`; if the calendar isn't exposed to the web app, the meter shows text only |
| Cross-module journey navigation (breadcrumbs, back to queue) | **B** | Frontend only |
| CSV import preview/validation polish | **A** | Existing preview + row outcomes |
| Saved filters | **D** | Needs persistence; URL-encoded filters only if already supported |
| Dark mode toggle | **D** | Not in MVP (§2.1) |
| COD lane / reconciliation anything | **D** | M5 — not authorized |

## 5. Implementation plan after approval (same task)
1. Tokens in `app.css` + contrast test; 2. shell/nav; 3. primitives (`StatusPill`, `SeverityTag`, `SlaMeter`, `SlaDistribution`, `JourneyLanes`/`JourneySummary`, `Panel`) in `src/components`; 4. Action Center + Workbench; 5. Order detail journey; 6. shipments, carrier import, returns list/detail polish; 7. states (loading/empty/error), RTL logical props, 360–1920 checks; 8. full test suite, E2E, axe, bundle (≤ 560 KiB, no new JS deps), before/after screenshots, case study; 9. one PR, **no push without your approval**.
