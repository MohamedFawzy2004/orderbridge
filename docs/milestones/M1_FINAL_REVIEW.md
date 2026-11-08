# M1 Final Review

| Field | Value |
|---|---|
| Date / time | 2026-11-08, 09:00–09:35 UTC (11:00–11:35 Africa/Cairo) |
| Reviewer | Claude Code (Opus 5.5), **the same agent that implemented M1. This is a self-review, not an independent review.** No second person or separate reviewer agent took part |
| Git branch / SHA reviewed | `m1-foundation` at `168bd90` (M1 commit `b6cd43a` + tooling commit). Review fixes are **uncommitted** on top (§6) |
| Machine | Intel Core i7-13650HX, 16 GB, Windows 11 Home 10.0.26300; Node.js 24.19.0; npm 11.17.0; Docker 29.9.2; PostgreSQL 18.6 (`postgres:18.6-alpine`); Microsoft Edge 157 (Chromium 157.0.4341.42) via Playwright 1.64.1 `channel: msedge` |
| Read | `CLAUDE.md`; `prompts/06` M1 block (deliverables + acceptance tests); `docs/milestones/M1_REPORT.md`; `docs/02` §5 permission matrix; `docs/07`; `docs/09` §8; `docs/11` §6; `docs/design/DESIGN_SYSTEM.md` header; ADR-0009 |
| Inspected (source) | All of `apps/api/src` security paths: `http/pipeline.ts`, `app.ts`, `config.ts` (strict-env rules), `modules/identity/{sessions,service,signed-token,passwords,routes}.ts`, `modules/workspaces/{service,routes}.ts`, `modules/audit/service.ts`; `packages/contracts/src/permissions.ts`; migration SQL (constraints, triggers, grants); web `api/client.ts`, `auth/session.tsx`, `auth/SessionExpiryWarning.tsx`; `Dockerfile`, `docker-compose.yml`, `.github/workflows/ci.yml`; test harnesses. Not line-by-line: the remaining web pages (`pages/*.tsx`, ~1,450 lines) and `.agents/`/`.claude/` third-party skill files |

## 1. Summary

| Severity | Found | Fixed in this review | Open |
|---|---:|---:|---:|
| Critical | 0 | 0 | 0 |
| High | 1 | 1 (F-01) | 0 |
| Medium | 6 | 0 | 6 (owner decisions, approvals or pre-staging work) |
| Low / Info | 8 | 1 (F-10) | 7 |

**F-01 (High, fixed):** the session-expiry warning re-checked the session with a request that counted as activity, so the 12-hour idle limit (DR-017, SEC-002) never applied to a browser tab left open. Fixed with a non-extending `peek` read; proven by tests that fail on the old code and pass on the new.

**Recommendation for M2: CONDITIONAL GO** (§9). All seven `prompts/06` acceptance tests pass locally on real PostgreSQL and a real browser. The conditions are owner actions that this review is not allowed to take: commit and push (so GitHub CI runs for the first time), and decide O-1 (SEC-005 vs FR-006).

## 2. Acceptance criteria (`prompts/06`, M1)

| # | Criterion | Result | Evidence (this review) |
|---|---|---|---|
| 1 | Fresh checkout on a clean machine installs, builds and starts the dev environment by documented commands | **PASS** (with limitation) | `git clone` of `m1-foundation` into an empty folder → `npm ci` (571 packages, exit 0, 1 m 20 s) → `npm run build` → `npm run typecheck` → `npm run test:unit` (84 passed). Then the README flow in the clone: `npm run setup:env` → `npm run db:up` → `npm run db:migrate` → `npm run db:seed` → `npm run dev`; web app 200 on :5173, seed OWNER and VIEWER signed in through the Vite proxy. **Limitation:** same Windows machine with a warm npm cache and Docker already installed — not a different clean machine. Compose was run under a separate project name and port (55436) so the existing dev database was not touched |
| 2 | Valid owner signs in and signs out; expired/revoked session cannot access a protected endpoint | **PASS** | Integration (real PostgreSQL): idle 12 h, absolute 7 d, logout replay → 401, revoke one / all, **peek does not extend idle (new)**. E2E: register → verify → sign in → create workspace → sign out → reload protected page → `/sign-in`, `/auth/session` → 401. Docker image (clean clone build): login 200 → logout 200 → session 401 |
| 3 | All five roles have a documented route matrix; negative tests fail on unauthorized access | **PASS** | `access.int.test.ts`: 23-route inventory + every workspace route × 5 roles. **Mutation check (this review):** removing the permission check in `pipeline.ts` → 1 of 6 access tests fails; restored. Dev smoke: VIEWER → 403 on members and audit; OWNER → 200 |
| 4 | Workspace A user cannot access known Workspace B ID for any protected M1 record or invite/session | **PASS** | `access.int.test.ts` (T-034): known foreign id = random id = same 404; cross-workspace member/invitation actions 404; another user's session id → 404 (`auth.int.test.ts`). **Mutation check:** removing the `workspaceId` filter from `findActiveMembership` → 1 of 6 access tests fails; restored |
| 5 | Credential, CSRF, rate-limit and bad-payload errors are safe and observable | **PASS** | `security.int.test.ts`, `auth.int.test.ts`. Docker image: wrong password 401; logout without CSRF 403; evil Origin 403; malformed JSON → `400 application/problem+json` with `instance` request id, no stack; 0 container log lines containing the test email or password |
| 6 | Keyboard-only login, focus and 360 px layout are usable | **PASS** | E2E: keyboard-only sign-in, focused neutral error, visible focus ring; 360 px no overflow, 44 px targets. **New:** no page-level overflow and correct navigation pattern at 320, 390, 640, 768, 1024, 1440, 1920 px on Team, Settings, Audit |
| 7 | Migration from empty DB works; restore procedure documented as NOT RUN if not tested | **PASS** (migration and restore both run) | Empty DB: CI replay on a throwaway container (0 tables → 1 migration applied). **Restore drill run in this review** (§4.7): all counts match |

