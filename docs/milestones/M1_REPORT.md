# Milestone M1 — Foundation

> **Superseded in part by [M1_FINAL_REVIEW.md](M1_FINAL_REVIEW.md)** (2026-11-08): one High finding fixed (F-01, session idle limit), restore drill run, CI database job replayed locally. Figures below are as of the original report.

- **Date/time and timezone:** 2026-11-08, 10:40 Africa/Cairo (UTC+2)
- **Owner / implementer:** Product owner (repository owner) / Claude Code (Opus 5.5)
- **Git branch / exact commit SHA:** `m1-foundation`, based on `b2617c8cdf556e3caf0398cfb14dd429dddffe6c` (M0 baseline). **All M1 work is uncommitted** in the working tree; nothing pushed.
- **Machine / OS / Node / npm / database / browser:** Intel Core i7-13650HX, 16 GB RAM, Windows 11 Home 10.0.26300; Node.js 24.19.0; npm 11.17.0; Docker 29.9.2; PostgreSQL 18.6 (`postgres:18.6-alpine`); Microsoft Edge 157.0.4341.42 (Chromium) driven by Playwright 1.64.1 with `channel: msedge`
- **Approved scope:** M0 baseline approved 2026-11-08 (docs/17 §4 M1, `prompts/06` M1 acceptance criteria)
- **Status:** **TESTED locally.** The GitHub Actions workflow is written but **NOT RUN** (nothing pushed). Backup restore **NOT RUN**. Owner review pending. M2 not started.

## Acceptance criteria (prompts/06, M1)

| Criterion | Evidence | Result |
|---|---|---|
| A fresh checkout installs, builds and starts with the documented commands | `docker compose build app` ran `npm ci` from the lockfile and the full build in a clean container; the container started healthy, served the SPA and reached the database. Locally: `npm ci`, `npm run build`, `npm run dev` per README. Not yet tried from a `git clone` because M1 is uncommitted | PASS (clean-container evidence; clone check after commit) |
| An owner can sign in and out; an expired or revoked session is refused | Integration: idle expiry (12 h), absolute expiry (7 d), logout cookie replay → 401, revoke one / revoke all. E2E: register → verify via mailbox → sign in → create workspace → sign out → reload protected page → sign-in page, `/auth/session` → 401 | PASS |
| Route matrix for all 5 roles, with negative tests | `access.int.test.ts`: 23-route inventory (fails on any unlisted route) and every workspace route × 5 roles, 403 exactly where the matrix says no; mutation check: removing the permission check makes the matrix test fail | PASS |
| Workspace A cannot access a known Workspace B id | `access.int.test.ts` (T-034): known foreign id and random id return the same 404; cross-workspace member and invitation actions → 404; `workspaceId` in a body → 422 | PASS |
| Credential, CSRF, rate-limit and bad-payload errors are safe and observable | Identical response for wrong password vs unknown email; lockout 429 + `Retry-After` + audit row; CSRF missing/wrong/evil origin → 403; auth rate limit → 429; 400/413/415/422 as `application/problem+json` with `instance` request id and no stack trace; log redaction test | PASS |
| Keyboard-only login, focus handling and a 360 px layout work | E2E: keyboard-only sign-in; error alert receives focus; visible focus ring; at 360 px no page overflow, 44 px bottom-nav targets, member actions in view, header text truncates | PASS |
| Migration from an empty database works | Throwaway PostgreSQL 18.6 container + repository init script: 0 tables before; `npm run db:migrate` applied 1 migration (9 tables incl. `_prisma_migrations`, 4 triggers, 14 CHECK constraints); second run "No pending migrations"; `ob_app` cannot run DDL or delete audit rows. CI repeats it on every run | PASS |
| Restore procedure documented, marked NOT RUN if not tested | [docs/11 §6.1](../11_DEPLOYMENT.md) | Documented; NOT RUN at report time. **Run later in the [M1 final review](M1_FINAL_REVIEW.md) §4.7 (isolated container): PASS** |

