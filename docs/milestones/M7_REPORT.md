# M7 report — hardening, QA, performance, accessibility and recovery

| | |
|---|---|
| Date | 2026-11-18, Africa/Cairo |
| Branch | `feature/m7-hardening` from `main` `4a7c7ba`; 17 commits; push approved 2026-11-18 (DR-056) |
| Candidate SHA | the DR-056 commit on top of `5cfe7b1` (the pushed head; CI result recorded in the PR) |
| Merged | PR #9, head `f4d4681` (CI run 44352785832 green), merged as `8b3984d` on 2026-11-20 ("Yes, merge"). Main CI on `8b3984d` (run 44708251860) **failed** on a new advisory; fixed by PR #10 (§10). Main CI on `4fe134a` (run 44914755258) **green**, both jobs |
| Plan | [M7_PLAN](M7_PLAN.md) (13 slices; decisions D-1…D-6 approved 2026-11-16, DR-055; addendum §6 of 2026-11-18) |
| Data | Fictional only. No real store, customer, payment or refund. No hosting, no paid service |
| Verdict | **GO for M8 as a local fictional demo, once the owner approves the push and CI is green on the pushed SHA (HB-4). NO-GO for real data or production** (§7) |

## 1. Acceptance criteria and status

| Slice | Scope | Status | Evidence |
|---|---|---|---|
| 1 | `ob_worker` DB role; traceability fixes | DONE | `m7-worker-role` (ACL drift test); SEC-014, SEC-036 TESTED |
| 2 | KPI-01…08 endpoint (FR-051) | DONE | 13 unit + 12 integration tests; 6 of 7 exclusion mutations caught (§4) |
| 3 | Overview KPI tiles; "Analytics — Planned" removed | DONE | 13 web tests; screenshots `overview-*.png` |
| 4 | TOTP MFA, step-up, policy (FR-010, DR-009) | DONE; SEC-032 PARTIAL (no in-app reset, E-2) | 17 integration + 8 unit + 14 web tests, 1 E2E; 10/10 API and 4/4 web mutations caught |
| 5 | Retention sweep and anonymization (NFR-011, FR-054) | DONE | 10 integration + 2 web tests; 12/14 mutations caught (2 survivors blocked by a second layer) |
| 6 | R-040 keyset backfill, R-042 403 classification, D-5 address snapshot, R-033 replay | DONE | 17/18 mutations caught; INT-WOO-V01 re-run |
| 7 | CSV exports (FR-052, D-6) | DONE | 15/18 mutations caught; R-056 found and fixed |
| 8 | Performance at volume (T-073), bundle (R-031) | DONE; browser time at volume NOT RUN | [M7_PERFORMANCE](M7_PERFORMANCE.md); eager JS 556.9 → 527.1 KiB |
| 9 | BOLA sweep, shared throttle (R-023), production config, log redaction (R-058) | DONE; container run and Trivy NOT RUN (D-4) | `m7-bola`, `m7-throttle`, `m7-production-start` |
| 10 | Encrypted backup, isolated restore drill, upgrade rehearsal, runbooks | DONE; schedule not built (NFR-009 PARTIAL) | [11 §4, §5, §6.2, §9](../11_DEPLOYMENT.md) |
| 11 | Cross-module journey; Woo connect → webhook → missed order recovered | DONE on Chromium; Firefox/WebKit NOT RUN (D-4) | `journey-m7.e2e.ts`; INT-WOO-V01 on the local store |
| 12 | Premium UI acceptance and accessibility pass | DONE (automated); manual screen reader NOT RUN | `m7-screenshots/` (68 PNGs, `metadata.json`); §5 |
| 13 | Docs, gates, report | DONE | this file |

Addendum §6.1 items: R-023 DONE; R-026 and R-037 MITIGATED; R-032 DEFERRED to V1.1 (evaluated, no change); R-033 MITIGATED with a replay command; clean install and reproducible build DONE (§3.3); migration rehearsal and rollback policy DONE (§3.2); production start behind a local **TLS-terminating proxy** NOT RUN (production-mode headers and cookie flags were read from a production configuration over HTTP in slice 9).

## 2. What changed (by area)