Reviewer-added checks:

| Check | Result | Evidence |
|---|---|---|
| GitHub Actions CI on GitHub | **BLOCKED** | Branch not pushed; pushing needs owner approval (CLAUDE.md §12). The `database` job was replayed locally instead (§4.4) |
| Playwright with its bundled Chromium | **NOT TESTED** | Browser build not downloaded (needs approval). All browser evidence is Edge 157 (Chromium engine) |
| Manual screen-reader sample, RTL rendering, real touch device, real 200 %/400 % browser zoom | **NOT TESTED** | Zoom approximated by the equivalent CSS widths (640/320 px), which is how WCAG 1.4.10 defines reflow but is not the same as browser text zoom |
| Performance benchmarks | **NOT TESTED** | Not in M1 scope |

## 3. Verification areas requested

| # | Area | Result | Notes |
|---|---|---|---|
| 1 | Frontend and backend builds | PASS | Repo and fresh clone; Vite warns about one 609 kB chunk (open, R-025) |
| 2 | PostgreSQL connection and migrations | PASS | `/health/ready` OK against real DB; migrate on empty DB in 3 separate throwaway containers; second run no-op |
| 3 | Login and logout | PASS | Integration, E2E, Docker image, dev environment |
| 4 | Session expiration and revocation | PASS after fix | F-01 fixed; server-side expiry and revocation were already correct |
| 5 | Role-based authorization | PASS | Matrix test + mutation check; audit scope per role verified in code (`audit/service.ts`: OPS → operations, FINANCE → financial, SUPPORT → own actions) |
| 6 | Cross-workspace access denial | PASS | Same 404 for foreign and random ids; mutation check |
| 7 | API input validation and error handling | PASS | Strict Zod (unknown field → 422, new strict query on `/auth/session`), 400/413/415/422 problem+json |
| 8 | Responsive application shell | PASS (automated widths) | 320–1920 px E2E; Audit-log columns on phones still scroll inside a labelled region (UI audit P2-2, open) |
| 9 | Unit, integration, E2E tests | PASS | Counts in §4 |
| 10 | CI and Docker configuration | PASS locally / CI BLOCKED on GitHub | Docker image built from clean clone, non-root, healthy; CI `database` job replayed locally |

## 4. Commands executed and results

### 4.1 Fresh clone (scratch folder, committed code `168bd90`)
| Command | Result |
|---|---|
| `git clone --branch m1-foundation <repo> ob` | OK |
| `npm ci --no-audit --no-fund` | exit 0; 571 packages; 1 m 20 s |
| `npm run build` | exit 0; 12.5 s; chunk-size warning |
| `npm run typecheck` | exit 0 |
| `npm run test:unit` | exit 0; scripts 4/4, contracts 5/5, API 40/40, web 35/35 = **84 passed, 0 failed, 0 skipped** |