## Implemented requirements

Statuses are also in [REQUIREMENTS_TRACEABILITY.csv](../REQUIREMENTS_TRACEABILITY.csv) (40 M1 rows updated).

| Requirement ID | Acceptance criteria (short) | Paths | Test evidence | Status |
|---|---|---|---|---|
| FR-001, SEC-001, SEC-003 | Email + password sign-in, Argon2id, throttle and lockout | `apps/api/src/modules/identity/` | `auth.int.test.ts`, `identity.test.ts`, E2E | TESTED |
| FR-002, SEC-002 | Sign-out, session lifetime, revocation | `identity/sessions.ts`, `layout/AppShell.tsx` | `auth.int.test.ts`, E2E | TESTED |
| FR-003, SEC-033 | Single-use password reset; sessions revoked | `identity/service.ts`, `pages/auth.tsx` | `auth.int.test.ts` | TESTED |
| FR-004, FR-005 | Create workspace as OWNER; invite with role and 7-day expiry | `modules/workspaces/`, `pages/onboarding.tsx`, `pages/workspace.tsx` | `members.int.test.ts`, E2E | TESTED |
| FR-006 | Role change / removal; last-owner guard (409, DB trigger) | `workspaces/service.ts`, migration trigger | `members.int.test.ts` (incl. concurrent demotions) | TESTED (see open item O-1) |
| FR-007, SEC-007, SEC-008, SEC-034 | Membership → permission per request; no cross-tenant enumeration | `apps/api/src/http/`, `packages/contracts` (permission matrix) | `access.int.test.ts` | TESTED |
| FR-008, SEC-021, NFR-015 | Append-only audit log and viewer | `modules/audit/`, migration grants + trigger, `pages/workspace.tsx` | `security.int.test.ts`, axe on Audit page | TESTED |
| FR-009 | Workspace settings: timezone (Africa/Cairo default), fixed EGP | `workspaces/`, Settings page | `members.int.test.ts`, axe | PARTIAL: business hours / SLA deferred to M3 |
| SEC-006, SEC-011, SEC-012, SEC-013 | CSRF + Origin, strict schemas, no raw HTML, headers/CSP | `http/`, `eslint.config.mjs` | `security.int.test.ts`, `lint-boundaries.test.ts` | TESTED |
| SEC-004 | Rate limits, body caps, timeouts | `app.ts` | `security.int.test.ts` | PARTIAL: request timeouts are Node defaults |
| SEC-005 | Revoke sessions on reset and removal | `identity/`, `workspaces/` | `auth.int.test.ts` | PARTIAL: removal does not revoke sessions (O-1) |
| SEC-019, SEC-025 | Secrets out of Git; supply-chain controls | `scripts/`, `.npmrc`, `docs/dependencies/` | `scan-secrets.test.mjs`, deps check incl. negative check | TESTED |
| SEC-020, NFR-008 | Redacted structured logs; health endpoints | `infra/logger.ts`, `/health/live`, `/health/ready` | `security.int.test.ts` | TESTED |
| SEC-024 | Config validation, safe boot errors | `config.ts` | `config.test.ts` (T-076) | TESTED |
| SEC-027 | API inventory and OpenAPI drift check | `openapi/generate.ts`, `docs/api/openapi.json` | inventory test; `openapi:check` (negative check exits 1) | TESTED |
| SEC-035, NFR-013 | Scoped idempotency keys | `http/idempotency.ts` | `security.int.test.ts` (replay, key reuse 422, missing 422) | TESTED |
| NFR-014 | No lost updates | member `version` + row locks | stale version 409, concurrent demotions | PARTIAL: members only so far |
| NFR-016 | Module boundaries by lint | `eslint.config.mjs` | `lint-boundaries.test.ts` (T-078) | TESTED |
| NFR-005 | WCAG 2.2 AA | `apps/web` | axe on 7 screens, contrast test (T-060), keyboard E2E | PARTIAL: manual screen-reader sample NOT RUN |
| NFR-006 | Responsive 360–1920, 200/400 % zoom | `apps/web` | 360 px E2E, 320 px reflow check, 1440 screenshots | PARTIAL: 390/768/1024/1920 and 200 % not checked |
| NFR-007 | i18n keys, RTL readiness | `src/i18n/`, logical CSS | code review | PARTIAL: RTL rendering NOT RUN |
| NFR-018 | UTC storage, IANA presentation | `timestamptz`, `formatDateTime` | — | PARTIAL: DST test T-071 NOT RUN |
| NFR-020 | Coverage targets on state machines and money | — | — | NOT RUN (no state machines or money in M1) |
| SEC-038 | Transactional email hygiene | dev-file / memory / disabled mailers | — | DEFERRED (no email provider; DR-018) |

