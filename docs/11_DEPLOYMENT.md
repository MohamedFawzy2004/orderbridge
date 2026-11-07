# 11 — Deployment, Environments and Recovery

| Field | Value |
|---|---|
| Status | **APPROVED BASELINE** (M0, owner 2026-11-08) — no environment, container, CI pipeline or cloud resource exists or was created |
| Date | 2026-11-08 |
| Related | [05 §7](05_ARCHITECTURE.md#7-deployment-topology-proposed), [09](09_SECURITY_THREAT_MODEL.md) SEC-018/019/026/028/031, NFR-009 |

## 1. Environments

| Env | Data | Hosting | Created in | Notes |
|---|---|---|---|---|
| local | fictional seed | Docker Compose on developer machine | M1 | `postgres`, `api`, `worker`, `web`; `.env` from `.env.example` |
| ci | ephemeral fictional | GitHub Actions (repository not yet on GitHub — owner decision) | M1 | PostgreSQL service container |
| staging | fictional only | **Not chosen** (DR-018); requirements below | M7 | production-like: HTTPS, managed PostgreSQL with backups, private storage |
| demo | fictional, resettable | separate from staging (own DB, keys, domain) | M8 | outbound integrations off; banner |
| production | real | **BLOCKED** — requires separate owner approval, counsel review, M7 gates | — | — |

Staging host requirements (for DR-018 comparison, no vendor chosen): container runtime; managed PostgreSQL (supported major version) with automated encrypted backups and point-in-time recovery option; secret manager or encrypted env; TLS termination; region choice compatible with counsel advice; cost estimate in EGP/USD per month recorded before purchase (**no purchase in M0**).

## 2. Configuration and secrets

| Secret | Where | Rotation |
|---|---|---|
| `DATABASE_URL` (app, worker, migrator — separate users) | secret manager / env | on staff change or suspicion; quarterly in pilot |
| `SESSION_SECRET` (CSRF token HMAC) | secret manager | rotation invalidates CSRF tokens → users re-load; sessions unaffected |
| `APP_ENCRYPTION_KEYS` (versioned AES-256 keys) | secret manager, never in DB | add new version → re-encrypt job → retire old after verification |
| WooCommerce secrets | DB, encrypted with app key | via SCR-17 rotation; dual webhook secret grace window |
| Email provider API key | secret manager | provider-specific |

Rules: no secret in Git, images, logs, screenshots or test snapshots (SEC-019/020); `.env.example` with placeholders only; config validated at boot (SEC-024).

## 3. Build and release (planned)

1. CI on pull request: gates in [10 §8](10_TEST_STRATEGY.md#8-ci-gates-introduced-m1-expanded-per-milestone).
2. Build one immutable image per commit (`api` and `worker` entrypoints) + static web bundle.
3. Deploy to staging **manually triggered by owner** (no auto-deploy to any shared environment without approval — CLAUDE.md §12).
4. Migrations run as a separate one-off job with `ob_migrator` before the new app version starts; app versions must tolerate the previous schema during rollout (expand → migrate → contract pattern).
5. Smoke test: health endpoints, login, Action Center load, webhook signature check with test secret.

## 4. Migrations

- Expand/contract: add columns nullable/with defaults → backfill in batches → switch reads → drop old in a later release.
- Locking: document lock level and fixture duration per migration; avoid long `ACCESS EXCLUSIVE` locks on large tables.
- Every migration tested on empty and upgraded fixture DBs ([06 §7](06_DATABASE_ERD.md#7-migration-policy)).

## 5. Rollback

| Failure | Action |
|---|---|
| App bug, schema compatible | redeploy previous image |
| Migration failed mid-way | migration is transactional where possible; otherwise forward-fix script prepared in advance; never `DROP` data in the same release that stops using it |
| Data corruption | stop writers (maintenance mode) → restore to **new isolated DB** → verify → controlled switch or targeted repair with owner approval |

## 6. Backup and restore

| Item | Proposal | Tag |
|---|---|---|
| RPO | ≤ 24 h (daily encrypted backup; PITR if host provides) | DOCUMENTED HYPOTHESIS |
| RTO | ≤ 4 h for pilot | DOCUMENTED HYPOTHESIS |
| Backup encryption | at rest by host + access restricted to owner | PROPOSED |
| Restore drill (T-074) | per release candidate: restore latest backup into a **new, empty, isolated database** (never one containing real data); run schema smoke test; compare table row counts, sums of `*_minor` columns per table, constraint/trigger presence, sample checksums; record duration; destroy the drill DB afterwards | PROPOSED |
| Evidence | M{N} report: timestamps, counts, checksums (no data values), operator | PROPOSED |

An isolated restore drill does **not** prove hosted disaster recovery (reference/09 §I).

## 7. Observability

- JSON logs (pino or equivalent chosen in M1) to stdout; host log retention ≥ 14 days in staging.
- Health: `/health/live` (process), `/health/ready` (DB reachable, migrations at expected version, worker heartbeat < 2 min).
- Metrics (M7): request rate/errors/duration per route, job queue depth/age, dead jobs, webhook verification failures, login failures.
- Alerts (M7, staging/demo): readiness failing 5 min; dead jobs > 0 new; webhook signature failures spike; backup job failure.

## 8. Demo operations (M8)

- Daily reset job restores the fictional seed; manual reset by demo admin (environment-level credential, not a product role).
- Demo guard (FR-053): app refuses to start in demo mode when any workspace with `is_demo = false` exists.
- Outbound network from demo worker disabled for integrations; email sending stubbed to a log sink.
- Abuse limits stricter than staging; signup disabled or rate-limited (decision DR-018 follow-up).

## 9. Incident basics (pilot prerequisite)

Runbook (M7): detection → triage severity → contain (disable integration, revoke sessions, rotate secrets) → preserve evidence (logs, audit) → notify owner → legal notification steps **per counsel guidance** (DR-014; secondary source mentions 72 h to the regulator, RL-14) → post-incident review.