### 4.2 Repository gates before fixes (committed code)
| Command | Exit | Counts |
|---|---:|---|
| `npm run format:check` | 0 | — |
| `npm run lint` | 0 | `--max-warnings=0` |
| `npm run typecheck` | 0 | — |
| `npm run test:unit` | 0 | 84 passed / 0 failed / 0 skipped |
| `npm run test:integration` | 0 | 4 files, **48 passed** / 0 failed / 0 skipped (real PostgreSQL `orderbridge_test`, role `ob_app`) |
| `npm run security:secrets` | 0 | 276 files, no findings |
| `npm run security:deps-reviewed` | 0 | 51 direct dependencies |
| `npm run security:audit` | 0 | 0 high/critical; 10 moderate (one dev-only advisory via ESLint); `npm audit --omit=dev`: 0 |
| `npm run openapi:check` | 0 | 21 paths / 23 operations |
| `npm run build` | 0 | — |
| `E2E_CHANNEL=msedge npx playwright test` | 0 | **8 passed, 1 skipped** (opt-in screenshot capture) |

### 4.3 Defect reproduction (F-01)
| Command | Result |
|---|---|
| New test `a peek read does not count as activity…` on the old code | **FAILED** as expected: idle expiry moved from `21:21:19Z` to `09:19:19Z` next day after one re-check |
| New web tests (warning uses peek; extended elsewhere → no dialog) on the old component | **2 FAILED** as expected; pass on the fixed component |

### 4.4 CI `database` job replayed locally (fresh clone, `CI=true`, no `.env`)
Same steps as `.github/workflows/ci.yml`: throwaway `postgres:18.6-alpine` with the repository init script and generated passwords → `npm run db:migrate` → `npm run test:integration` → `npm run test:e2e`. Deviations: port 55434 instead of 55432 (the dev DB uses 55432); `E2E_CHANNEL=msedge` instead of `playwright install chromium`.

| Step | Result |
|---|---|
| Tables before migration | 0 |
| `npm run db:migrate` | exit 0, 1 migration applied |
| `npm run test:integration` | exit 0, **48 passed** |
| `npm run test:e2e` (build + Playwright) | exit 0, **8 passed, 1 skipped** |
| Container removed | yes |

The `static` job's commands (format, lint, typecheck, unit, secrets, deps, audit, openapi, build) are the same as §4.2. **This is not a GitHub run**: runner image, `actions/*` versions and secret masking were not exercised.

### 4.5 Docker image (built from the fresh clone)
| Step | Result |
|---|---|
| `docker build -t ob-review:m1 .` | exit 0, 2 m 5 s; image 877 MB; `USER node` |
| Run against a throwaway PostgreSQL (migrated by `ob_migrator`) | health `healthy`; `id -u` → 1000; `/health/live` and `/health/ready` → `{"status":"ok"}`; `/sign-in` → 200 with CSP header |
| Register / wrong password / login / session / logout without CSRF / logout with evil Origin / logout / session | 202 / 401 / 200 / 200 / 403 / 403 / 200 / 401 |
| Malformed JSON | 400 problem+json with request id, no stack |
| Container log lines containing the test email or password | 0 |
| Cleanup | containers, network and image removed |

(First attempt failed because Git Bash rewrote `/tmp/…` container paths into Windows paths; rerun with `MSYS_NO_PATHCONV=1`. A test-harness problem, not a product defect, but see F-13.)

### 4.6 Mutation checks (files restored with `git checkout`, verified unchanged)
| Mutation | `access.int.test.ts` result |
|---|---|
| Remove `canReach` permission check in `http/pipeline.ts` | 1 failed / 5 passed → detected |
| Remove `workspaceId` from `findActiveMembership` | 1 failed / 5 passed → detected |

### 4.7 Restore drill (docs/11 §6.1, isolated)
`pg_dump -Fc orderbridge_test` from the dev container (read only, 37,149 bytes, fictional test data) → new throwaway PostgreSQL 18.6 container with the repo init script → `CREATE DATABASE orderbridge_restore_check OWNER ob_migrator` → `pg_restore --no-owner --role=ob_migrator` (exit 0).

| Object | Source | Restored |
|---|---:|---:|
| users / sessions / password_resets | 11 / 11 / 0 | 11 / 11 / 0 |
| workspaces / memberships / invitations | 7 / 11 / 5 | 7 / 11 / 5 |
| audit_events / idempotency_keys / _prisma_migrations | 49 / 12 / 1 | 49 / 12 / 1 |
| triggers / CHECK constraints / indexes | 2 / 14 / 22 | 2 / 14 / 22 |

After restore, `ob_app`: `DELETE FROM audit_events` → permission denied; `CREATE TABLE` → permission denied. Container removed; the dump stayed in the session scratch folder, outside the repository. Not covered: encrypted backups, timed RPO/RTO (NFR-009, SEC-031 — M7).