- **Schema (5 additive migrations):** `m7_worker_role`, `m7_mfa`, `m7_retention`, `m7_order_address`, `m7_shared_throttle`. No column is dropped or rewritten, so the M6 image runs against the M7 schema (11 §5).
- **API:** KPI overview; MFA enrol/verify/disable/recovery and step-up; customer anonymization; three CSV exports; throttle and rate limits in PostgreSQL; refund-cap messages in money ("at most EGP 855.00").
- **Worker:** separate `ob_worker` login without identity-table rights; daily `retention` sweep; `worker:replay` for missed consumers.
- **Web:** KPI tiles; MFA screens; export menus; anonymization dialog; readable issue evidence (F-20); timeline links to returns (F-10); returns filters aligned (F-12); uninspected items and pending limits explained (F-14); order items as cards on phones; non-modal shell menus; view-aware empty returns tab.
- **Ops scripts:** `db:backup`, `db:restore-drill`, `migrate.mjs drill`, break-glass MFA reset SQL.

## 3. Test and gate results

### 3.1 Full gates, once, on `31c5767` (clean tree), 2026-11-18

Environment: Windows 11 Home, i7-13650HX, Node v24.19.0, Docker 29.9.2, PostgreSQL 18.6 (`orderbridge-db-1`), Playwright 1.64.1 with bundled Chromium 156.0.8078.4.

| Gate | Command | Result |
|---|---|---|
| Format | `npm run format:check` | PASS |
| Lint | `npm run lint` | PASS (0 warnings) |
| Types | `npm run typecheck` | PASS |
| Unit | `npm run test:unit` | PASS: scripts 13, contracts 25, API 288, web 213 (539 tests) |
| Integration (real PostgreSQL) | `npm run test:integration` | PASS: 307 passed, 1 skipped (M3 scale fixture, opt-in; run separately, §3.2) |
| OpenAPI drift | `npm run openapi:check` | PASS: 113 paths / 125 operations |
| Secrets | `npm run security:secrets` | PASS: 463 files, no findings |
| Dependencies pinned and reviewed | `npm run security:deps-reviewed` | PASS: 51 direct dependencies |
| Audit | `npm run security:audit` | **FAIL**: 16 advisories (8 high, 8 moderate), all in build/test tooling, no upstream fix (R-057, owner decision) |
| Build | `npm run build` | PASS |
| Bundle | `npm run check:bundle` | PASS: 527.1 KiB raw / 164.7 KiB gzip of 560 KiB (budget unchanged) |
| E2E (Chromium) | `npx playwright test` | PASS: 37 passed, 8 skipped (all opt-in: 7 screenshot captures, INT-WOO-V01; the M7 capture and INT-WOO-V01 were run separately, §3.2) |

Not run: Firefox and WebKit E2E (D-4 download, §8), container image run and Trivy scan (D-4), CI on the candidate SHA (needs the push).

### 3.1a Re-run after the COD review fixes (same day)

The fixes in §7.1 changed API code after §3.1, so the affected gates ran again on the fix tree, sequentially: format, lint, types PASS; API unit 288 passed; **integration 309 passed, 1 skipped** (307 + the 2 new regression tests; the skip is the opt-in scale fixture), 359 s. Not re-run: web unit, build, bundle and E2E. The fix touches no web code or API route shape; CI on the pushed SHA runs all of them.

### 3.1b Final run after the owner's answers (DR-056), same day

Code changed again: K-1, the R-057 gate, the security fixes S-1…S-3 (§7.2) and the WebKit focus fix (R-066). Gates run once, sequentially, on the final tree (Chromium 156, Firefox 157.0, WebKit 27.2 from Playwright 1.64.1):

