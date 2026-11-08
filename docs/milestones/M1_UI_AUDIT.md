# M1 UI audit (Impeccable `audit`)

| Field | Value |
|---|---|
| Date | 2026-11-08 (Africa/Cairo) |
| Tool | Impeccable skill v4.8.0, `audit` command (technical checks; it does not fix) plus its bundled detector |
| Scope | `apps/web`: sign-in, register, forgot password, onboarding, app shell (header, side nav, mobile bottom nav), Team, Settings, Audit log |
| Build | Built web app served by the API on one origin (`node e2e/support/server.mjs`, port 3100, `orderbridge_test`), working tree on top of `b2617c8` |
| Browser | Microsoft Edge 157 (Chromium) via Playwright `channel: msedge`, and the Claude desktop browser pane |
| Data | Fictional users and workspaces created during the run |
| Context | No `PRODUCT.md` exists; Impeccable used the implemented code and `docs/design/DESIGN_SYSTEM.md` as authority |

The scores below are this audit's own 0–4 rubric (self-review by the implementing agent). They are **not** the project quality scorecard in `docs/19_QUALITY_RUBRIC.md` and are not an independent review.

## Evidence collected

| Check | How | Result |
|---|---|---|
| Detector, source | `impeccable detect --json apps/web/src` | 0 findings |
| Detector, rendered | `impeccable detect --viewport 1280x800` and `360x780` on `/sign-in`, `/register`, `/forgot-password` | 0 findings; 1 advisory (see P3-2) |
| axe-core (WCAG 2.0/2.1/2.2 A+AA tags) | `e2e/a11y.e2e.ts` on sign-in, register, forgot password, onboarding, Team, Settings, Audit log | 0 violations on all 7 screens |
| Keyboard-only sign-in, focus on error | `e2e/auth.e2e.ts` | Pass |
| 360 px: no page overflow, 44 px nav targets, member actions in view, header truncation | `e2e/auth.e2e.ts` (360 px test) | Pass (after fixes below) |
| 320 px reflow (equivalent to 400 % zoom at 1280 px) | Browser pane, Team page | No page-level horizontal overflow |
| Audit log at 360 px | Browser pane | See P2-2 |
| Signed-in screens with the URL detector | Not possible without a session | NOT RUN (covered by axe, code review and screenshots) |
| Screen-reader manual sample, real touch device, RTL rendering, dark mode | — | NOT RUN (dark mode is out of MVP scope by design decision) |

## Fixed during M1 before this audit

Found from the 360 px evidence screenshots and the E2E run; each now has a regression assertion in `e2e/auth.e2e.ts`.

| Defect | Fix |
|---|---|
| Sign-out cleared the query cache while the Team page was still mounted, so it refetched as a signed-out user (three 401s), showed "Something went wrong", and the sign-in page said "session expired" instead of "you signed out" | `useSignOut` ends the session locally first, then drops cached workspace data and the stored return path (`apps/web/src/layout/AppShell.tsx`) |
| Team table at 360 px: Role, Joined and Actions were off-screen, so a phone user could not reach role change or removal | Below `md` the members render as a list with every field and the actions button visible (`apps/web/src/pages/workspace.tsx`) |
| Row-actions button was 36 px | 44 px below `md` |
| Long workspace name ran under the account button | Name truncates (inline `span` made `block`) |

## Audit health score

| # | Dimension | Score | Key finding |
|---|---|---|---|
| 1 | Accessibility | 3 | axe clean on 7 screens; manual screen-reader sample not done |
| 2 | Performance | 3 | One 609 kB JS chunk (187.5 kB gzip), no route splitting |
| 3 | Theming | 3 | Tokens used throughout; two hard-coded values; light mode only by decision |
| 4 | Responsive | 3 | Audit log table pushes key columns off-screen on phones; several 36 px controls on touch layouts |
| 5 | Implementation integrity | 3 | Coherent with DESIGN_SYSTEM; raw event codes shown to users |
| **Total** | | **15/20** | **Good** (address the P2 items) |

### Implementation integrity verdict

**Pass.** The UI follows the documented direction: neutral surfaces, one blue action colour, brand orange only as a non-text mark, status shown with icon plus text, logical CSS properties, copy through `t()` keys. The detector found nothing to flag in source or rendered pages. The one integrity gap is that the Audit log shows machine event codes instead of copy (P2-1).