### 4.8 Regression after fixes (working tree)
| Command | Exit | Counts |
|---|---:|---|
| `format:check`, `lint`, `typecheck`, `security:secrets`, `security:deps-reviewed`, `security:audit`, `openapi:check`, `build` | 0 each | OpenAPI regenerated (21 paths / 23 operations; `/auth/session` gained the `peek` query parameter) |
| `npm run test:unit` | 0 | scripts 4, contracts 5, API 40, web **37** = **86 passed** / 0 failed / 0 skipped |
| `npm run test:integration` | 0 | **50 passed** / 0 failed / 0 skipped |
| `E2E_CHANNEL=msedge npx playwright test` | 0 | **9 passed, 1 skipped** (new width test included) |

## 5. Findings

### High

**F-01 — Session-expiry warning kept unattended sessions alive (FIXED)**
- Where: `apps/web/src/auth/SessionExpiryWarning.tsx` with `resolveSession` in `apps/api/src/modules/identity/sessions.ts`.
- What: 2 minutes before the idle limit the warning called `refresh()` → `GET /auth/session`, which updates `last_seen_at`. The idle limit moved 12 h forward without any user action, the dialog never appeared, and an open tab stayed signed in until the 7-day absolute limit. Defeats DR-017 / SEC-002 idle timeout. Also caused the M1 report's O-8 edge case.
- Fix: `GET /auth/session?peek=true` reads without counting as activity (strict query schema; any other value → 422). The warning re-checks with peek and shows only when the server confirms the same idle expiry; "Stay signed in" or dismissing (Escape) uses the normal read, which extends. Docs updated: `docs/07` row, `docs/09` §8 row, OpenAPI.
- Tests: 2 integration (`auth.int.test.ts`), 2 web unit (`shell.test.tsx`); all fail on the old code (§4.3).
- Residual: the warning compares server timestamps with the browser clock. With large clock skew it can show early or late; the server still enforces the limit.

### Medium (open)

| ID | Finding | Status / owner |
|---|---|---|
| F-02 | **Skill usage did not fully follow the M1 instruction.** From the session transcript: Impeccable `audit` was run on the M1 UI (2026-11-08 08:35 UTC; report `M1_UI_AUDIT.md`). UI UX Pro Max was **not re-invoked during M1**: its last searches ran at M0 (2026-11-07 22:07 UTC); M1 implemented the owner-approved `DESIGN_SYSTEM.md` that came from them. The engineering skills (`agent-skills:*`) were **not invoked during M1** at all; they were only loaded once as a smoke test before M0. Practices they describe (tests first for bugs, small slices) were partly followed, but not through the skills. This review also did not invoke a skill | Process deviation; cannot be fixed retroactively. Recommend invoking the named skills explicitly in M2 and recording them in the report |
| F-03 | GitHub Actions has never run (branch not pushed) | **BLOCKED** on owner push approval. Local replay passed (§4.4) |
| F-04 | O-1: SEC-005 (revoke sessions on removal) conflicts with FR-006 (re-authorize per request). Implemented per FR-006: removed member gets 404 immediately; their sessions remain for other workspaces | Owner decision |
| F-05 | Browser evidence is Edge 157 only; Playwright's bundled Chromium not installed (O-4) | Owner approval to download, or accept CI as the Chromium run |
| F-06 | Pre-staging security work still open from the M1 report: request timeouts not configured (SEC-004), in-memory login throttle (R-023), CSP `'unsafe-inline'` styles, 500 after user row if email write fails (O-7) | Before any staging deployment |
| F-07 | UI audit P2 items still open: raw audit event codes, Audit-log columns off-screen on phones (scroll region), 36 px controls on touch, single 609 kB bundle | Before or early in M2 (R-024, R-025) |

### Low / Info

| ID | Finding | Status |
|---|---|---|
| F-08 | `POST /invitations/preview` and `/invitations/accept` require a session but use Origin-only CSRF (`csrf: 'origin-only'`). docs/07 allows Origin-only for **pre-session** endpoints. Origin allowlist + `SameSite=Lax` still block cross-site posts; DR-024 email match limits impact | Open: switch to token mode or document the exception |
| F-09 | GitHub Actions referenced by tag, not commit SHA (O-9) | Open |
| F-10 | docs/11 §6.1 said "4 triggers"; the database has 2 triggers (4 rows in `information_schema.triggers`, one per event) | **Fixed** in docs/11 |
| F-11 | Runtime image is 877 MB | Open (optimize in M7) |
| F-12 | `scripts/dev.mjs` and `apps/api/scripts/migrate.mjs` use `shell: true` on Windows → Node `DEP0190` warning. Arguments are fixed strings, no injection path | Open (cosmetic) |
| F-13 | An invalid `DEV_MAIL_DIR` crashes the API at startup with a raw `EACCES` stack trace instead of a config validation message | Open |
| F-14 | Screenshot evidence (`m1-screenshots/`, captured on `b2617c8` + dirty tree) predates the commits; layouts are unchanged by this review's fixes; the expiry dialog has no screenshot | Open (recapture with the next UI change) |
| F-15 | Self-review limitation: the reviewer wrote the code. Areas read only lightly: web pages other than auth/session/shell, third-party skill files | Recommend an independent human or separate-agent review before a real pilot |

