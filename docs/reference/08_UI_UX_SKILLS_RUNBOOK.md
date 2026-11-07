# OrderBridge — UI/UX Skill Orchestration and Design/Review Runbook

**Goal:** distinctive, credible, accessible **operations software**—not random decorative SaaS cards. Do not let global tools override the project's approved design system. Design evaluation uses actual UI screenshots and workflows, not only code style.

## 1. One lead, several specialists

| Stage | Primary tool | Optional secondary | Must not happen |
|---|---|---|---|
| Discovery / IA / visual research | **UI UX Pro Max** | competitor research, real user notes | Copying competitor interface or claiming screenshots are proprietary work |
| Design tokens / shared component specification | Approved `DESIGN_SYSTEM.md` in `/docs/design/` | UI UX Pro Max consult | Multiple tools independently rewriting tokens |
| React component implementation | Native engineering + Addy agent skills | 21st MCP candidates only after reviewing auth/cost/licensing | Blindly pasting generated components with dependencies/security problems |
| Review after feature works | **Impeccable** critique, audit, harden | human UX reviewer | Calling a static lint scan a full usability audit |
| Motion and micro-interactions | Emil `review-animations`, `animation-performance` | Taste only for marketing page | Enter animations on every row or hiding state changes behind motion |
| Landing/portfolio microsite | Taste Skill **or** UI UX Pro Max as one lead | Impeccable audit | Mixing unrelated landing page palette into app |
| Browser QA | Playwright + axe + manual keyboard/zoom/screen reader | Impeccable detector | Claiming WCAG conformance based only on tool output |

## 2. Recommended creative direction (proposal, subject to M0 approval)

OrderBridge should feel like an **operations cockpit**: calm surfaces, high information density, legible statuses, clear hierarchy and informative timelines. Accent colors reserved for business meaning (danger, warning, success, active) rather than decorations. Use a small distinctive brand accent, separate from error red. Avoid generic purple gradient hero, arbitrary icon tiles, nested cards within cards and fake AI insights. Avoid color-only status. Use restrained motion and visible focus states. Support dark mode only if documented value and tests justify its cost; light mode first.

Document in `docs/design/DESIGN_SYSTEM.md`:
- 8-point spacing scale, responsive max widths, side-nav and workspace header behavior, density presets.
- Typography roles (page, table, metric, label, helper), font licensing and Arabic readability.
- Semantic colors/tokens for neutral/action/warning/danger/success/info/focus and accessible contrast.
- Table anatomy: header, column selection, sorting, filtering, selection, pagination, bulk actions, row overflow menu, row details.
- Date/time and currency presentation (EGP, locale), number formatting, negative values, redacted PII display.
- Dialog/drawer, toast and inline validation usage, unsaved-changes confirmation and undo behavior.
- Loading skeletons that avoid CLS, empty states with meaningful next action, stale-data labels.
- Mobile adaptation and RTL mirroring rules (avoid mirroring logos, numbers or data sequences incorrectly).
- Keyboard shortcut map, reduced-motion defaults, focus trapping/return, live-region policy.

## 3. Page-by-page design requirements

| Page | User question | Primary UX | Failure/edge state | Permission focus |
|---|---|---|---|---|
| Login | Can I enter safely? | 1-step credentials/session and recovery flow if approved | expired, locked, invalid, CSRF/network | public/guest only |
| Overview | What needs my attention today? | KPIs with explicit calculations and Action Center preview | no data, partial sync, stale metrics | role-specific totals |
| Action Center | Which issue should I fix first? | priority queue, SLA, assignee, action menu, bulk-safe controls | conflicting edit, no assignee, overdue, filter empty | assigned/manager action scope |
| Orders list | Find an order fast | search, stable filters, server pagination, data density | 5k rows, long names, missing phone, PII mask | cross-workspace isolation |
| Order detail | What happened and what's next? | commercial status, shipment timeline, separate support actions, evidence | multiple packages, cancellation, conflicting events | record-level scope |
| Shipments | Did delivery actually happen? | carrier status, last event, attempts, last sync time | unavailable provider, contradictory statuses | operational only |
| Exception detail | Can I safely resolve it? | assignment, root cause, resolution requirements, audit | double resolve, stale version, escalation | support vs manager |
| Returns | Which returns are pending? | reason, item qty, SLA and decision queue | partial items, no eligible quantity | role separation |
| COD reconciliation | Where did the money mismatch? | side-by-side expected/actual, exact amount explanation, review and approval | unknown fee, currency mismatch, duplicate, partial payment | finance only |
| Analytics | Are operations improving? | defined KPIs, drill-down and date scope | no denominator, missing events, timezone issues | aggregated tenant data only |
| Integrations | Are my data feeds healthy? | connection, last sync, error/retry status; credential masked | expired token, rate-limited, unavailable | owner only |
| Team/settings | Who can change what? | invitations, roles and business policy controls | last owner, revoked member, stale session | owner |
| System/audit | What changed and why? | searchable immutable events, request IDs | unrecognized source, denied action | least privilege |

