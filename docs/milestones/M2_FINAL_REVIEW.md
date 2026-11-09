# M2 final review

| | |
|---|---|
| Date | 2026-11-09 |
| Scope | Branch `feature/m2-orders-ingestion` (`dafd4fc..HEAD`) against the M2 authorization, CLAUDE.md and [M2_PLAN.md](M2_PLAN.md). §1–§6 are the first pass (2026-11-09, up to `4a67056`); §7 is the final-hardening pass after the owner's decisions |
| Author | Claude Code, the implementer. **Self-review**, not an independent audit. No score or rating is given |
| Companion | [M2_REPORT.md](M2_REPORT.md) (acceptance criteria and evidence) |

## 1. Findings from this review pass and what was done

| ID | Finding | Severity | Action | Status |
|---|---|---|---|---|
| F-1 | The reveal rate limiter existed but no test exercised it, so removing it would not fail any check | Medium (PII harvesting control unverified) | Added `orders.int.test.ts` "rate-limits reveals per user…"; mutation check: removing the limiter fails the test | Fixed (`b62cb4e`) |
| F-2 | NFR-003 (5,000-row preview ≤ 30 s) was never measured | Medium (requirement unverified) | Added a timed 5,000-row preview to `scale.int.test.ts`: 1,826 ms, no orders created | Fixed (`b62cb4e`) |
| F-3 | docs/06 §7 requires each migration to be tested as an upgrade with data; not done for M2 | Medium (process gap) | Upgrade check in a new isolated database; M1 data intact; 577 ms | Done (recorded in docs/06 §4.2.1) |
| F-4 | The migration header does not state an expected duration (docs/06 §7) | Low | Measured value recorded in docs/06. The applied migration file is **not** edited: Prisma checksums it, and changing it would break existing databases | Accepted, documented |
| F-5 | Suspected: the order form does not move focus to errors on a failed save | — | Withdrawn on checking: `ErrorSummary` takes focus and lists client errors, server field errors and server messages; an existing web test proves it | No change needed |
| F-6 | docs/06 and docs/07 did not describe what M2 built | Medium (docs disagree with code) | As-built sections added; every difference raised as a PROPOSED decision (DR-028…035) rather than silently adopted | Done (`990a393`) |
| F-7 | `MaxListenersExceededWarning` printed during integration runs (many supertest servers in one process) | Low (test noise, not product behaviour) | None | Open |

## 2. Code review notes (correctness, security, money)

- **Money:** one exact parser shared by API and web; strings in JSON; `bigint` in the DB; ESLint forbids float helpers in money files; DB checks duplicate the API rules. No path found where an amount passes through a JavaScript number.
- **Concurrency:** creates, notes, transitions, uploads and commits are idempotent; edits, transitions, previews and commits use `expectedVersion`; commit takes a row lock on the batch and re-checks duplicates; the external-identity unique index is the last line of defence. All covered by real-PostgreSQL tests with concurrent requests.
- **Authorization:** membership check before permission on every route; the route inventory test fails on any unlisted route; PII masking is done on the server for every role; reveal is audited and rate limited per user.
- **Import safety:** the file is decoded and split into strings only; caps are enforced while parsing; exports neutralize formula-like cells.
- **Known simplifications:** import files and raw rows have no purge yet (R-026). The unpaginated timeline (R-027) was fixed in the hardening pass (§7).

## 3. UI/UX review

**UI UX Pro Max** (local search, 2.15.0). Queries and verified matches:

| Query | Match used | Applied |
|---|---|---|
| "data table mobile card" (ux) | Table Handling: horizontal scroll or card layout | Orders list: cards on phones; audit log: `DataTable` row list; item table: labelled scroll region |
| "multi step wizard progress" (ux) | Progress Indicators | Import wizard: 5-step `<ol>` with `aria-current="step"`, focus to the step heading |
| "file upload validation error" (ux) | Focusable Error Summary; Error Messages (`role=alert`) | Order form and import steps use `ErrorSummary` with focus |
| "masked sensitive data reveal", retried as "privacy personal data display" (ux) | **No verified match** (both returned unrelated rows) | Masking design follows docs/04 and FR-016, not the tool |

