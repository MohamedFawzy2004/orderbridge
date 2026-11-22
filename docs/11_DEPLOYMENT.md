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

**`TRUST_PROXY` (R-7, M2).** Tells Express which proxies may set `X-Forwarded-For`, so rate limits and the audit IP hash see the real client. Values:

- unset or `false`: no proxy (local development; the default);
- a whole number: that many hops (for example `1` behind a single load balancer);
- a comma list of IP addresses, CIDR ranges, or `loopback`, `linklocal`, `uniquelocal`.

`true` (trust every hop) is refused at boot: any client could then pick its own IP. Any other value stops startup with a message that names the variable but not the value.

**Several API instances (M7, R-023).** The sign-in and MFA lock-out and the credential, reveal and export rate limits are counted in PostgreSQL (`auth_throttle`, `rate_limit_counters`), so every instance and every restart sees the same state. `RATE_LIMIT_NAMESPACE` must stay unset outside tests (staging/production refuse it). The per-IP and per-user request budgets are still per process: with N instances, the effective budget is N times the configured one. The worker's daily retention sweep deletes idle throttle rows.

**Container (M7 slice 9, SEC-026).** The image runs as `node` with a healthcheck. The compose `app` service adds a read-only root filesystem, a 16 MB tmpfs at `/tmp`, `no-new-privileges` and drops every Linux capability; a hosting platform should apply the same. Not yet verified by a container run.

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

**Upgrade rehearsal (M7 slice 10, RUN 2026-11-18 on `0ed73eb`).** An encrypted backup of `orderbridge_dev` taken before the M7 throttle migration was restored into a new `orderbridge_restore_drill` database and upgraded with `node apps/api/scripts/migrate.mjs drill orderbridge_restore_drill` (the `drill` target only accepts a name ending in `_restore_drill`). Result: `20261118120000_m7_shared_throttle` applied in 1,667 ms; a second run applied nothing. A snapshot comparison against the source showed only additions (two tables, their grants, constraints, indexes and the purge function, plus the migration row: 15 → 16 rows) and no changed or missing object. The drill database was dropped afterwards. This rehearses an upgrade on a copy of real-shaped (fictional) data; it does not measure lock time on a large production table.

## 5. Rollback

| Failure | Action |
|---|---|
| App bug, schema compatible | redeploy previous image |
| Migration failed mid-way | migration is transactional where possible; otherwise forward-fix script prepared in advance; never `DROP` data in the same release that stops using it |
| Data corruption | stop writers (maintenance mode) → restore to **new isolated DB** → verify → controlled switch or targeted repair with owner approval |

M7 migrations are additive only (new tables, columns with defaults, functions, grants); none drops or rewrites data, so rolling the application back to the M6 image needs no schema rollback: the M6 code ignores the new objects. There are no down migrations. A schema problem is fixed forward with a new migration, or by restoring the last encrypted backup into a **new** database (§6.2) and switching to it only with owner approval. Reverting an applied migration by hand is not supported.

## 6. Backup and restore

| Item | Proposal | Tag |
|---|---|---|
| RPO | ≤ 24 h (daily encrypted backup; PITR if host provides) | DOCUMENTED HYPOTHESIS |
| RTO | ≤ 4 h for pilot | DOCUMENTED HYPOTHESIS |
| Backup encryption | AES-256-GCM file encryption with a key held outside the backup (§6.2); at rest by host when hosted | BUILT (M7) |
| Restore drill (T-074) | per release candidate: restore latest backup into a **new, empty, isolated database** (never one containing real data); run schema smoke test; compare table row counts, sums of `*_minor` columns per table, constraint/trigger presence, sample checksums; record duration; destroy the drill DB afterwards | RUN (M7, §6.2) |
| Evidence | M{N} report: timestamps, counts, checksums (no data values), operator | PROPOSED |

An isolated restore drill does **not** prove hosted disaster recovery (reference/09 §I).

### 6.1 Local procedure (M1) — restore drill **RUN** in the M1 final review (isolated container)

Local databases hold fictional data only. The drill below was executed on 2026-11-08 during the [M1 final review](milestones/M1_FINAL_REVIEW.md) (§4.7), with one deliberate difference: the restore target was a **separate throwaway PostgreSQL 18.6 container** created from the repository init script, not a new database inside the Compose container, so the development container was only read (`pg_dump`). Source: `orderbridge_test` (fictional test data). All 9 table row counts, `_prisma_migrations`, 2 triggers, 14 CHECK constraints and 22 indexes matched; `ob_app` was still denied DDL and audit deletes after restore. Encrypted backups, the RPO/RTO drill (NFR-009, SEC-031) and any hosted environment remain M7.

