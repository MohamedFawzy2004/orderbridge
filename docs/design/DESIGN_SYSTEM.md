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
| Primary `#2563EB` (blue action) | Yes | 5.17:1 with white (computed) |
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
| `--color-action` | `#2563EB` | Primary buttons (white text), links | white on it 5.17; on canvas 4.94 |
| `--color-action-strong` | `#1D4ED8` | Hover/pressed | white on it 6.70 |
| `--color-focus` | `#2563EB` | 2 px focus ring + 2 px offset | 5.17 vs white |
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
| Computed contrast (T-060) | `apps/web/src/design/contrast.test.ts` reads the shipped CSS and checks 18 text pairs (≥ 4.5:1) and 7 non-text pairs (≥ 3:1); spot-checks the recorded 17.85, 5.17, 4.76 and 6.47 | Passing in `npm run test:unit` |
| Fonts | Self-hosted via `@fontsource` (no CDN) | CSP `font-src 'self'` |
| Focus, reduced motion | 2 px focus-visible ring + offset; `prefers-reduced-motion` stops transitions and the skeleton shimmer | E2E keyboard test checks a visible focus indicator |
| Components | `apps/web/src/components/ui.tsx` (Button, TextField, SelectField, ErrorSummary, StatusBadge, Notice, PageHeader, Panel, EmptyState, SkeletonRows), `states.tsx`, `ConfirmDialog.tsx` (Radix) | Web unit tests (`shell.test.tsx`) |
| Shell (SCR-22) | `apps/web/src/layout/AppShell.tsx`: skip link, demo banner, offline banner, rail at `md`, 240 px nav at `lg`, bottom nav with "More" sheet below `md` | E2E 360 px test; axe on 7 screens |
| Phone pattern for tables | Team renders a row list below `md`; the Audit log does not yet ([M1_UI_AUDIT](../milestones/M1_UI_AUDIT.md) P2-2) | — |
| Dark mode | Not implemented (out of MVP scope, §2.1) | — |
| Arabic / RTL | Logical properties throughout and `dir` on `<html>`; no Arabic catalogue in M1, so RTL rendering is **NOT TESTED** | — |

Known gaps from the M1 Impeccable audit, as of the M1 hardening pass ([M1_RELEASE_READINESS](../milestones/M1_RELEASE_READINESS.md)): **fixed**: controls are 44 px on a coarse pointer (`pointer-coarse:min-h-11`, 36 px kept for mouse), the brand-mark stroke uses `--color-surface`, and audit actions show plain-language labels. **Open**: Audit log has no phone row list (P2-2), one 609 kB bundle (P2-4), `text-[0.8125rem]` on the request-ID cell (P3-1), one single-word last line in password help text (P3-2).