**Impeccable** ran in "launcher unavailable" mode: the launcher was deliberately not run because of the open tooling decision A-1 (unverified binaries), so **its detector did not run**. The review followed `reference/audit.md` by reading the code and the captured screenshots. No 0–20 score is given, because the measured detector part is missing.

| Severity | Observation | Location | Status |
|---|---|---|---|
| P2 | Column visibility and orders error states have no automated test | `OrdersListPage.tsx` | Fixed in §7 (web tests) |
| P2 | No keyboard-only Playwright journey for the M2 screens (M1 has one for sign-in) | `e2e/orders.e2e.ts` | Fixed in §7 (`e2e/keyboard-m2.e2e.ts`) |
| P3 | On phones the Items table scrolls sideways inside a labelled region; `DataTable` could show it as rows | `OrderDetailPage.tsx` ItemsPanel | Open (allowed by CLAUDE.md §9) |
| P3 | Full-page screenshots show the sticky header and bottom bar mid-page | screenshot capture | Playwright artifact, not a layout bug |
| — | No hard-coded colours in M2 screens (scan of `pages/orders/*.tsx` and `DataTable.tsx`) | — | Good |
| — | Mobile filters collapse behind "More filters (n active)"; inclusive end date labelled "Placed on or before" | `OrdersListPage.tsx` | Fixed earlier in M2 |

Not run for M2: screen-reader manual sample, RTL layout check, real browser zoom, slow or offline network in a browser.

## 4. Items carried from M1

| Item | M2 status |
|---|---|
| R-7, R-8, R-9 | Fixed with tests (`15d6c4c`) |
| Stale M1 readiness doc | Corrected (`c23111f`) |
| E-6 P2-2 (audit table on phones), P2-4 (609 kB bundle) | Fixed (`51ce381`, `336ed90`) |
| E-1 DB statement and idle-in-transaction timeouts | **Open**, not touched |
| E-2 in-memory sign-in throttle | **Open**, not touched |
| E-4 email failure after registration | **Open**, not touched |
| E-3 CSP `'unsafe-inline'` styles, E-7 image size, A-1 tooling launcher | Open, not in M2 scope |

## 5. Remaining issues

1. *(Superseded.)* The original PR #2 CI succeeded at `4a67056` (run 42575794206). Any new commit requires a new CI run; see §7.
2. *(Superseded.)* DR-028…DR-035 were decided by the owner on 2026-11-09; see §7.
3. R-026: no retention purge for import files and raw rows. Must exist before any real-data pilot.
4. *(Closed in §7.)* R-027: unpaginated timeline.
5. `npm audit`: 10 moderate advisories in dev-only ESLint dependencies; the fix is a breaking ESLint downgrade.
6. NOT TESTED: column visibility, M2 keyboard-only journey, orders error state, screen reader, RTL, real zoom, offline browser.
7. Scratch database `orderbridge_m2_upgrade_check` is left in the local container (fictional data only) until the owner says to drop it.
8. E-1, E-2, E-4 open (staging blockers since M1).

## 6. Verdict

**M2: DONE locally, PARTIAL overall.** All money, security, isolation, idempotency and import acceptance criteria pass with real-PostgreSQL and browser evidence. The PARTIAL and NOT TESTED rows are UI-verification gaps, not known defects. The verdict becomes final only after GitHub CI passes on a PR and the owner approves DR-028…DR-035.

**M3 readiness: conditional GO.** Nothing found blocks M3 technically. Starting M3 needs owner approval and should first settle DR-035(b) (timeline pagination) and the CI run.

## 7. Final-hardening pass (2026-11-09)

Same author, so still a **self-review**. Test counts and CI status: [M2_RELEASE_READINESS.md](M2_RELEASE_READINESS.md).

### 7.1 Owner decisions applied