1. Back up (custom format, from inside the container so no client tools are needed):
   `docker compose exec -T db pg_dump -U postgres -Fc orderbridge_dev > backups/orderbridge_dev-<UTC timestamp>.dump`
   (`backups/` must stay git-ignored; never commit a dump.)
2. Create a **new, empty** restore target (never restore over `orderbridge_dev` or `orderbridge_test`):
   `docker compose exec -T db psql -U postgres -c "CREATE DATABASE orderbridge_restore_check OWNER ob_migrator"`
3. Restore: `docker compose exec -T db pg_restore -U postgres -d orderbridge_restore_check --no-owner --role=ob_migrator < backups/<file>.dump`
4. Verify: compare per-table row counts, presence of the 2 triggers (4 rows in `information_schema.triggers`: each fires on UPDATE and DELETE) and 14 CHECK constraints (counts measured on a freshly migrated database on 2026-11-08), and `_prisma_migrations` rows between source and target.
5. Drop the check database (`DROP DATABASE orderbridge_restore_check`) after recording the evidence. This deletes only the drill copy.

Migration from an empty database **was** run in M1: a throwaway PostgreSQL 18.6 container with the repository init script, `npm run db:migrate` (1 migration applied, second run a no-op), then the container was removed. CI repeats this on every run.

### 6.2 Encrypted backup and isolated restore drill (M7 slice 10; NFR-009, SEC-031, T-074)

**Tools.** `npm run db:backup -- --db <name>` streams `pg_dump -Fc` from the database container into `backups/<db>-<UTC>.obbackup` and writes a `.manifest.json` beside it (sizes, dump SHA-256, key id, pg_dump version; no data values). The file is `OBBACKUP` + version byte (authenticated as associated data), a 12-byte IV, the AES-256-GCM ciphertext and the 16-byte tag. The key is `BACKUP_ENCRYPTION_KEY` (32 random bytes, base64url), held **outside** the backup, the database and Git; the file is created with `wx` and mode 0600 and is never overwritten. `npm run db:restore-drill -- --file <backup> --source <db>`:

1. authenticates the whole file before anything is created (a changed byte, a truncation or the wrong key stops here, exit 1);
2. creates a **new** database whose name must end in `_restore_drill` and must not exist (never one holding data), with the init-script grants;
3. `pg_restore --no-owner --role=ob_migrator --exit-on-error`;
4. compares source and copy: row count and an md5 of the ordered rows per table, sums of every `*_minor` column, constraints, triggers, functions, indexes, `_prisma_migrations`, and table/routine/schema grants;
5. checks rights on the copy: `ob_app` cannot run DDL or delete audit rows, `ob_worker` cannot read identity tables, `ob_app` can read orders;
6. drops the drill database (`--keep` only for the upgrade rehearsal, §4) and prints a JSON report.

Two comparisons are normalized, on purpose: constraint definitions are compared without parentheses and whitespace (PostgreSQL re-prints a restored `CHECK (a AND b AND c)` with different grouping), and grants are compared as effective rights (`acldefault` for objects that carry no explicit ACL, as `_prisma_migrations` does after a restore). A real change is still caught: on a kept copy, a changed CHECK bound, a revoked grant and an edited row were each reported (then the copy was dropped). Unit tests: `scripts/backup-crypto.test.mjs` (5) and `scripts/db-snapshot.test.mjs` (3).

**Evidence (RUN 2026-11-18, local Docker, Node v24.19.0, Docker 29.9.2, PostgreSQL 18.6, fictional data only; keys generated in the shell for the run and never stored, so the left-over files in the git-ignored `backups/` cannot be decrypted).**

| | Dev database (`orderbridge_dev`, on `0ed73eb`) | Test database at volume (`orderbridge_test` after the M3/M7 scale fixture, `0ed73eb` + uncommitted slice 10–12 work) |
|---|---|---|
| Backup | 594 ms; 260,644 bytes | 1,659 ms; 13,575,629 bytes |
| Tamper check | one flipped byte → "unable to authenticate data", exit 1, no database created | (covered by the dev run and the unit tests) |
| Covered | 52 tables, 31 rows, 24 money columns, 691 constraints, 31 triggers, 23 functions, 176 indexes, 15 migrations, 2,136 / 25 / 5 grants | 54 tables, **369,491 rows**, 24 money columns, 705 constraints, 31 triggers, 24 functions, 178 indexes, 16 migrations, 2,176 / 27 / 5 grants |
| Differences | 0 | 0 |
| Rights after restore | all as expected | all as expected |
| Authenticate + restore | 1,336 ms (create DB 404, compare 409) | 3,254 ms (create DB 564, compare 1,832) |
| Result | PASS; then the upgrade rehearsal (§4) | PASS; drill database dropped |

