# OrderBridge | E-commerce operations

**Shipment exceptions · Returns · Cash-on-delivery reconciliation · Role-based access**

[Portfolio release](https://github.com/MohamedFawzy2004/orderbridge/releases/tag/v1.0.0-portfolio) · [Architecture](docs/05_ARCHITECTURE.md) · [Security threat model](docs/09_SECURITY_THREAT_MODEL.md) · [Local setup](#local-setup)

![OrderBridge control tower — fictional demonstration workspace](docs/milestones/final-closure-screenshots/overview-viewport-1440.png)

> Portfolio demonstration only. No payments or real customer data.

> **Status (2026-11-25): released as [`v1.0.0-portfolio`](https://github.com/MohamedFawzy2004/orderbridge/releases/tag/v1.0.0-portfolio) (GitHub pre-release). The approved portfolio scope is complete and frozen. M1–M8, the premium redesign, the final signature redesign and the final closure are on `main`: [PR #15](https://github.com/MohamedFawzy2004/orderbridge/pull/15) merged as `cd2d45d` (main CI [run 45559791013](https://github.com/MohamedFawzy2004/orderbridge/actions/runs/45559791013) success). [Portfolio handoff](docs/portfolio/PORTFOLIO_HANDOFF.md), [FINAL_CLOSURE_REPORT](docs/milestones/FINAL_CLOSURE_REPORT.md), [screenshots](docs/milestones/final-closure-screenshots/README.md). M8 (fictional demo, documentation, release passport) came in through [PR #12](https://github.com/MohamedFawzy2004/orderbridge/pull/12). A hands-on [owner acceptance checklist](docs/OWNER_ACCEPTANCE_CHECKLIST.md) is ready for a person to run. Verdicts ([final acceptance report](docs/FINAL_ACCEPTANCE_REPORT.md)): functionally complete and portfolio-ready; ready as a local demo, not as a public one; not production-ready.** Built: sign-in with MFA, workspaces and roles, orders and CSV import, shipments and carrier-status CSV import, the Action Center (issues, SLA, worker), returns and exchanges (decisions only), COD statement reconciliation with separate approval, a WooCommerce connection with signed webhooks and backfill, KPIs, exports, retention, encrypted backup with an isolated restore drill, and a local fictional demo. No money is ever transferred: a refund decision is a record, not a payment. Carrier data comes from CSV files; no courier API is connected. Nothing is deployed; all data is fictional; not production-ready (see the release checklist).

OrderBridge is a proposed Egypt-first operations tool for small and medium online merchants. It brings delivery exceptions, returns and courier cash-on-delivery reconciliation into one prioritized, auditable workflow. It is not a storefront, a payment processor or a courier.

## Local setup

Requirements: Node.js 24 (≥ 24.11, < 25) with npm 11, and Docker Desktop (running). No global packages are needed.

```bash
npm ci
```

```bash
npm run setup:env
```

`setup:env` creates a git-ignored `.env` with fresh random passwords and secrets. It never overwrites an existing `.env`.

```bash
npm run db:up
```

Starts PostgreSQL 18.6 on `127.0.0.1:55432` with three roles (`ob_migrator`, `ob_app`, `ob_readonly`) and the `orderbridge_dev`, `orderbridge_test` and `orderbridge_shadow` databases.

```bash
npm run db:migrate
```

```bash
npm run db:seed
```

The seed creates the fictional workspace "Nile Crafts Demo Store (fictional)" with one user per role (`owner@`, `ops@`, `support@`, `finance@`, `viewer@seed.orderbridge.test`). Their password is `SEED_USER_PASSWORD` in your `.env`. The seed refuses to run against any database not ending in `_dev` or `_test`.

```bash
npm run dev
```

API on http://localhost:3000, web app on http://localhost:5173 (open this one), plus the background worker (outbox relay, exception rules, SLA sweeps). The workspace opens on the Action Center. Emails (verification, reset, invitations) are written as JSON files to `.dev-mail/` instead of being sent.

### Fictional demo (M8)

```bash
npm run build
npm run demo:reset
npm run demo:start
```

`demo:reset` recreates only the `orderbridge_demo` database (any other name is refused, and so is a database something is still connected to), migrates it and seeds it through the real API: five role accounts (`owner|ops|support|finance|viewer@demo.orderbridge.test`, shared password in the git-ignored `.demo/demo.env`), a merchant with 60 orders, 51 shipments from two fictional carriers spread across Egypt's governorates with carrier events, 16 issues in every state (two past their SLA), six returns including an exchange, three COD statements (draft, in review, finalized) and a simulated WooCommerce store with a storefront conflict, plus a second fictional merchant with 5,000 CSV orders for the list at volume (owner only). Screenshots of the running demo, including the twelve SS cases from the UX spec: [docs/milestones/m8-screenshots](docs/milestones/m8-screenshots/ss/README.md). `demo:start` serves it on http://localhost:4173 in demo mode: a banner says it is fictional, account, team and store-connection changes are refused (`DEMO_RESTRICTED`), no email or storefront call leaves the process, and the server refuses to start next to non-demo workspaces. Stop it before the next reset. Details: [docs/11 §8](docs/11_DEPLOYMENT.md).

Production-like container (API serving the built web app): `docker compose --profile app up --build`; set `OB_APP_PORT` to use a port other than 3000.

## Checks

| Command | What it runs |
|---|---|
| `npm run format:check` / `npm run lint` / `npm run typecheck` | Prettier, ESLint (incl. module-boundary rules), TypeScript strict |
| `npm run test:unit` | Script, contracts, API and web unit tests |
| `npm run db:migrate:test` then `npm run test:integration` | API integration tests on the real `orderbridge_test` database |
| `npm run test:e2e:demo` | Builds, then T-072 on the demo (resets `orderbridge_demo`; local only, needs the Docker database). `DEMO_SCREENSHOTS=1` adds the M8 screenshot capture |
| `npm run release:sbom` | CycloneDX SBOM of production dependencies into `docs/release/` |
| `npm run test:e2e` | Builds, then Playwright smoke + axe on port 3100. `E2E_CHANNEL=msedge` uses installed Edge instead of Playwright's Chromium; `E2E_SCREENSHOTS=1` also captures evidence screenshots |
| `npm run security:secrets` / `security:deps-reviewed` / `security:audit` | Secret scan, dependency review table, npm audit (high+) |
| `npm run openapi` / `npm run openapi:check` | Regenerate / check `docs/api/openapi.json` |
| `npm run build` then `npm run check:bundle` | Production build; fails above 560 KiB of initial JavaScript |

CI (`.github/workflows/ci.yml`) runs all of the above on GitHub with an ephemeral database.

## Where to start

| Document | What it covers |
|---|---|
| [docs/portfolio/PORTFOLIO_HANDOFF.md](docs/portfolio/PORTFOLIO_HANDOFF.md) | Portfolio handoff: positioning, 16-capture showcase, 4-minute demo script, local demo steps, limitations. The approved scope is frozen |
| [docs/milestones/FINAL_CLOSURE_REPORT.md](docs/milestones/FINAL_CLOSURE_REPORT.md) | Final polish, verification and release closure: three-engine gates, demo chronology, back-to-back performance, verdicts, recommended release, [screenshots](docs/milestones/final-closure-screenshots/README.md). Merged through PR #15 (`cd2d45d`) |
| [docs/milestones/FINAL_SIGNATURE_REPORT.md](docs/milestones/FINAL_SIGNATURE_REPORT.md) | Final signature redesign (dark Logistics Intelligence workspace, Egypt map drill-down): gates, verdicts, [screenshots](docs/milestones/final-signature-screenshots/README.md). Merged through PR #15 (`cd2d45d`) |
| [docs/FINAL_ACCEPTANCE_REPORT.md](docs/FINAL_ACCEPTANCE_REPORT.md) | The verdicts, journeys A–E, what is not done, and the owner approvals requested |
| [docs/FINAL_COMPLETENESS_AUDIT.md](docs/FINAL_COMPLETENESS_AUDIT.md) | Every requirement, story, screen and test checked against code and evidence |
| [docs/release/RELEASE_QUALITY_PASSPORT.md](docs/release/RELEASE_QUALITY_PASSPORT.md) | Release Quality Passport: evidence per gate, self-assessed score |
| [docs/14_PORTFOLIO_CASE_STUDY.md](docs/14_PORTFOLIO_CASE_STUDY.md) | Case study: problem, who did what (owner and AI), highlights, evidence, limitations |
| [docs/demo/DEMO_GUIDE.md](docs/demo/DEMO_GUIDE.md) | Run the fictional demo; walkthrough per role; video storyboard |
| [docs/diagrams/README.md](docs/diagrams/README.md) | Index of every diagram (architecture, security pipeline, workflows) |
| [docs/milestones/M8_REPORT.md](docs/milestones/M8_REPORT.md) / [M8_PLAN.md](docs/milestones/M8_PLAN.md) / [docs/PROJECT_COMPLETION_PROGRESS.md](docs/PROJECT_COMPLETION_PROGRESS.md) | M8 results, plan and the running progress log |
| [docs/milestones/M7_REPORT.md](docs/milestones/M7_REPORT.md) … [M1_REPORT.md](docs/milestones/M1_REPORT.md) | Milestone results, measured evidence, review findings, screenshots |
| [docs/00_EXECUTIVE_SUMMARY.md](docs/00_EXECUTIVE_SUMMARY.md) | One-page overview |
| [docs/01_PRODUCT_PRD.md](docs/01_PRODUCT_PRD.md) | Problem, personas, scope, KPIs |
| [docs/02_REQUIREMENTS.md](docs/02_REQUIREMENTS.md) | Requirements, permissions, state machines, money and time rules |
| [docs/04_UX_SPECIFICATION.md](docs/04_UX_SPECIFICATION.md) | Screens, accessibility, responsive and RTL |
| [docs/05_ARCHITECTURE.md](docs/05_ARCHITECTURE.md) | C4 diagrams, data flow, modules, repo layout |
| [docs/07_API_CONTRACTS.md](docs/07_API_CONTRACTS.md) and [docs/api/openapi.json](docs/api/openapi.json) | API conventions; generated OpenAPI for the built endpoints |
| [docs/09_SECURITY_THREAT_MODEL.md](docs/09_SECURITY_THREAT_MODEL.md) | Threat model, security requirements, per-milestone deltas |
| [docs/11_DEPLOYMENT.md](docs/11_DEPLOYMENT.md) | Environments, migrations, backup and restore, the demo |
| [docs/17_MILESTONE_ROADMAP.md](docs/17_MILESTONE_ROADMAP.md) | M0–M8 plan |
| [docs/design/DESIGN_SYSTEM.md](docs/design/DESIGN_SYSTEM.md) | Tokens, components, M1 implementation status |

Other documents: test strategy (10), risks (12), release checklist (13), usability study plan (`docs/usability/`, sessions NOT RUN), decisions (18) and ADRs in `docs/decisions/`, dependency review in `docs/dependencies/`, traceability in `docs/REQUIREMENTS_TRACEABILITY.csv`.

## Project rules

See [CLAUDE.md](CLAUDE.md). In short: milestone by milestone, each with an owner approval; fictional data only; no claims without evidence.