ADR-0009 (version baseline) added: [docs/decisions/ADR-0009-version-baseline.md](../decisions/ADR-0009-version-baseline.md).

## UI/screenshots

Captured by `E2E_CHANNEL=msedge E2E_SCREENSHOTS=1 npx playwright test e2e/screenshots.e2e.ts` from the running build, fictional data; metadata in [m1-screenshots/metadata.json](m1-screenshots/metadata.json) (captured 2026-11-08T08:35Z, commit `b2617c8` + uncommitted M1 tree).

| Screen | Viewport | Browser | Real running build? | Screenshot path | A11y finding |
|---|---:|---|---|---|---|
| Sign in (SCR-01) | 1440×900 | Edge 157 | Yes | `m1-screenshots/sign-in-1440.png` | axe: 0 violations |
| Sign in | 360×780 | Edge 157 | Yes | `m1-screenshots/sign-in-360.png` | axe: 0 |
| Team (SCR-19) | 1440×900 | Edge 157 | Yes | `m1-screenshots/team-1440.png` | axe: 0 |
| Team | 360×780 | Edge 157 | Yes | `m1-screenshots/team-360.png` | axe: 0; fixed in M1 (row list, 44 px actions) |
| Audit log (SCR-21) | 1440×900 | Edge 157 | Yes | `m1-screenshots/audit-1440.png` | axe: 0; raw event codes (UI audit P2-1) |
| Planned module (Orders) | 1440×900 | Edge 157 | Yes | `m1-screenshots/planned-orders-1440.png` | — |

Impeccable audit: [M1_UI_AUDIT.md](M1_UI_AUDIT.md). Self-scored 15/20 on its own rubric ("Good"), 0 P0, 0 P1, 4 P2, 2 P3. This is not the project quality score; no project quality score is claimed.

## Database, migrations and security changes

- **Migrations added:** `20261107231541_m1_identity_tenancy` (users, sessions, password_resets, workspaces, memberships, invitations, audit_events, idempotency_keys; grants; last-owner and append-only triggers). First migration, so no backward-compatibility concern. Applied with `prisma migrate deploy` as `ob_migrator` only.
- **Workspaces/roles affected:** OWNER, OPERATIONS_MANAGER, SUPPORT_AGENT, FINANCE, VIEWER; matrix in `packages/contracts` and enforced per route.
- **Threat-model delta and tests:** [docs/09 §8](../09_SECURITY_THREAT_MODEL.md).
- **Secret/PII handling:** `.env` git-ignored and generated locally; CI generates masked throwaway credentials per run; logs redact secrets and pseudonymize IPs; member emails shown to OWNER only; dev mail written to git-ignored folders.
- **Rollback / restore evidence:** procedure in [docs/11 §6.1](../11_DEPLOYMENT.md); restore **NOT RUN**. Rollback of M1 itself = discard the uncommitted branch.

## Actual quality-gate executions

All on the machine above, 2026-11-08 between 10:30 and 10:37 Cairo time, against the local Compose PostgreSQL 18.6 unless stated.