| Gate | Result |
|---|---|
| Format, lint, types | PASS |
| Unit | scripts 20 (7 new for the audit gate), contracts 25, API 290, web 216 |
| Integration (real PostgreSQL) | **312 passed, 1 skipped** (opt-in scale fixture) |
| OpenAPI, secrets, dependencies | PASS: 113 paths / 125 operations; 468 files clean; 51 pinned and reviewed |
| Audit (`security:audit`, R-057 gate) | **PASS**: picomatch GHSA-fc5q-39xc-vjpf allow-listed until 2026-12-18; production install clean |
| Build, bundle | PASS: 527.3 KiB raw / 164.7 KiB gzip of 560 |
| E2E Chromium | **37 passed**, 8 skipped (opt-in captures and INT-WOO-V01) |
| E2E Firefox | **37 passed**, 8 skipped (same opt-in set) |
| E2E WebKit | **31 passed**, 14 skipped: the 8 opt-in plus the 6 keyboard-only journeys of `keyboard-m2.e2e.ts`. WebKit follows Safari's default keyboard model (Tab reaches form fields only), and Playwright's Windows WebKit has no Option+Tab, so these are **skipped, not passed**; they pass on Chromium and Firefox |

The first WebKit run had 4 failures. One was an app defect (R-066: the shell took focus from the page heading after navigation; fixed with a unit test that fails without the fix). One was a test race (the touch-target measurement was taken before the shell replaced the onboarding form; the test now waits for the Team heading). Two were the Safari Tab model above. Order of the final runs: the full two-engine run on the fix tree, then `keyboard-m2.e2e.ts` alone after its WebKit skip was added (Firefox 6 passed, WebKit 6 skipped).

### 3.2 Separate runs (same day)

| Check | Result |
|---|---|
| Scale fixture `M3_SCALE=1` (5,000 orders, 3,000 shipments, 12,000 events, 300 returns, 2,000-line statement) | PASS, 744 s on the slice 10 tree; slice 8 targets in [M7_PERFORMANCE](M7_PERFORMANCE.md) |
| Restore drill, dev DB (`0ed73eb`) | PASS, 0 differences; tamper refused before restore; upgrade rehearsal: additions only |
| Restore drill at volume, test DB (369,491 rows) | PASS, 0 differences; authenticate + restore 3,254 ms |
| `journey-m7.e2e.ts` | PASS (22.5 s alone; 28.5 s in the full run) |
| INT-WOO-V01 on local WooCommerce 11.3.0 (`WOO_LOCAL=1`) | PASS (2.1 min), incl. a missed order recovered through backfill (§6, D-2) |
| M7 acceptance capture `E2E_SCREENSHOTS=1` on `cc759a3`, clean checkout | PASS, 0 findings (§5) |

### 3.3 Clean install and reproducible build

A fresh `git clone` of `31c5767` into a scratch folder: `npm ci --offline` (local npm cache, nothing new downloaded) added 571 packages in 149 s; `npm run build` 64 s; the 133 files of the web build were **byte-identical** (SHA-256) to the working-tree build. The scratch clone was deleted.

### 3.4 Mutation checks this round

| Change | Mutation | Caught by |
|---|---|---|
| Break-glass SQL | session revocation removed | `m7-break-glass` |
| Restore drill comparison | CHECK bound, grant and one row changed on a kept copy | drill reported all three |
| Backup file | one byte flipped | authentication refused, exit 1, no DB created |
| F-10 timeline link | stale bundle without the link | `returns.e2e`, `journey-m7` |
| Shell menus non-modal | `modal={false}` removed | M7 capture: `aria-hidden-focus` (serious) on both menus |
| Empty returns tab | view-aware branch forced off | `returns.test.tsx` |

## 4. KPI-01…08 (PRD §9) verification

Computed on the server, in SQL, over every record of the workspace in one REPEATABLE READ snapshot; nothing is sampled. Each tile shows its definition, window and time zone; when there is nothing to count it says **"Insufficient data — nothing to count in this period yet"**, never a zero standing in for a missing value (see `overview-1440.png`: five tiles show insufficient data on the capture workspace). VIEWER sees amounts as RESTRICTED; FINANCE sees KPI-04…06 only; demo workspaces carry a demo label.

