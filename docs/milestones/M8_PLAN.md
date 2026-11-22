# M8 plan — demo, documentation and release passport

| | |
|---|---|
| Date | 2026-11-21, Africa/Cairo |
| Authorization | "ORDERBRIDGE — COMPLETE THE PROJECT PROPERLY" (owner, 2026-11-21): phases 0–10, including the M8 demo and documentation package. Push, merge, public deployment and purchases each need their own approval |
| Branch | `feature/m8-completion` (local), stacked on `fix/route-focus-test-race` `66829af`, from `main` `4fe134a` (main CI 44914755258 green) |
| Roadmap | [17 §2 M8](../17_MILESTONE_ROADMAP.md): safe fictional demo, pilot material, case study, release passport |
| Input | [FINAL_COMPLETENESS_AUDIT](../FINAL_COMPLETENESS_AUDIT.md) task list A-01…A-17 |
| Status | **Done locally (2026-11-22).** Every task above is built and tested; results, gates and open items are in the [M8 report](M8_REPORT.md). Not pushed: awaiting the owner |
| Out of scope | Hosting or any paid service (DR-018 stays PROPOSED; E-1 chose a **local** reproducible demo); real merchants, stores or data; M9/V1.1 items; Arabic copy (V1.1); new UI direction |

## 1. Demo mode (A-01: FR-053, SEC-028, US-047, SCR-22, T-072)

Default applied: [DR-058](../18_DECISION_REGISTER.md) (PROPOSED; the owner may change the list).

Status 2026-11-21: D-1 … D-8 built and tested locally (see the progress file). D-6 also records amounts in a statement as pounds with two decimals, as a courier file would; D-7 also refuses while anything is connected to the demo database.

| Slice | What | Evidence |
|---|---|---|
| D-1 Config | `DEMO_MODE` (`true`/`false`, default `false`) | config unit test |
| D-2 Startup guard | API and worker refuse to start when any workspace has `is_demo = false` (SEC-028); a clear message, no data printed | integration test on the guard; process test: the real server exits 1 on the test database |
| D-3 Blocked actions | One list of `METHOD path` keys in the demo module; the pipeline answers 403 `DEMO_RESTRICTED` before anything else runs; a test fails if a listed key matches no route | integration tests per group; mutation check |
| D-4 No outbound effects | Mail goes to a log sink that records only the template name; the integration network refuses every address (no storefront call from API or worker) | integration tests |
| D-5 Banner from the server | Public `GET /api/v1/meta` → `{ demoMode }`; the web banner reads it (not a build flag) on the sign-in page and in the app shell; copy says what is true (no "reset daily" without a schedule) | unit + E2E |
| D-6 Fictional seed | `demo:seed` drives the real HTTP API in-process on a database whose name ends in `_demo`: five role accounts, orders, shipments with carrier events, exceptions in every state, returns and exchanges, a COD statement with matched, short and unmatched lines, a WooCommerce integration fed by a simulated fictional store (`.example` host, injected network, seeding only), audit history | seed run log, counts |
| D-7 Reset | `demo:reset` drops and recreates only a `_demo` database (refuses any other name), migrates, seeds | script test + run log |
| D-8 E2E | T-072: banner visible, a blocked action shows the refusal, reset restores the seed counts | Playwright |

## 2. Other tasks from the audit

A-07 SBOM (`npm sbom`, CycloneDX, no new dependency) · A-08 browser p95 at fixture volume · A-09 email content test (SEC-038) · A-11 RTL visual pass · A-14 tag untagged tests · A-15 ERD drift (done) · A-16 multi-instance note (already in doc 11 §41).

## 3. Verification and documentation

Phases 2–6 of the brief on the running demo: journeys A–E, the ten Phase 4 surfaces at 360/390/768/1024/1440/1920 px with zoom, keyboard, contrast, focus, RTL smoke and reduced motion, screenshots captured from the running app (browser, viewport and commit recorded). Then the documentation package, the Release Quality Passport, `M8_REPORT.md` and `FINAL_ACCEPTANCE_REPORT.md`.

## 4. Stop points

No push, merge, deployment, download or account change without the owner's word. Integration and E2E suites never run at the same time.