| Command | Environment / DB | Passed | Failed | Skipped | Outcome |
|---|---|---:|---:|---:|---|
| `npm run format:check` | — | all files | 0 | — | PASS |
| `npm run lint` (`--max-warnings=0`) | — | — | 0 | — | PASS |
| `npm run typecheck` | — | — | 0 | — | PASS |
| `npm run test:unit` → scripts (node:test) | — | 4 | 0 | 0 | PASS |
| `npm run test:unit` → contracts (Vitest) | — | 5 | 0 | 0 | PASS |
| `npm run test:unit` → API unit (Vitest) | — | 40 | 0 | 0 | PASS |
| `npm run test:unit` → web unit (Vitest, jsdom) | — | 35 | 0 | 0 | PASS |
| `npm run test:integration` | real PostgreSQL `orderbridge_test`, `ob_app` role | 48 | 0 | 0 | PASS (4 files) |
| `E2E_CHANNEL=msedge npm run test:e2e` | built app on :3100, `orderbridge_test`, Edge 157 | 8 | 0 | 1 | PASS (skipped = opt-in screenshot capture, which passed separately) |
| `npm run security:secrets` | 273 files | — | 0 | — | PASS |
| `npm run security:deps-reviewed` | 51 direct deps | — | 0 | — | PASS |
| `npm run security:audit` (high+) | — | — | 0 high/critical | — | PASS; 10 moderate entries from one dev-only advisory (minimatch via ESLint); `--omit=dev`: 0 |
| `npm run openapi:check` | 21 paths / 23 operations | — | 0 | — | PASS; tampered file → exit 1 |
| `npm run build` | — | — | 0 | — | PASS; warning: 608.9 kB JS chunk (187.5 kB gzip) |
| `docker compose build app` + run | non-root `node` user | — | 0 | — | PASS (healthy, `/health/ready` OK) |
| Migration on empty DB | throwaway container :55433 | — | 0 | — | PASS (container removed after) |
| GitHub Actions CI | — | — | — | — | **NOT RUN** (not pushed) |
| Playwright with bundled Chromium | — | — | — | — | **NOT RUN** (browser build not downloaded) |
| performance | benchmark fixture | — | — | — | **NOT RUN** (not in M1 scope) |
| backup/restore | isolated target | — | — | — | **NOT RUN** |
| manual screen-reader sample, RTL, 390/768/1024/1920 px, 200 % zoom | — | — | — | — | **NOT RUN** |
| independent review | — | — | — | — | **NOT RUN** |

## Deviations, failures and blockers

Found and fixed during M1 (each now covered by a test or check):

| ID | Severity | What happened | Fix |
|---|---|---|---|
| D-1 | High | Sign-out cleared the query cache while the Team page was mounted, causing 401 refetches, an error screen and the wrong "session expired" message | Sign out locally first, then clear cache (`AppShell.tsx`); E2E asserts no workspace requests after logout |
| D-2 | High | At 360 px, member Role/Joined/Actions were off-screen: role change and removal unreachable on phones | Row list below `md`, 44 px actions; E2E asserts actions in viewport |
| D-3 | Medium | Long workspace name overlapped the account button at 360 px | Truncation fix; E2E asserts no overlap |
| D-4 | Medium | `openapi:check` passed vacuously because `git diff` ignores untracked files | Generator `--check` compares file content; negative check exits 1 |
| D-5 | Medium | E2E registrations returned 500: Playwright starts the server before global setup, which deleted the mail folder the server had created | Mailbox cleanup moved into the server launcher |
| D-6 | Low | Prettier moved a `secret-scan: allow` marker off its line, so the secret scan failed | Marker restored on the same line |
| D-7 | Low | web→api import lint rule missed relative imports (caught by its own test) | Regex fixed |

Open items for the owner (not fixed in M1):