## 4. Safe UI workflow / prompts

### UI-A: plan one screen before coding

```text
Use the approved project DESIGN_SYSTEM.md as the sole source of visual tokens. If UI UX Pro Max is installed, consult it for the user problem and appropriate design patterns—not for arbitrary theme replacement. Target screen: [SCREEN]. Provide user intent, information hierarchy, desktop/tablet/mobile wireframe, permission matrix, empty/loading/error/stale/offline states, keyboard flow, screen reader labels, locale/RTL considerations and 6 realistic edge-case inputs. Do not code yet. Identify any proposed changes to shared tokens and request approval before adopting them.
```

### UI-B: implement one screen vertical slice

```text
Implement [SCREEN] only in the approved milestone using existing design system/components and actual typed APIs. Make optimistic updates only when server conflict/recovery semantics are defined. Provide real loading, error, empty, success, unauthorized and stale-data UX. Implement responsive 360px to 1920px, logical CSS properties for RTL, keyboard focus and reduced motion. Add unit/component and Playwright tests. Capture screenshots of a running app with fictional data. No mock data presented as live; don't modify financial/business invariants for visual convenience. Report touched paths and executed tests.
```

### UI-C: Impeccable audit, then fix

```text
Review [SCREEN] as an existing functional UI. Run installed Impeccable critique/audit or document NOT AVAILABLE. Focus on usability, data density, contrast, hierarchy, low-quality generated patterns, overflow, focus management, PII visibility and responsive behavior. Make a P0–P3 issue table with reproduction steps and screenshots. Propose the smallest changes, then implement fixes only after checking existing tokens and tests. Do NOT use Impeccable live-mode Apply fallback that bypasses sandbox or approvals. Re-run browser tests and actual screenshot comparison.
```

### UI-D: Emil animation check

```text
Review motion in [SCREEN] using emilkowalski review-animations / animation-performance if available. Remove unnecessary motion; audit reduced-motion, keyboard/click response time, FPS/CLS, user comprehension, empty-state entry and notification timing. Never make an operation feel complete before API confirmation. Report actual measurements and screenshots; no imaginary frames-per-second claims.
```

### UI-E: RTL and localization

```text
Audit [SCREEN] for Arabic RTL and English LTR without using a quick dir=rtl toggle as the entire solution. Check navigation direction, logical spacing/borders, mixed Arabic/English text, tracking numbers, phone fields, currency/amount alignment, date/time/timezone formatting, icon directionality, screen reader names, tables and truncation. Use localization keys and tests, not hardcoded duplicate strings. Report tests on 360px and desktop and any deferred translation work.
```

### UI-F: full journey test with participant

```text
Prepare a neutral 20–40 minute usability test for [ROLE] completing [JOURNEY] on a fictional dataset. Do not teach participants the clicks first. Record task success, time, errors, wrong assumptions, qualitative quotes, observed severity, and consent status. Never fabricate participant data. Summarize findings and create prioritized issue tickets. Separate real observations from AI-generated hypotheses.
```

## 5. UI verification matrix

For each core page verify at minimum:

- [ ] desktop 1440px and 1920px; tablet 768/1024px; small phone 360/390px
- [ ] 200% and 400% browser zoom without loss of essential actions
- [ ] keyboard-only path, visible focus, dialog open/close and focus return
- [ ] screen-reader semantics or clearly marked NOT RUN with plan
- [ ] contrast and status non-color cues, reduced motion, chart/table alternatives
- [ ] long Arabic/English names, long external IDs, unusual punctuation, null/missing values
- [ ] loading/empty/search-no-results/error/retry/timeout/offline/stale-data
- [ ] partial operations, server validation error, concurrency conflict and permission denial
- [ ] no leaking customer phone/address to unauthorized roles
- [ ] captured screenshot saved with viewport, SHA, browser, sanitized demo data

## 6. Comparison with the requested repositories

UI UX Pro Max = planning patterns and design references. Impeccable = design critique, detector and finishing. Emil = animation precision and UI edge cases. Taste = optional landing page taste; not default internal app. 21st MCP = optional remote component assistance; its code still requires provenance, license, security and performance review. Addy agent skills = development process, not competing art direction. Teardown is irrelevant to B2B app.

## 7. Avoid unreviewed auto-hooks and live mode

Installing Impeccable/Graphify can register hooks. Inspect hook execution, possible network paths and emergency disable first. The Impeccable README documents a *live Apply fallback* that may launch CLIs without approvals/sandbox; this conflicts with this project's safety requirements. Set `IMPECCABLE_LIVE_COPY_AGENT=off` where applicable, or do not use live Apply at all. Its deterministic detector and manual critique remain useful without it.

## 8. UI release metrics

- Main task completion and time-to-resolution from real pilot users, no fabricated satisfaction scores.
- Real browser a11y tests and screen reader sample, with limitations.
- Lighthouse multiple-run baseline at exact SHA; mobile target >=90 when feasible; CLS <=0.1; do not optimize to metric at the expense of correctness.
- No P0 usability blockers; document P1 changes and all known lower severity issues.
