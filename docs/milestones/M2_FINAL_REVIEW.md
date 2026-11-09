# M2 final review

| | |
|---|---|
| Date | 2026-11-09 |
| Scope | Branch `feature/m2-orders-ingestion` (`dafd4fc..HEAD`) against the M2 authorization, CLAUDE.md and [M2_PLAN.md](M2_PLAN.md) |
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
- **Known simplifications:** the timeline is unpaginated (DR-035, R-027); import files and raw rows have no purge yet (R-026).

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
| P2 | Column visibility and orders error states have no automated test | `OrdersListPage.tsx` | Open |
| P2 | No keyboard-only Playwright journey for the M2 screens (M1 has one for sign-in) | `e2e/orders.e2e.ts` | Open |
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

1. **GitHub CI has not run** on this branch. Local results are not CI results.
2. DR-028…DR-035 are built but **not approved**.
3. R-026: no retention purge for import files and raw rows. Must exist before any real-data pilot.
4. R-027: unpaginated timeline. Needs a cursor before M3 shipment events.
5. `npm audit`: 10 moderate advisories in dev-only ESLint dependencies; the fix is a breaking ESLint downgrade.
6. NOT TESTED: column visibility, M2 keyboard-only journey, orders error state, screen reader, RTL, real zoom, offline browser.
7. Scratch database `orderbridge_m2_upgrade_check` is left in the local container (fictional data only) until the owner says to drop it.
8. E-1, E-2, E-4 open (staging blockers since M1).

## 6. Verdict

**M2: DONE locally, PARTIAL overall.** All money, security, isolation, idempotency and import acceptance criteria pass with real-PostgreSQL and browser evidence. The PARTIAL and NOT TESTED rows are UI-verification gaps, not known defects. The verdict becomes final only after GitHub CI passes on a PR and the owner approves DR-028…DR-035.

**M3 readiness: conditional GO.** Nothing found blocks M3 technically. Starting M3 needs owner approval and should first settle DR-035(b) (timeline pagination) and the CI run.