| ID | Severity | Item | Proposed action | Owner |
|---|---|---|---|---|
| O-1 | High (decision) | **Conflict:** SEC-005 says revoke sessions on removal from a workspace; FR-006 says re-authorize per request. Implemented per FR-006 (removed member gets 404; their sessions stay valid for other workspaces) | Owner decides; if SEC-005 wins, revoke the removed user's sessions | Owner |
| O-2 | Medium | M1 is uncommitted and unpushed, so CI has never run on GitHub | Owner reviews, commits and pushes to the private GitHub repo; first CI run is the evidence | Owner |
| O-3 | Medium | Two items appeared in the working tree during M1 that M1 did not create: `.agents/skills/impeccable/` (third-party agent skill files) and `AGENTS.md`. Excluded from lint/format; contents not reviewed | Decide whether to commit, ignore or remove | Owner |
| O-4 | Medium | Playwright's Chromium build is not installed locally; local E2E used Edge | Approve `npx playwright install chromium` (download from Playwright's CDN), or keep Edge locally (CI uses Chromium) | Owner |
| O-5 | Medium | UI audit P2s: raw audit event codes; Audit log columns off-screen on phones; 36 px controls on touch; single large bundle | Fix before or early in M2 (R-024, R-025) | Owner |
| O-6 | Medium | Request timeouts not configured (SEC-004); login throttle in memory (R-023); CSP allows inline styles | Configure timeouts; DB-backed throttle before staging; CSP nonce/hash review | Backend |
| O-7 | Medium | If writing the dev email fails during registration, the API returns 500 after the user row exists | Transactional outbox for email (planned with jobs) | Backend |
| O-8 | Low | Session-expiry warning: after the session is extended, the warning's open state can stay true (known edge case, not fixed) | Reset state on extension; add a unit test | Frontend |
| O-9 | Low | GitHub Actions referenced by version tag, not commit SHA | Pin to SHAs before the repo is public | Owner |
| O-10 | Low | docs/07 not updated with implementation details: extra endpoints (see `docs/api/openapi.json`), error codes `EMAIL_NOT_VERIFIED` and `TOKEN_INVALID`, permissions `workspace.read` and `member.read`, `display_name`, lower-case email check | Reconcile docs/07 with the generated OpenAPI | Owner |
| O-11 | Low | Exact-match common-password list only (near-variants pass) | Broader list or k-anonymity breach check (needs approval for external service) | Owner |
| O-12 | Info | Node 26 is also an LTS line now; M1 pins Node 24 (ADR-0009) | Decide at M7 hardening | Owner |

Deferred with source of approval: `business_calendars` and `sla_policies` to M3 (needed by the SLA engine); MFA (DR, before real pilot); password change while signed in; "last active" display for sessions. These are not part of the `prompts/06` M1 acceptance list.

Environment note: an unidentified process held port 3000 earlier in M1 (not started by this work, so not stopped). At report time port 3000 was free (checked with `Get-NetTCPConnection`). E2E uses port 3100 regardless.

## Open risk and traceability updates

- `docs/12_RISK_REGISTER.md` updated? **YES**: R-012 and R-022 notes; new R-023, R-024, R-025.
- `docs/REQUIREMENTS_TRACEABILITY.csv` updated? **YES**: 40 M1 rows changed from PLANNED.
- Also updated: `docs/09` §8 (threat-model delta), `docs/11` §6.1 (local backup/restore), `docs/design/DESIGN_SYSTEM.md` (licences verified, §8 implementation status), `README.md` (setup and checks), ADR-0009.

## Readiness recommendation

- **Milestone accepted?** RECOMMEND YES, conditional on the owner deciding O-1 and on a first green GitHub CI run after commit (O-2). The owner decides.
- **Portfolio/demo/production impacts:** none. No deployment, no real data, no external accounts touched.
- **Approvals required for next step:** commit and push of M1; decisions O-1, O-3, O-4; explicit authorization to start M2.
- **Git status at end:** branch `m1-foundation`, HEAD `b2617c8`, M1 changes uncommitted.
- No claim of passing NOT RUN checks.