| KPI | Tests | Deviation from PRD §9 (recorded, DR-055) |
|---|---|---|
| KPI-01 SLA attainment | hand-computed fixture incl. FALSE_POSITIVE exclusion | — |
| KPI-02 median time to first action | median over first actions in the week | — |
| KPI-03 unowned backlog | 4 business hours via the workspace calendar | **Live snapshot**, not an 18:00 daily snapshot (no snapshot history exists yet) |
| KPI-04 COD lines explained | finalized statements only | "Discarded batch" exclusion is empty: statements have no discard state (FR-043) |
| KPI-05 unexplained COD variance | > 14 days, disputed lines excluded (F-29) | same as KPI-04 |
| KPI-06 reconciliation cycle time | median import → finalize | same as KPI-04 |
| KPI-07 return cycle time | cancelled returns excluded (redundant: the DB forbids `closed_at` on cancelled returns; the one surviving mutation) | — |
| KPI-08 weekly active operators | read-only audit actions and VIEWER excluded | — |

Pilot targets (≥ 80 %, −30 %, ≤ 10 %) need pilot data and are **not measured**: no real merchant has used the product.

## 5. Premium UI acceptance (slice 12)

Captured by `e2e/screenshots-m7.e2e.ts` from a clean checkout of `cc759a3` (Chromium 156, en-GB, Africa/Cairo, fictional workspace "Nile Crafts Demo Store (fictional)"). `metadata.json` lists every check.

| Element | Widths / checks | Result |
|---|---|---|
| Sidebar expanded and collapsed; phone bottom nav and "More" sheet | 1440, 390; axe open | PASS |
| Account and workspace menus | axe with the menu open | **FIXED** (were `aria-hidden-focus`, serious) |
| Overview: KPI tiles, Operations map, SLA compliance, exception mix, carrier performance, shipment status, returns, order intake | 360–1920; 200 %/400 % reflow | PASS |
| Action Center list and issue drawer | 360–1920; reflow; axe | PASS; evidence readable (**FIXED** F-20) |
| Order detail: Order journey lanes, items, money, timeline | 360–1920; reflow | **FIXED**: items as cards on phones; timeline links to returns (F-10) |
| Orders, shipments, returns, return detail, COD statements and statement, integrations, team, settings, audit | 390 and 1440 (orders, returns, statement at all six) | PASS; returns filters **FIXED** (F-12); empty-tab copy **FIXED** (found by this capture) |
| Axe (WCAG 2.2 AA tags) | 27 scans + 4 open-state scans | 0 violations |
| Horizontal overflow | 50 captures + 12 reflow checks (720 and 320 CSS px) | none |
| Keyboard | first Tab stop; 25 Tab stops | skip link first; 0 stops without a visible indicator |
| Reduced motion | finite animations running after load | 0 |
| RTL smoke (`dir="rtl"`, English copy) | 4 screens at 1440 and 390 | layout mirrors, no overflow. **OPEN for Arabic (V1.1):** English punctuation and mixed fragments reorder ("0 of 1" reads "of 1 0" in KPI fractions); these strings need `<bdi>` isolation when Arabic copy is added |

Method notes: zoom is checked as CSS-pixel width (200 % of 1440 = 720 px, 400 % of 1280 = 320 px), not by browser zoom. In full-page phone captures the fixed bottom navigation appears mid-image; that is a capture artefact, not page layout. **Manual screen-reader pass (NVDA/Narrator): NOT RUN** — it needs a person.

## 6. Defects found and fixed in slices 10–13

| ID | Found by | Defect | Fix |
|---|---|---|---|
| D-1 | journey run | Spec opened the invitation before the second user's sign-in had landed | Wait for the sign-in, as the M5 spec does |
| D-2 | INT-WOO-V01 re-run | Spec assumed `order.created` is the processed one; WooCommerce sends `created` and `updated` with the same revision in either order (M6 O-5 saw the reverse) | Assert the invariant: two deliveries, one PROCESSED, the other IGNORED `SAME_REVISION` on the same order |
| D-3 | slice 12 axe | Modal shell menus hid the page from assistive tech while it stayed focusable | Non-modal menus |
| D-4 | M7 capture | Empty returns tab said "No returns yet" while other tabs held one | Tab-specific empty message + test |
| D-5 | worker-role test | New throttle tables were missing from the identity exclusion list | Listed with the MFA tables (intended design) |
| D-6 | agent COD review C-1 | Replay of a superseded resolution event re-proposed a discarded adjustment | Stale revisions ignored + test |
| D-7 | agent COD review C-2 | KPI-05 counted duplicate lines and REJECTED expectations | Excluded + test |
| D-8 | agent security review S-1 | Full-contact export without step-up | Step-up under the MFA policy, web retry + tests |
| D-9 | agent security review S-2 | Draft edit refilled an anonymized customer | 422 `CUSTOMER_ANONYMIZED` + test |
| D-10 | agent security review S-3 | Job error text kept customer data | `errorForLog` rules in `sanitizeError` + test |
| D-11 | first WebKit E2E | Shell took focus from the page heading after navigation (R-066) | Keep focus already inside `#main` + unit test |
| D-12 | first WebKit E2E | Touch-target test measured the onboarding form | Wait for the Team heading |