| Decision | Owner answer | Result |
|---|---|---|
| DR-028, 029, 030, 032, 033, 035(a) | Approve as built | APPROVED; no code change |
| DR-031 one row = one order | Accept for M2 | APPROVED for M2; grouped rows = V1.1 change request |
| DR-034 mapping profiles | Build now in M2 | Deferral REJECTED; built: `mapping_profiles` table, `GET/POST WS/mapping-profiles`, preview link with exact-match check, wizard "Saved mappings" panel |
| DR-035(b) timeline | Add cursor now | Deferral REJECTED; built: keyset cursor on exact database time, "Show older events" in the order detail |

### 7.2 Findings and fixes

| ID | Finding | Severity | Action | Status |
|---|---|---|---|---|
| H-1 | After in-app navigation, focus stayed on the clicked link, so keyboard and screen-reader users were not moved to the new page | Medium (WCAG 2.4.3) | `AppShell` focuses `#main` on every route change; E2E asserts it after creating an order | Fixed |
| H-2 | Cancelling the "Leave the import?" dialog lost focus (found by the new keyboard E2E) | Medium | `ConfirmDialog` takes `returnFocusTo`; the wizard returns focus to the link the user activated | Fixed |
| H-3 | Leaving the wizard mid-import silently dropped the user's mapping work | Low | `useBlocker` + `beforeunload`; confirmation dialog | Fixed |
| H-4 | Preview and result counts were not announced to screen readers when they changed | Medium | Persistent polite status region in the wizard | Fixed (automated assertion only; no manual screen-reader test) |
| H-5 | Timeline cursor at millisecond precision would skip or repeat entries written in the same millisecond (Postgres stores microseconds) | High for M3 volumes | Cursor carries the exact database time; test writes 120 entries inside 1 ms and pages them in 18 pages. A millisecond cursor fails the test (6 pages) | Fixed |
| H-6 | A committed import batch had no negative test for discard, re-preview or re-commit | Low (test gap) | `imports.int.test.ts` test: 409 `ILLEGAL_TRANSITION`, counts unchanged | Fixed |
| H-7 | The per-IP API rate limit had no test; the full browser suite exceeded it once the timeline journey added 60 notes | Low (test gap) | New `security.int.test.ts` test (fails when the limit is lifted); E2E server raises the limit for its single shared IP, like the auth limit | Fixed |
| SR-1 | Import rows and the error report returned raw phone numbers and addresses to `order.import` roles without the reveal audit or rate limit; downloads were not audited | Medium | Owner chose the recommended option (DR-036, after the push of `55dffcb`): masked, minimized review list; error report needs reveal permission, shares the reveal limit, audited; `no-store` on import responses. `import-pii.int.test.ts` (6 tests), 5 mutation checks | Fixed |
| F-7 | `MaxListenersExceededWarning` in integration runs | Low | None | Open |

Mutation checks (each change made, the named test failed, the file was restored): advisory lock removed → concurrent-save test fails; millisecond cursor → timeline test fails; column toggle made a no-op and Try again removed → 2 web tests fail; leave guard disabled → web test fails; route focus removed → E2E fails; per-IP limit lifted → new security test fails.

### 7.3 UI/UX review

**UI UX Pro Max** (local search, 2.15.0) guided the new UI: focus management after navigation, modal focus return, and live regions for counts. The keyboard journeys follow the M1 pattern.

**Impeccable** was not run through its launcher (tooling decision A-1, unverified binaries). The review was manual, following `reference/audit.md`. The detector did not run, and no score is given.

Automated, **not manual**: `e2e/keyboard-m2.e2e.ts` covers:
- order creation and CSV import with the keyboard only;
- the leave guard;
- timeline paging;
- RTL (`dir="rtl"`) at 390 and 1440 px, with no overflow, the navigation on the right and axe clean;
- 200% root font size at 1280 px.

These are smoke checks. They are not a screen-reader test, a native-Arabic review or real browser zoom, and none of those were done.

### 7.4 Verdict after hardening

The verdict in §6 is replaced by the GO / NO-GO in [M2_RELEASE_READINESS.md](M2_RELEASE_READINESS.md).