**RPO / RTO.** Measured locally only: a restore of ~370,000 rows took about 3 s plus the time to fetch the file. That is far inside the 4 h RTO hypothesis, but it says nothing about a hosted database, network transfer, DNS or application switch-over. RPO depends on how often backups run: **no schedule is built** (no hosted environment exists; a cron or host snapshot is a hosting task), so the 24 h RPO is not met by anything running today. NFR-009 stays **PARTIAL**; SEC-031 (encrypted backups, isolated restore) is **TESTED** locally. Off-site copy, key escrow (two people can reach the key) and backup retention are hosting decisions for M8 or later.

## 7. Observability

- JSON logs (pino or equivalent chosen in M1) to stdout; host log retention ≥ 14 days in staging.
- Health: `/health/live` (process), `/health/ready` (DB reachable, migrations at expected version, worker heartbeat < 2 min).
- Metrics (M7): request rate/errors/duration per route, job queue depth/age, dead jobs, webhook verification failures, login failures.
- Alerts (M7, staging/demo): readiness failing 5 min; dead jobs > 0 new; webhook signature failures spike; backup job failure.

## 8. Demo operations (M8)

**As built (M8, DR-058 default applied).** The demo is **local and reproducible** (decision E-1); no host is chosen (DR-018), so there is no scheduled reset and no public URL.

```text
npm run build          # once per code change
npm run demo:reset     # drop + recreate orderbridge_demo, migrate, seed (≈15 s)
npm run demo:start     # http://localhost:4173, demo mode on, worker in process
```