## 7. Hard blockers (13_RELEASE_CHECKLIST §1) and verdict

| Blocker | Evidence now | Status for a **fictional local demo** | For real data |
|---|---|---|---|
| HB-1 security | BOLA sweep on every workspace route, negative matrix, MFA/step-up, shared throttle, headers, log redaction, secret scan. Fresh-context **agent** security review run after approval (§7.2, not independent): 0 blocking, 3 should-fix fixed with tests, 4 recorded. Independent human review: NOT RUN | Cleared for demo scope | OPEN |
| HB-2 money | T-001…T-020 green on PostgreSQL (integration 307 passed). Fresh-context agent COD review: see §7.1 (not independent). Independent human COD review: NOT RUN | Cleared for demo scope | OPEN |
| HB-3 journeys | Chromium 37 and Firefox 37 passed; WebKit 31 passed with the 6 keyboard-only journeys skipped (Safari Tab model, §3.1b); INT-WOO-V01 | Cleared on three engines for the demo scope | OPEN: manual walkthrough and a real Safari keyboard check |
| HB-4 CI | PR CI green on `f4d4681`; main CI failed on `8b3984d` (new advisory GHSA-7589-6fvf-x4pw, §10), green on `4fe134a` after PR #10 | **Cleared** (main `4fe134a`, run 44914755258) | Cleared for the merged code |
| HB-5 recovery | Encrypted backup, two isolated drills, upgrade rehearsal, documented RPO/RTO assumptions | Cleared (local) | OPEN: no schedule, off-site copy or key escrow |
| HB-6 secrets/PII | Secret scan clean; R-058 fixed; screenshots and fixtures fictional | Cleared | Cleared pending a hosted log review |
| HB-7 provider | INT-WOO-V01 on a real local WooCommerce; Template E sign-off is the owner's | Cleared for the local store | OPEN: real-store HTTPS/Basic auth (R-038) |
| HB-8 legal/privacy | Retention, anonymization, incident runbook and privacy note; counsel review (DR-014) not done | not required for fictional data | **OPEN** |

**GO / NO-GO.** GO to M8 for a local, fictional demo once CI is green on the pushed SHA (push approved 2026-11-18, DR-056); merging still needs the owner's approval. NO-GO for real customer data, a hosted pilot or production: HB-1 and HB-2 lack an independent review, HB-3 lacks a manual walkthrough and a real Safari keyboard check, HB-5 lacks a schedule, HB-7 lacks a real store and HB-8 (counsel) is open.

### 7.1 Fresh-context COD review (agent, not independent)

A read-only reviewer agent with no shell (it could not run `git diff`) read the M7 money paths in full: KPI windows and queries, refund proposals and the replay, refund caps, line evaluation, and the three CSV exports. This is **not independent**; it is the same model in a fresh context. It reported three findings, and each was checked against the code before any action.

