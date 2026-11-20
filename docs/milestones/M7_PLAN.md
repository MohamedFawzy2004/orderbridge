# M7 plan — hardening, QA, performance, accessibility and recovery

| | |
|---|---|
| Date | 2026-11-16, Africa/Cairo |
| Authorization | "ORDERBRIDGE — FINAL PROJECT COMPLETION MASTER PROMPT" and "RESUME FINAL COMPLETION" (owner, 2026-11-15): M7 authorized after the M6 merge; decisions §2 approved as recommended 2026-11-16 (DR-055) |
| Branch | `feature/m7-hardening` from `main` `4a7c7ba` (PR #8 merge, main CI 43879768222 green) |
| Roadmap | [17 §2 M7](../17_MILESTONE_ROADMAP.md): KPI overview (FR-051), MFA (FR-010), retention jobs, anonymization (FR-054), security scans, image hardening, browser matrix, manual accessibility protocol, performance fixture T-073, restore drill T-074, incident runbook, independent review if available. **Exit:** blockers HB-1…HB-7 cleared for demo scope ([13 §1](../13_RELEASE_CHECKLIST.md)) |
| Carried into M7 | Owner UI decisions of 2026-11-15 (Overview is the interim SCR-04; KPI-01…08 in M7; aggregate endpoint in M7 if measured; no geographic map); DR-009 MFA step-up for COD approval; FR-052 export job (deferred from M5); R-029, R-031, R-037, R-040 … R-042; M4 F-9 … F-14; M3 F-20; [CONTROL_TOWER §6](../design/premium-ui/CONTROL_TOWER.md) polish items; premium UI acceptance review (concepts 3 and 6) |
| Out of scope | Hosting or any paid service (DR-018 hosting stays PROPOSED); real merchant data or stores; Shopify; new UI direction (frozen after PR #5); geographic map; Arabic translation (V1.1); anything after M8 |

## 1. What "done" means for M7, and what it cannot mean

M7 hardens and measures what M1–M6 built. It does not add product areas beyond FR-010, FR-051, FR-052 and FR-054, which the roadmap places here.

Some exit evidence cannot come from this project alone. The plan says so now rather than in the report:

| Blocker | What M7 can produce | What stays open |
|---|---|---|
| HB-1 security | Full negative authorization matrix, scans, threat-model delta, a fresh-context review by separate reviewer agents | An **independent human** security review: NOT RUN unless the owner arranges one. Agent review is labelled "not independent" |
| HB-2 money | T-001 … T-020 on PostgreSQL in CI, a fresh-context COD review | Independent human COD review: NOT RUN unless arranged |
| HB-3 journeys | E2E journeys on three browsers; a scripted manual walkthrough | — |
| HB-4 CI | CI on the candidate SHA, auth and negative suites enabled | — |
| HB-5 recovery | Encrypted backup and restore into a **new isolated local database** (T-074), measured RPO/RTO locally | Hosted backup: none (no hosting) |
| HB-6 secrets/PII | Secret scan, log-redaction review, screenshot and fixture scan | — |
| HB-7 provider verification | INT-WOO-V01 re-run after the backfill changes; Template E sign-off is the owner's | Real-store HTTPS/Basic auth: NOT RUN (R-038) |
| HB-8 legal/privacy | Retention job and incident runbook | Counsel memo (DR-014): stays **OPEN**; it is not in demo scope |

So the honest M7 exit is: HB-3 … HB-7 cleared for demo scope with evidence, HB-1 and HB-2 **evidence complete, independent human review NOT RUN**, HB-8 open. That is enough for an M8 fictional demo and not enough for real data.

## 2. Decisions (approved as recommended by the owner, 2026-11-16, DR-055)

| # | Decision | Recommended | Alternative | Why it matters |
|---|---|---|---|---|
| D-1 | **KPI-01…08 and the Overview (FR-051, F-33, DR-023)** | One server endpoint `GET /workspaces/:id/overview/kpis` computes the eight KPIs exactly as defined in [PRD §9](../01_PRODUCT_PRD.md#9-success-metrics-kpis), in SQL, per role (FINANCE sees KPI-04…06 only; VIEWER sees counts, no amounts). KPI tiles go at the top of the existing Overview; each shows its definition, window, timezone and "insufficient data". The "Analytics — Planned" nav item is removed (F-33: Overview and Analytics merged). Reporting week **Saturday–Friday** (DR-023). The same endpoint replaces the 100-record client counts (C-1) only where a measurement shows it is needed | Separate Analytics screen (SCR-16) for KPIs; Overview unchanged | A KPI computed in the browser from one page of records is wrong beyond 100 items; the nav still shows a "Planned" item |
| D-2 | **MFA (FR-010, SEC-032, DR-009)** | TOTP (RFC 6238, SHA-1, 6 digits, 30 s, ±1 step) built on `node:crypto`, **no new dependency**; secret encrypted with the existing secret box; 10 recovery codes stored hashed; setup shows the key and an `otpauth://` link, **no QR code** (a QR library costs bundle and a dependency). Workspace policy "Require MFA for OWNER and FINANCE", **off by default**, switchable by OWNER. When on, these need an MFA-verified session (step-up, 15 min): COD approve/finalize and adjustments, integration connect/rotate/disable, role changes, anonymization. Session rotated on enrolment; everything audited | Add a TOTP + QR library; or policy on by default | Required before any real pilot (FR-010 P0 then); default off keeps the demo usable |
| D-3 | **Retention values (DR-021, NFR-011, R-037)** | Approve the proposed defaults: inbox payloads **redacted after 30 days** (payload replaced by a marker; hash, ids, outcome kept; a migration lets the guard trigger allow exactly that change); import file contents deleted after 90 days (hash and row diagnostics kept); sessions deleted 30 days after expiry; audit kept 24 months (nothing is old enough to delete yet; the job is built and tested with a moved clock). Daily worker job, system actor, audited counts | Different periods | Payloads hold names, phones and addresses with no limit today |
| D-4 | **Downloads for testing (NFR-012, SEC-026)** | Playwright's **Firefox and WebKit** builds (about 80–100 MB each; exact sizes reported before download) installed locally and in CI; the official **Trivy** image (`aquasec/trivy`, about 50 MB plus its vulnerability database) run locally against the built OrderBridge image. CI gains two browser jobs (more Actions minutes on the private repo; no paid plan) | Chromium only (NFR-012 stays PLANNED); no image scan (SEC-026 NOT RUN) | Without them two M7 checklist items cannot pass |
| D-5 | **Order address snapshot (R-041; M6 D-4 not built)** | The approved M6 decision D-4 said "shipping and billing kept as the order address snapshot"; **it was not built** (found in the M6 review, reported here). Build it: nullable shipping-address columns on `orders`, filled for every new manual, CSV and storefront order. Existing orders keep `NULL` and the screen shows the customer's current address labelled as such (no invented history). Phone matching reuses a customer only when the name also agrees; otherwise a new customer is created | Keep as is and record the deviation in DR-055 | An earlier open order can show another person's address today |
| D-6 | **CSV exports (FR-052)** | Synchronous, capped exports (5,000 rows) of orders, exceptions and returns with the M5 formula-safe writer (T-063); contact details masked unless the exporter has reveal permission and opts in (audited). No async export job (not needed at pilot volume) | Async export job with storage; or defer FR-052 to V1.1 | FR-052 is P1 and was deferred from M5 |

Stated defaults (no answer needed unless you object):
- Node 24 stays the runtime (it is a supported LTS line; M1 O-12).
- Agent reviews are never called "independent".
- No hosting in M7. "Hosted HTTPS" in the release checklist stays NOT RUN. Hosting for the M8 demo is an M8 decision under DR-018.
- A manual screen-reader pass needs a person. I prepare a 20-minute script for NVDA or Narrator and report it NOT RUN unless you run it.

## 3. Slices (each: schema → API → tests → UI, as applicable)

| # | Slice | Tests and evidence |
|---|---|---|
| 1 | **Baseline and housekeeping:** traceability fixes (SEC-014 and SEC-036 were built and tested in M6 but still say PLANNED); separate `ob_worker` database role (deferred since M3); measured baseline of every gate, bundle and suite time on `4a7c7ba` | Gates; role grant tests |
| 2 | **KPI endpoint** (D-1): eight KPI queries with numerator, denominator, exclusions, window and timezone; "insufficient data" rules; role scoping; Sat–Fri week | One integration test per KPI on a fixture where the answer is computed by hand, including each exclusion; DST and Friday-closure window edges (T-071); BOLA and role rows |
| 3 | **Overview KPI tiles and nav** (D-1): tiles with definition, window and empty state; "Analytics — Planned" removed; lazy-loaded | Web tests; axe; bundle budget (5.2 KiB headroom, R-031) |
| 4 | **MFA** (D-2): enrol, verify, recovery codes, disable with re-authentication, workspace policy, step-up on the listed actions, session rotation, audit | RFC 6238 test vectors; replay of a used code refused; recovery code single-use; T-044 step-up matrix; brute-force throttle; E2E enrol and step-up |
| 5 | **Retention and anonymization** (D-3, FR-054): migration for inbox redaction; daily retention job; OWNER anonymizes a customer (tombstones; orders, COD and audit keep non-PII facts; that customer's inbox payloads redacted) | Job with moved clock: exactly the old rows change, hashes kept; trigger still refuses any other change; anonymization fields and audit; T-038, T-042 |
| 6 | **Integration fixes:** R-040 keyset paging on `modified_after`; R-042 a 403 without WooCommerce's REST permission error is transient, not refused keys; D-5 order address snapshot and stricter phone match | Mid-run edit no longer skips an order; WAF-style 403 retried; snapshot on all three ingest paths; INT-WOO-V01 re-run on the local store |
| 7 | **CSV exports** (D-6) | T-063 on each export; masking and reveal audit; row cap; role rows |
| 8 | **Performance** (T-073): NFR-001 list p95 at 5,000 orders / 3,000 shipments (plus returns, M4 F-13), NFR-002 Action Center first page, NFR-003 CSV preview, relay throughput with storefront load (R-029), the KPI endpoint; fixes only where a number misses its target | Report with machine spec, commands and raw numbers; nothing called a benchmark |
| 9 | **Security hardening:** complete negative authorization matrix (T-033) against the 113+ operations; boot-time configuration checks (T-076); security headers and cookie flags read from a production-mode start; rate limits (SEC-004); container: non-root (already), read-only root filesystem, healthcheck, Trivy scan (D-4, SEC-026); log-redaction review (T-040); dependency audit; fresh-context security and COD reviews by separate reviewer agents; threat-model delta | Matrix test; scan reports; findings fixed or recorded |
| 10 | **Recovery and operations:** encrypted backup (`pg_dump` + AES-256-GCM, key outside the dump), restore into a **new** database `orderbridge_restore_drill` on the local server, compare row counts, constraint and trigger lists and per-table checksums (T-074); RPO/RTO measured locally; incident runbook, break-glass procedure (SEC-030), privacy governance note (SEC-037) in [11](../11_DEPLOYMENT.md) | Drill log; the drill database is dropped afterwards (it holds fictional data only) |
| 11 | **Browser matrix** (D-4): Firefox and WebKit projects in Playwright and CI | Full E2E on three engines; failures fixed, not skipped |
| 12 | **Premium UI acceptance review and accessibility pass.** Against [CONTROL_TOWER](../design/premium-ui/CONTROL_TOWER.md) (concepts 3 + 6) and [DESIGN_SYSTEM](../design/DESIGN_SYSTEM.md): Overview with the **Operations map** (network board), the **analysis panels** (SLA compliance, exception mix, carrier performance, shipment status, returns, order intake: I read "Operations Intelligence" as these, since no screen carries that name), charts, the **Order journey** lanes, sidebar (collapsed and expanded) and phone navigation. Each is checked at 360, 390, 768, 1024, 1440 and 1920 px and at 200 % and 400 % zoom (T-057), keyboard-only, with axe and reduced motion, plus an RTL smoke on four screens. Open UX items fixed: M4 F-10, F-12, F-14; M3 F-20; order items on phones; returns filter alignment; API refund-cap wording (F-9) | Screenshot set from the running app; acceptance table per element (PASS / FIXED / OPEN); manual screen-reader script (run by the owner, else NOT RUN) |
| 13 | **Docs and report:** 02, 06, 07, 09, 10, 11, 12, 13 (HB status), 18 (DR-055 as built), traceability, OpenAPI, quality scorecard ([19](../19_QUALITY_RUBRIC.md)), M7 report with evidence screenshots | Gates; one consolidated review; PR only with your approval |

Order of work: 1 → 2 → 3, then 4, 5, 6 and 7 in sequence (each touches the schema), then 8, 9, 10 and 11, then 12 on the final UI, then 13.

## 4. Verification

As in M5 and M6:
- **Gates:** unit tests, integration tests on real PostgreSQL 18, E2E with axe (now on three engines), OpenAPI drift, secret scan, dependency review, audit, build and bundle.
- **Mutation checks:** on the KPI exclusions, MFA step-up, TOTP replay refusal, the retention cut-off and the redaction trigger, and the 403 classification.
- **Screenshots:** from the running app, with fictional data only.
- **Not claimed without evidence:** performance numbers carry the machine and commit, and an independent review, a screen-reader pass or real-store behaviour is reported NOT RUN if it did not happen.

## 5. Risks to this plan

- **Bundle (R-031):** 5.2 KiB of headroom. KPI tiles and MFA screens are lazy, and the sign-in MFA challenge is a lazy route. If it still does not fit, I report it and propose a split or a budget change. The budget is not raised silently.
- **Size:** the roadmap estimate is 12–20 days (a hypothesis, DR-012). If slices 7 or 11 put the rest at risk, I report it before cutting anything.
- **Three-engine E2E** may expose engine-specific failures in M1–M6 screens. They are fixed as defects, never skipped.

## 6. Addendum (2026-11-18): final M7/M8 completion prompt

The owner's "Final M7 and M8 completion" prompt (2026-11-18) confirms this plan and names risks and checks that the slices above did not cover. State verified the same day: `origin/main` = `4a7c7ba` (main CI run 43879768222 success; PRs #1–#8 merged, none open); `feature/m7-hardening` is 5 commits ahead, unpushed, slices 1–4 done (`25058f8`, `cfb37e5`). The progress tracker already recorded the M6 merge; it was refreshed, not rewritten. DR-054 matches a recorded owner approval (2026-11-16, with the PR #8 merge).

### 6.1 Scope added to existing slices (no approved business rule changes)

| Slice | Added | Why |
|---|---|---|
| 5 | Import files: delete `import_batches.file_bytes` and raw row JSON after 90 days, keep hashes and diagnostics (R-026, DR-021) | Named in the prompt; DR-021 already approved the period |
| 6 | **R-033 backfill:** an idempotent command that turns refund decisions recorded before the `cod.refund_proposals` consumer existed into DRAFT adjustment proposals, exactly as the consumer would (no money moves; FINANCE still reviews) | Required before any real pilot; fictional data today |
| 9 | **R-023:** login and MFA throttle state moved to PostgreSQL (shared by every API process, survives restarts); concurrency test with two service instances on one database | Throttling must hold across processes |
| 9 | **R-032:** evaluate only; `pg` stays pinned, recorded as V1.1 unless a pg 9 upgrade is needed | No behaviour change at the pinned version |
| 8 | **R-031 bundle reduction:** measure what the initial chunk holds (eager strings, shared components, icons) and move what is not needed for the first screen into lazy chunks; before/after numbers. Budget stays 560 KiB | 556.4 KiB after slice 4 |
| 8 | R-015, R-029, R-034 re-measured with the 5,000-order / 3,000-shipment / multi-workspace fixture, including WooCommerce sync and the KPI endpoint | Performance evidence |
| 10 | Clean install and reproducible build from a fresh clone; migration rehearsal on a copy; production-mode start behind a local TLS-terminating proxy (secure cookies, `trust proxy`, CSP and CSRF checked from the browser); rollback drill (previous image + `migrate` forward-only policy documented); structured error logging and the incident runbook (no external monitoring service without approval) | Release verification |
| 11 | One cross-module E2E journey: order → shipment → carrier status → exception → delivery → return → COD settlement; plus WooCommerce connect → webhook → status change → missed event recovered → failed job retried (local test store) | Full journey evidence |

R-038 (real-store HTTPS) stays OPEN: it needs a real store and credentials, which this project does not have. R-037 and R-040–R-042 are already in slices 5 and 6.

### 6.2 Owner decisions requested (one batch)

| # | Decision | Recommended | Alternative | Default if no answer |
|---|---|---|---|---|
| E-1 | **Demo hosting (DR-018)** | M8 is a **local, reproducible demo** (Docker Compose, isolated demo database, scripted reset); no hosting, domain or paid service | Choose a host now (costs and a deployment approval) | Local demo |
| E-2 | **Lost authenticator (SEC-032)** | No in-app MFA reset in the MVP: the user's recovery codes, else the documented break-glass procedure (SEC-030: named database access, audited, outside the app). SEC-032 stays PARTIAL for production | Build an OWNER-initiated reset that needs the OWNER's own fresh code and is audited (about one day; another privileged action to secure) | Break-glass only |

DR-009 and DR-021 are already approved (2026-11-16, DR-055). Real customer data stays prohibited until HB-8 (counsel, DR-014) passes; nothing in M7 or M8 treats the legal review as done.