- **Isolation.** `demo:reset` touches only a database whose name ends in `_demo` (anything else is refused before a command runs), and refuses while anything is connected to it (stop `demo:start` first, so a running worker cannot pick up the seed's jobs). It recreates the database with the init script's grants and applies the committed migrations as `ob_migrator`.
- **Secrets.** Demo-only values (session secret, integration key, the shared password of the five role accounts) are generated once into `.demo/demo.env` (git-ignored, mode 0600) and kept across resets. The repository `.env` gives only the database server location.
- **Seed.** `apps/api/prisma-seed/demo-seed.ts` drives the real API in-process: sign-up, verification and invitations for `owner|ops|support|finance|viewer@demo.orderbridge.test`; 21 manual orders across every commercial state; 13 shipments fed by one carrier-event CSV import (including an unmapped code); issues in every workflow state (rule-raised and manual, with a snooze and an escalation); five returns (requested, approved, refund decision, exchange closed, rejected); a finalized COD statement (finance imports, owner approves) and a draft one with matched, short, unmatched and not-delivered lines; a simulated WooCommerce store on a `.example` host reached only through an injected network during seeding (backfill of three orders, one signed update, its duplicate, and a bad signature that is refused). It ends by marking every workspace `is_demo`.
- **Guards at run time (FR-053, SEC-028).** API and worker refuse to start when any workspace has `is_demo = false`. Mail goes to a log line naming only the message kind. The storefront network refuses every lookup and request; the worker runs without store access. The routes in DR-058 answer 403 `DEMO_RESTRICTED`.
- **Not done (hosting-dependent).** A daily reset, stricter abuse limits than the defaults and a public deployment wait for a host (DR-018) and the owner's approval.

## 9. Incident basics (pilot prerequisite)

Runbook (M7): detection → triage severity → contain (disable integration, revoke sessions, rotate secrets) → preserve evidence (logs, audit) → notify owner → legal notification steps **per counsel guidance** (DR-014; secondary source mentions 72 h to the regulator, RL-14) → post-incident review.

### 9.1 Incident runbook (M7 slice 10, SEC-037)

Status: **written, not exercised** (no tabletop or live incident has run). It assumes the single-operator pilot set-up; a hosted environment adds its own access and alerting steps.

| Step | Action | Evidence kept |
|---|---|---|
| 1. Detect | Sources: readiness failing, dead jobs, rejected webhook deliveries (signature failures answered 401), sign-in lock-outs (`auth_throttle` rows with `locked_until` set), a user report | time first seen, source |
| 2. Triage | **SEV-1**: suspected cross-workspace exposure, leaked secret or credential, wrong money figures finalized. **SEV-2**: integration or worker down, imports failing. **SEV-3**: degraded, workaround exists | severity and who decided |
| 3. Contain | Leaked WooCommerce secret: rotate it on the integration page (dual-secret grace window) or disconnect the integration. Suspected account takeover: password reset revokes all of that user's sessions; the OWNER removes the membership if needed. Leaked `SESSION_SECRET`, `INTEGRATION_ENCRYPTION_KEY` or a database password: rotate per §2 and restart. Wrong financial data: stop finalizing (FINANCE pauses approvals); never edit ledger rows by hand | actions with timestamps |
| 4. Preserve | Take an encrypted backup **before** any repair (`npm run db:backup`, §6.2). `audit_events` is append-only (trigger); copy the structured logs for the window | backup file name and manifest |
| 5. Notify | Owner immediately for SEV-1/2. Legal or regulator notification **only as counsel advises** (DR-014); the 72 h figure (RL-14) is an unverified secondary source, not advice | who was told, when |
| 6. Recover | Forward fix, or restore into a **new** database (§5, §6.2) and switch only with owner approval | drill/restore report |
| 7. Review | Within 5 working days: timeline, root cause, regression test added, risk register updated | review note in `docs/` |

### 9.2 Break-glass access (SEC-030; M7 decision E-2 default)

There is no super-admin inside the product. Operators reach data only through named database logins outside the app, and only for these cases:

- a user lost their authenticator **and** has no recovery code left (E-2 default: no in-app MFA reset in the MVP);
- a targeted repair after an incident (§9.1 step 6);
- a deletion or export request the product cannot serve, handled as counsel advises.

Procedure:

1. Open a ticket that states the request, who asked and how their identity was confirmed out of band (for a lost authenticator: the workspace OWNER confirms, through a second channel).
2. Get the owner's written approval on the ticket.
3. Take an encrypted backup (`npm run db:backup`).
4. Run the reviewed SQL as a named operator login, in one transaction. For a lost authenticator: [`scripts/sql/break-glass-mfa-reset.sql`](../scripts/sql/break-glass-mfa-reset.sql) (`-v user_id=… -v ticket=…`). It disables the factor, revokes unused recovery codes and all of that user's sessions, and writes an `ops.break_glass_mfa_reset` audit row with the ticket id and the database login. **Tested:** `m7-break-glass.int.test.ts` (2 tests) runs this file as `ob_migrator`.
5. Record the outcome on the ticket; the user signs in with their password and enrols a new factor where the workspace requires one.

Production still needs named per-operator database accounts (not the shared `postgres` superuser), MFA on the hosting console and access logging at the host. These are host set-up tasks and **not built** here; SEC-030 stays PARTIAL until a hosted environment exists.

### 9.3 Privacy governance note (SEC-037)

This is an engineering summary, **not legal advice and not a legal review**. Real customer data stays prohibited until counsel has reviewed the processing (DR-014) and the legal release gates pass.

| Topic | Current state |
|---|---|
| Personal data held | Staff: email, display name, password hash (Argon2id), MFA secret (encrypted), session records, hashed IPs in audit rows. End customers of a merchant: name, phone, email, delivery address, order lines, payment method and COD amounts |
| Purpose | Running the merchant's order, delivery-exception, return and COD workflows (the merchant is the party that decides why the data is processed; OrderBridge processes it for them) |
| Minimization and display | Phones and addresses are masked by default; reveal is permission-checked, audited and rate-limited (SEC-029) |
| Retention | Daily worker sweep (M7 slice 5, NFR-011, [06 §4.6.2](06_DATABASE_ERD.md)): expired or revoked sessions after 30 days, audit rows after 24 months, webhook payloads redacted and committed or discarded import files emptied after their cut-off, idle throttle rows (slice 9). Cut-offs are proposed defaults (DR-021) awaiting counsel |
| Requests from individuals | No self-service export or erasure in the MVP; handled through §9.2 with counsel's guidance |
| Breach handling | §9.1; notification timing per counsel only |
| Sub-processors | None in the local demo. A hosted pilot adds the host, email provider and backup storage: list them before any real data |
| Backups | Encrypted (§6.2); the key is held outside the backup and outside the database |
| Logs | Customer names, phones, addresses and secrets are kept out of logs (T-040, R-058) |

Open before a real pilot: counsel review of the Egyptian Personal Data Protection Law (Law 151/2020) obligations, a data processing agreement template for merchants, the final retention periods and the incident notification plan.