| # | Finding | Verified | Action |
|---|---|---|---|
| C-1 | `worker:replay` could queue a **superseded** resolution event. The handler re-reads the current revision, and a proposal FINANCE had discarded is not "existing", so it was proposed again | Yes. The new test failed before the fix | **FIXED**: an event whose `revisionNo` is not the current revision changes nothing (`refund-proposals.ts`). Test: `cod.int.test.ts` "replaying a superseded revision…" |
| C-2 | KPI-05 counted duplicate statement lines (re-sent rows) and added REJECTED lines to the month's expected total. The M5 line trigger gives both no statement impact | Yes. The new test returned 4,000 / 24,000 instead of 2,000 / 10,000 | **FIXED**: both are excluded from KPI-05 (`kpis.ts`). Test: `m7-kpis.int.test.ts` "a duplicate or REJECTED line…" |
| C-3 | KPI-05 is per line (PRD §9). When a carrier splits one shipment's remittance over two lines that both wait in review, each line is measured against the full expected amount, which overstates the variance | Yes, by reading: every line stores the shipment's full expectation | **OPEN, owner decision K-1** (§8). Changing a PRD formula is not a hardening fix |

Checked and found correct (reviewer's list, not re-run beyond the existing tests): Cairo week and month windows including DST and the December rollover; exclusive ends; the strict 14-day cutoff; no `Number()` on money; floor-prorated refund caps; replay of an unchanged decision is a no-op; exact decimals in the exports. Noted without action: the statement CSV has no column for the carrier `adjustment_minor` (unchanged since M5; recorded as R-059).

After the fixes, the two affected suites passed (41 of 41), and format, lint, types and the full integration suite were run again (§3.1a).

### 7.2 Fresh-context security review (agent, not independent; approved 2026-11-18, DR-056)

A read-only reviewer agent (Read/Grep/Glob, no shell) reviewed the M7 security surface: MFA and step-up, throttles, anonymization and retention, exports, KPI access, log and error handling, database roles, backup crypto and break-glass. It reported no blocking finding, three should-fix and four worth-considering items. Each was checked against the code; the three should-fix items were real and are fixed with tests that failed before the fix.

| # | Finding | Action |
|---|---|---|
| S-1 | The full-contact orders export (up to 5,000 phones and addresses) did not go through step-up, unlike every other privileged action | **FIXED**: `includeContact=true` needs step-up under the workspace MFA policy (D-2); the web export asks for the code and retries once. Tests: `m7-retention.int.test.ts` "full-contact order export honours the MFA policy", `orders.test.tsx` "asks for the authenticator code…". The per-export volume itself stays as approved in D-6 (R-061) |
| S-2 | Editing a manual DRAFT order could write a name, phone and address back onto an anonymized customer | **FIXED**: refused with 422 `CUSTOMER_ANONYMIZED` on `/customer`; other draft fields stay editable. Test: `m7-retention.int.test.ts` "a draft order edit cannot fill an anonymized customer…" |
| S-3 | Job and inbox error text (stored, shown and searchable in the failed-jobs console) did not get the customer-data masking that logs get | **FIXED**: `sanitizeError` applies the `errorForLog` rules. Test: `log-redaction.test.ts` "sanitizeError…" |
| W-1 | OPERATIONS_MANAGER sees the KPI-05 amount although the COD screens refuse that role | Recorded, R-062 (the approved D-1 matrix hides amounts from VIEWER only) |
| W-2 | The COD statement export has no export rate limit (FINANCE and OWNER only, audited) | Recorded, R-063 |
| W-3 | Five wrong MFA codes from someone who already has the password lock the account owner's second step for a while (denial of service; no code can be guessed) | Recorded, R-064 |
| W-4 | `order_revisions.payload_hash` covers customer fields and survives anonymization; a guessed phone could be confirmed against it | Recorded, R-065 |

The reviewer's "checked and found correct" list covers TOTP replay and constant-time comparison, single-use recovery codes, session rotation on MFA changes, step-up placement, anonymization scope, export masking and formula safety, KPI SQL parameters, the `ob_worker` grants, backup AES-256-GCM and break-glass. This is the same model in a fresh context: HB-1 still needs an independent review before real data.

## 8. Open items and owner decisions (one batch)

| # | Item | Recommended | Default |
|---|---|---|---|
| Push | Push `feature/m7-hardening` (15 commits + docs) and open a PR; CI must be green on the pushed SHA | Approve | Nothing is pushed |
| E-1 | M8 demo hosting (DR-018) | Local reproducible demo, no hosting or paid service | Local demo |
| E-2 | Lost authenticator (SEC-032) | Break-glass only (11 §9.2); no in-app reset in the MVP | Break-glass only |
| D-4 | Downloads for Firefox/WebKit E2E (exact sizes from the Playwright CDN): Firefox 157.0 build 1555 **129,834,277 bytes**; WebKit 27.2 build 2370 **63,138,602 bytes**; FFmpeg 1013 1,663,577 bytes; winldd 1007 128,684 bytes (194.8 MB in total). Trivy image and DB and the `node:24.19.0-bookworm-slim` base image: sizes are reported before pulling, after your go-ahead | Approve the browsers; Trivy/base image after sizes | Chromium only; HB-3 stays partial |
| R-057 | `npm audit` fails on tooling-only advisories with no upstream fix | Accept with a documented allow-list reviewed each milestone | Gate stays red |
| K-1 | KPI-05 on split remittances (§7.1 C-3): keep the PRD's per-line formula, or measure once per shipment (\|Σ net − expected\|) | Per shipment, with the PRD row amended | Per line, as built; the tile states the definition |
| Review | Fresh-context agent security review (HB-1) was blocked by a permission check | Allow one read-only reviewer agent, or accept "NOT RUN" | NOT RUN |

**Owner answer, 2026-11-18: "Approve as listed"** (DR-056). Done on this branch: K-1 (KPI-05 per shipment, PRD §9 amended, regression test), R-057 (`npm run security:audit` = reviewed allow-list with expiry, `docs/dependencies/audit-allowlist.json`; production advisories can never be allow-listed; 7 script tests), D-4 browsers installed (opt-in `E2E_ENGINES=chromium,firefox,webkit`), security review run (§7.2). E-1 and E-2 apply to M8. Still to ask (D-4b), compressed linux/amd64 sizes read from the registry manifests, nothing pulled: Trivy 0.76.2 image **63,436,811 bytes**, Trivy vulnerability database (`trivy-db:2`) **140,439,104 bytes**, `node:24.19.0-bookworm-slim` base image **80,452,165 bytes** (about 284 MB in total; building the app image would also fetch npm packages from the registry).

Other open items: R-029 worker throughput (no target), R-038 real-store transport, R-043 notes not anonymized, NFR-009 backup schedule, browser end-to-end time at volume, manual screen-reader pass, RTL with Arabic copy (V1.1), production start behind TLS proxy.

## 9. Next

After the owner's batch answers: push and PR (if approved), CI on the pushed SHA, merge only with approval, main CI verified on the merge commit; then M8 (isolated demo DB, safe accounts, seed, server-enforced demo restrictions, reset, real screenshots, README/setup/case study, release passport with separate PORTFOLIO_READY / DEMO_READY / PRODUCTION_READY verdicts).

## 10. After the merge (2026-11-20 … 2026-11-21)

| Step | Evidence | Result |
|---|---|---|
| PR #9 merged | merge commit `8b3984d`, 2026-11-20 09:08 UTC, owner: "Yes, merge" | DONE |
| Main CI on `8b3984d` | run 44708251860: `security:audit` failed on GHSA-7589-6fvf-x4pw (`effect` < 3.20.1 via `prisma` → `@prisma/config`), published after the PR run | **FAILED**, so the gate worked (R-057) |
| Fix | PR #10 `69ca742`: root `overrides` pins `effect` 3.22.1; stale picomatch allow-list entry removed (allow-list now empty); DR-057, R-067 | owner: "Yes, fix it" |
| Clean-clone check | production install as in the Dockerfile: 252 packages, `effect` 3.22.1, `prisma` 7.10.1, `npm audit --omit=dev` 0 vulnerabilities | PASS |
| PR #10 CI | run 44913623928 on `69ca742`, both jobs | PASS |
| PR #10 merged | merge commit `4fe134a`, 2026-11-21 14:35 UTC, owner: "Yes, merge #10" | DONE |
| Main CI on `4fe134a` | run 44914755258, both jobs (lint/types/unit/security/build; integration + E2E) | **PASS** |

M7 is closed. Three unit tests that failed only on a heavily loaded machine (one real race in `routeFocus.test.tsx`, two cold-start timeouts) are fixed on `fix/route-focus-test-race` (`66829af`, not pushed; awaiting the owner's push approval).