## 6. Changes made in this review (uncommitted)

| File | Change |
|---|---|
| `packages/contracts/src/auth.ts` | `SessionQuerySchema` (`peek=true`, strict) |
| `apps/api/src/modules/identity/sessions.ts` | `resolveSession(..., { touch })` |
| `apps/api/src/app.ts` | Session loader skips the activity update for `GET /auth/session?peek=true` |
| `apps/api/src/modules/identity/routes.ts` | Query schema on `GET /auth/session` |
| `apps/web/src/auth/session.tsx` | `fetchSession({ peek })`, `peek()` in session context |
| `apps/web/src/auth/SessionExpiryWarning.tsx` | Peek-based re-check, confirmation by idle expiry, Escape = stay |
| `apps/api/test/integration/auth.int.test.ts` | +2 tests |
| `apps/web/src/shell.test.tsx` | +2 tests |
| `e2e/auth.e2e.ts` | +1 test: shell at 320–1920 px |
| `docs/api/openapi.json` | Regenerated |
| `docs/07_API_CONTRACTS.md`, `docs/09_SECURITY_THREAT_MODEL.md`, `docs/11_DEPLOYMENT.md`, `docs/milestones/M1_REPORT.md` | F-01 contract and threat rows; restore drill evidence; trigger wording; superseded-in-part note |

No M2 feature was added. No deployment, push, merge, provider account, paid service or credential change. Throwaway containers, network, volume and image created by this review were removed; the existing dev database container was only read (`pg_dump`). Processes started by the review (clone dev server) were stopped by matching their command line to the clone path.

## 7. Real versus mocked

| Evidence | Real or substitute |
|---|---|
| Integration tests | **Real** PostgreSQL 18.6, real constraints, triggers and role grants. Mailer is an in-memory test double; clock is injected |
| E2E | **Real** built API + SPA on one origin, real PostgreSQL, real browser (Edge). Email = dev-file transport read from disk, **not** a real mail provider |
| Web unit tests | `fetch` mocked; they prove client request patterns, not server behaviour |
| Docker | Real image and container against real PostgreSQL, on this machine only |
| CI | **Local replay**, not GitHub |
| Email delivery, MFA, external providers | **None exist in M1**; nothing here claims they work |

## 8. Traceability and risk

- `docs/REQUIREMENTS_TRACEABILITY.csv`: no status changes needed. SEC-002 stays TESTED (now with peek tests). NFR-006 stays PARTIAL (no real browser zoom or devices). NFR-009 and SEC-031 stay PLANNED for M7 (the local drill does not cover encryption or RPO/RTO).
- `docs/12_RISK_REGISTER.md`: no new risk. F-01 was a defect, fixed and tested.

## 9. GO / NO-GO for M2

**CONDITIONAL GO.**

Evidence for GO:
- All 7 acceptance tests pass with real PostgreSQL and a real browser.
- Fresh clone installs, builds and runs the documented dev flow.
- The CI database job passes when replayed locally.
- The Docker image works from a clean build.
- Restore drill matches.
- The only High finding is fixed and regression-tested: 86 unit, 50 integration and 9 E2E tests pass, 1 skipped by design.

Conditions (owner):
1. Review and commit this review's changes, then push `m1-foundation` so GitHub CI runs; the first green run closes F-03.
2. Decide O-1 / F-04 (session revocation on removal) before M2 adds more workspace-scoped data.
3. Either approve the Playwright Chromium download or accept CI as the Chromium evidence (F-05).
4. Schedule F-06 (timeouts, durable throttle, CSP, email outbox) before any staging deployment. It does not block local M2 work.
5. In M2, invoke the named design and engineering skills explicitly and record their use (F-02).

**NO-GO triggers:** a red first GitHub CI run, or an owner decision on O-1 that changes session handling before it is implemented.

M2 has not been started. This review stops here.