## Findings

0 P0, 0 P1, 4 P2, 2 P3.

**[P2-1] Audit log shows raw event codes to users**
- Location: `apps/web/src/pages/workspace.tsx` (Audit page: action filter `<option>`s and the Action column)
- Category: Implementation integrity / i18n
- Impact: An owner reads `auth.login_locked` or `workspace.created` instead of "Sign-in locked" or "Workspace created". The codes also bypass the localization keys (ADR-0008), so an Arabic catalogue could not translate them.
- Recommendation: map each action code to an `audit.action.<code>` key; keep the code available as secondary text for support.
- Suggested command: `/impeccable clarify`

**[P2-2] Audit log table on phones**
- Location: Audit page table (`min-w-[48rem]` inside a labelled, focusable scroll region)
- Category: Responsive
- Impact: At 360 px only Time and Actor are visible; Action and Target start off-screen. The region is labelled and keyboard-scrollable (meets the CLAUDE.md §9 minimum), but touch browsers hide overlay scrollbars, so nothing signals the hidden columns.
- Recommendation: use the same row-detail list as Team below `md` (time, actor, action, target per row).
- Suggested command: `/impeccable adapt`

**[P2-3] 36 px controls on touch layouts**
- Location: `Button` default size (`min-h-9`, `components/ui.tsx`), account menu trigger, workspace switcher and dropdown menu items (`layout/AppShell.tsx`, `pages/workspace.tsx`)
- Category: Responsive
- Impact: Passes WCAG 2.2 SC 2.5.8 (24 px minimum) but misses the project's own 44 px target (docs/04 §8, DESIGN_SYSTEM §7). "Invite member" at 360 px is 36 px tall.
- Recommendation: 44 px minimum below `md` for buttons and menu items, keeping 36 px for dense desktop tables.
- Suggested command: `/impeccable adapt`

**[P2-4] Single 609 kB JavaScript chunk**
- Location: `apps/web` Vite build
- Category: Performance
- Impact: Every screen, including sign-in, downloads the whole app (187.5 kB gzip). The likely cause is the shared Zod contract schemas plus Radix and TanStack Query in one bundle. Not measured on a slow network.
- Recommendation: lazy-load workspace routes; check whether the web app needs the Zod schemas at runtime or only their types.
- Suggested command: `/impeccable optimize`

**[P3-1] Two hard-coded values outside the token set**
- `stroke="#fff"` in the brand mark, duplicated in `layout/AppShell.tsx` and `pages/auth.tsx`; `text-[0.8125rem]` in the Audit log mono cells.
- Recommendation: one shared `BrandMark` component using a token; a type token for small mono text.
- Suggested command: `/impeccable polish`

**[P3-2] Single-word last line in the password help text at 360 px**
- Detector advisory on `/register`.
- Recommendation: `text-wrap: pretty` on helper text.
- Suggested command: `/impeccable typeset`

## Patterns

- Phone layouts for tables are not yet a shared pattern: Team now has one, Audit log does not. Later milestones (orders, shipments, COD lines) will repeat this unless a shared "table with phone row list" component exists before M2.
- Touch sizing is decided per component; a single rule for touch layouts would remove P2-3 everywhere.

## Positive findings

- Error summaries take focus and use `role="alert"`; the wrong-password message is neutral and focused (tested).
- Visible focus ring on every focused control (tested); skip link present.
- Status badges use icon plus text, never colour alone.
- Reduced motion: only colour transitions and the skeleton shimmer exist, and both stop under `prefers-reduced-motion`.
- Computed contrast is tested in CI (`apps/web/src/design/contrast.test.ts`): text pairs ≥ 4.5:1, non-text ≥ 3:1.
- 320 px reflow on Team works with no page-level horizontal scroll.

## Recommended actions (not started; for owner prioritization)

1. **[P2] `/impeccable clarify`**: human labels for audit event codes through i18n keys.
2. **[P2] `/impeccable adapt`**: phone row list for the Audit log; 44 px touch minimum for buttons and menu items below `md`.
3. **[P2] `/impeccable optimize`**: route-level code splitting; check runtime use of Zod in the web bundle.
4. **[P3] `/impeccable polish`**: shared brand mark component, small-mono type token, `text-wrap: pretty`.

Re-run `/impeccable audit` after fixes.
