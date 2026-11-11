# OrderBridge (working codename)

> **Status: Milestone M4 (returns: requests with quantity caps, review, return shipment or drop-off, receipt, inspection, refund, exchange and store-credit decisions only, and a merchant return policy) implemented on branch `feature/m4-returns` (pull request #4, CI green); the owner approved the merge on 2026-11-11.** M1 (sign-in, workspaces, roles, audit, CI), M2 (orders, CSV import) and M3 (shipments, carrier-status CSV import, exceptions, SLA, Action Center, worker) are on `main`. No money is ever transferred: a refund decision is a record, not a payment. COD reconciliation and store integrations are **not built yet** (M5–M6). Carrier data comes from CSV files or a **simulated** adapter on invented data. Nothing is deployed; all data is fictional; not production-ready.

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

Production-like container (API serving the built web app): `docker compose --profile app up --build`; set `OB_APP_PORT` to use a port other than 3000.

## Checks

| Command | What it runs |
|---|---|
| `npm run format:check` / `npm run lint` / `npm run typecheck` | Prettier, ESLint (incl. module-boundary rules), TypeScript strict |
| `npm run test:unit` | Script, contracts, API and web unit tests |
| `npm run db:migrate:test` then `npm run test:integration` | API integration tests on the real `orderbridge_test` database |
| `npm run test:e2e` | Builds, then Playwright smoke + axe on port 3100. `E2E_CHANNEL=msedge` uses installed Edge instead of Playwright's Chromium; `E2E_SCREENSHOTS=1` also captures evidence screenshots |
| `npm run security:secrets` / `security:deps-reviewed` / `security:audit` | Secret scan, dependency review table, npm audit (high+) |
| `npm run openapi` / `npm run openapi:check` | Regenerate / check `docs/api/openapi.json` |
| `npm run build` then `npm run check:bundle` | Production build; fails above 560 KiB of initial JavaScript |

CI (`.github/workflows/ci.yml`) runs all of the above on GitHub with an ephemeral database.

## Where to start

| Document | What it covers |
|---|---|
| [docs/milestones/M4_RELEASE_READINESS.md](docs/milestones/M4_RELEASE_READINESS.md) | M4 push/merge readiness: decisions, test counts, open items |
| [docs/milestones/M4_REPORT.md](docs/milestones/M4_REPORT.md) / [M4_FINAL_REVIEW.md](docs/milestones/M4_FINAL_REVIEW.md) | M4 results, upgrade check, review findings |
| [docs/milestones/M3_RELEASE_READINESS.md](docs/milestones/M3_RELEASE_READINESS.md) | M3 push/merge readiness: decisions, test counts, open items |
| [docs/milestones/M3_REPORT.md](docs/milestones/M3_REPORT.md) / [M3_FINAL_REVIEW.md](docs/milestones/M3_FINAL_REVIEW.md) | M3 results, measured performance, review findings |
| [docs/milestones/M2_RELEASE_READINESS.md](docs/milestones/M2_RELEASE_READINESS.md) | M2 merge readiness: decisions, test counts, open items |
| [docs/milestones/M2_REPORT.md](docs/milestones/M2_REPORT.md) / [M1_REPORT.md](docs/milestones/M1_REPORT.md) | Milestone results and test evidence |
| [docs/00_EXECUTIVE_SUMMARY.md](docs/00_EXECUTIVE_SUMMARY.md) | One-page overview |
| [docs/01_PRODUCT_PRD.md](docs/01_PRODUCT_PRD.md) | Problem, personas, scope, KPIs |
| [docs/02_REQUIREMENTS.md](docs/02_REQUIREMENTS.md) | Requirements, permissions, state machines, money and time rules |
| [docs/04_UX_SPECIFICATION.md](docs/04_UX_SPECIFICATION.md) | Screens, accessibility, responsive and RTL |
| [docs/05_ARCHITECTURE.md](docs/05_ARCHITECTURE.md) | C4 diagrams, data flow, modules, repo layout |
| [docs/07_API_CONTRACTS.md](docs/07_API_CONTRACTS.md) and [docs/api/openapi.json](docs/api/openapi.json) | API conventions; generated OpenAPI for the built endpoints |
| [docs/09_SECURITY_THREAT_MODEL.md](docs/09_SECURITY_THREAT_MODEL.md) | Threat model, security requirements, M1–M4 deltas |
| [docs/11_DEPLOYMENT.md](docs/11_DEPLOYMENT.md) | Environments, migrations, backup and restore |
| [docs/17_MILESTONE_ROADMAP.md](docs/17_MILESTONE_ROADMAP.md) | M0–M8 plan |
| [docs/design/DESIGN_SYSTEM.md](docs/design/DESIGN_SYSTEM.md) | Tokens, components, M1 implementation status |

Other documents: test strategy (10), risks (12), release checklist (13), decisions (18) and ADRs in `docs/decisions/`, dependency review in `docs/dependencies/`, traceability in `docs/REQUIREMENTS_TRACEABILITY.csv`.

## Project rules

See [CLAUDE.md](CLAUDE.md). In short: milestone by milestone, each with an owner approval; fictional data only; no claims without evidence.
