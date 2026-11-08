# M1 release readiness — final hardening pass

| | |
|---|---|
| Date | 2026-11-08 |
| Scope | Close the M1 release conditions (Tasks A–H of the M1 hardening request). No M2 work |
| Author | Claude Code. **Self-review of the project's own code**, not an independent external audit |
| Base | `m1-foundation` at `a6644fc`, plus the uncommitted working tree described in §12. Published as the clean branch `m1-release` (§13) |
| Environment | Windows 11, Node 24.19.0, npm 11.17.0, Docker 29.9.2, PostgreSQL 18.6 (container `orderbridge-db-1`, port 55432), Playwright 1.64.1 |

Status words: `DONE`, `PARTIAL`, `BLOCKED`, `NOT RUN`, `FAILED`, `DEFERRED` (CLAUDE.md §11).

> **Status correction (2026-11-08, during M2).** Sections 13 and 14 were written while PR #1 was open. PR #1 was later **merged** into `main` as `dafd4fc` (2026-11-08 14:42 UTC, by the owner). GitHub CI on `main` for `dafd4fc` **passed** (run 42491089917). See §15. The text below is kept as it was written.

**Summary.**
- O-1 is closed by the policy given in the request, recorded as DR-027. A removed or downgraded member is now also stopped mid-request. Before this pass, a request already in flight could still write; a mutation test shows that.
- Three confirmed M1 defects are fixed: CSRF token on invitation routes, explicit HTTP timeouts (SEC-004), and three UI deviations.
- All local gates pass on real PostgreSQL. The browser suite passes on Playwright's bundled Chromium and on Edge.
- ~~GitHub CI has never run, because there is no remote.~~ **Superseded (§13):** private repo created, PR #1 opened. The first CI run failed: the Prisma client was never generated before the tests. That is fixed, and CI **passed** on `96353c5`.
- The committed third-party tooling: **decided** by the owner after the first draft of this report. It is untracked in the next commit and history is kept (§2.3).

---

## 1. Git state (verified at the start of this pass)

| Item | Value |
|---|---|
| Branch | `m1-foundation` |
| HEAD | `a6644fca04b889d1ea7b6e57a7b8ace8868e5efa` |
| Working tree at start | Clean |
| Commits | `a6644fc` fix(auth) + M1 final review · `168bd90` agent tooling · `b6cd43a` M1 foundation · `b2617c8` M0 baseline (= `main`) |
| Remote | **None configured**; no upstream |
| Tracked files | 285 at start (118 of them tooling from `168bd90`) |
| CI triggers (`.github/workflows/ci.yml`) | `pull_request` (any branch) and `push` to `main` only. **A push of `m1-foundation` alone does not start CI**; a pull request does |
| Workflow permissions | `contents: read` at workflow level; actions pinned by tag (`@v4`), not by commit SHA (O-9) |

## 2. Third-party tooling review (Task A)

**Method:** read-only. Launchers, scripts and the engine binary were **not executed**. Files were read or grepped; the two skill trees were diffed. The secret scan covers all 118 files: none exceeds 2 MB and none is binary.

**Inventory:**

| Path | Files |
|---|---|
| `.claude/skills/impeccable/` | 58: `SKILL.md`, 45 `reference/*.md`, 12 `scripts/*` |
| `.agents/skills/impeccable/` | 58: duplicate of the above |
| `.impeccable/config.json` | 1 |
| `AGENTS.md` | 1 |

All files are git mode `100644`; none is marked executable.

### 2.1 Findings

| # | Finding | Severity |
|---|---|---|
| A-1 | **Launchers execute a native binary.** `scripts/impeccable` (sh) and `scripts/impeccable.cmd` run the first binary they find, in this order: `$IMPECCABLE_BIN`, a sibling `bin/<os>-<arch>/`, `~/.impeccable/bin/impeccable`, a version-pinned cache, then `impeccable` on `PATH`. Only the version-pinned cache path is SHA-256-verified against `engine-checksums.txt` (engine 0.1.18); the env-var, sibling, home and `PATH` binaries run with only a version probe. If none is found, the launcher downloads from `https://github.com/pbakaus/impeccable/releases/download/engine-v0.1.18/…`. The base URL can be overridden by `IMPECCABLE_DOWNLOAD_BASE`. The download fails closed when the checksum does not match. The sh launcher also `chmod +x`'s itself. The engine binary itself is not in the repo and was not reviewed | Medium (supply chain: anyone who controls `PATH`, the env or `~/.impeccable` controls what an agent runs) |
| A-2 | **Duplicate vendored tree.** `.agents/skills/impeccable` is byte-identical to `.claude/skills/impeccable`, except `SKILL.md` lines 19 and 82 (`.Codex/` vs `.claude/` paths) | Low |
| A-3 | **Licence and provenance are incomplete.** `SKILL.md` frontmatter says `license: Apache 2.0`, `version: 4.8.0`; `scripts/VERSION` says `0.1.18` (engine). **No LICENSE or NOTICE file is tracked** anywhere in the repository; Apache-2.0 redistribution requires a copy of the licence. `scripts/modern-screenshot.umd.js` (29 KB, minified UMD bundle) has **no licence header and no version**; its provenance could not be verified locally | Medium (licensing) |
| A-4 | **Browser-injected script.** `live-browser*.js` (4 files; `live-browser.js` is 577 KB / 13,857 lines) is injected into a page under review via `http://localhost:PORT/live.js`. Network calls go only to `http://localhost:${PORT}` with a session token; it uses `localStorage`. No `child_process`, `eval` or file access was found. The app never loads it | Low |
| A-5 | **Agent instructions that can change persistent settings.** `reference/hooks.md` tells the agent to write hook entries into `.claude/settings.local.json`, or into user-scope `~/.claude/settings.json`, when someone runs `/impeccable hooks on`. **Not enabled:** `.impeccable/config.json` = `{"telemetry": false, "hook": {"enabled": false}}`, and `.claude/settings.local.json` is git-ignored and absent. The 46 Markdown files are instructions an agent follows with repo authority, which makes them a prompt-injection surface if the files are altered upstream | Low (risk only if a hook is turned on) |
| A-6 | **Network references.** Across all reference Markdown: 14 `http(s)` URLs and 2 `npx impeccable` mentions. No `curl`, `wget`, `pip` or `npm install` instructions | Info |
| A-7 | **No MCP definitions, Claude Code `settings*.json` or hook scripts are tracked.** No credentials: secret scan 281 files, 0 findings | Info |
| A-8 | **`AGENTS.md` duplicates `CLAUDE.md`.** It is a 145-line copy, identical except the "File destination" line. The two can drift | Low |
| A-9 | **Large data file.** `scripts/data/font-index.json` is 1.1 MB; it is used only by the skill | Low |

### 2.2 Recommendation per file

Nothing was deleted or rewritten; each change below needs owner approval.

| Files | Count | Recommendation |
|---|---|---|
| `AGENTS.md` | 1 | **Keep tracked.** Add one line saying `CLAUDE.md` is the source, or generate one from the other |
| `.impeccable/config.json` | 1 | **Keep tracked.** It pins telemetry off and the hook off for every clone |
| `.claude/skills/impeccable/scripts/impeccable`, `impeccable.cmd`, `engine-checksums.txt`, `VERSION` | 4 | **Replace with pinned install instructions, then local-only.** Document version 4.8.0 / engine 0.1.18 with the checksums, and have each developer install the skill at user scope. If kept tracked: never set `IMPECCABLE_BIN`, and do not keep an `impeccable` binary on `PATH` |
| `.claude/skills/impeccable/scripts/live-browser.js`, `live-browser-dom.js`, `live-browser-ignores.js`, `live-browser-session.js` | 4 | **Local-only** (part of the skill install) |
| `.claude/skills/impeccable/scripts/modern-screenshot.umd.js` | 1 | **Local-only**, or **remove after owner approval**. Provenance and licence are unverified (A-3) |
| `.claude/skills/impeccable/scripts/command-metadata.json`, `data/font-index.json`, `data/font-index-failures.json` | 3 | **Local-only** (skill data) |
| `.claude/skills/impeccable/SKILL.md`, `reference/**/*.md` | 46 | **Replace with pinned install instructions** (local-only). If kept tracked, add the Apache-2.0 LICENSE/NOTICE beside them (A-3) |
| `.agents/skills/impeccable/**` | 58 | **Remove after owner approval** (duplicate, A-2), or local-only for Codex users |

Untracking these files in a new commit **does not remove them from history**: `168bd90` would still contain them. Removing them from history requires rewriting it before the first push. That is a destructive history change and needs explicit owner approval.

### 2.3 Owner decision and what was done

**Decision (2026-11-08):** untrack the tooling and keep history.

**Done (staged, not committed):**
- `git rm -r --cached .claude/skills/impeccable .agents/skills/impeccable` stages the removal of **116 files** from the index. They stay on disk, so local use keeps working.
- `.gitignore` now ignores `.claude/skills/` and `.agents/skills/`.
- `AGENTS.md` and `.impeccable/config.json` stay tracked, as recommended.
- [docs/dependencies/AGENT_TOOLING.md](../dependencies/AGENT_TOOLING.md) records:
  - the pinned versions (skill 4.8.0, engine 0.1.18) and the upstream source;
  - the engine SHA-256 values;
  - the safe-use rules for A-1 and A-5.
  It gives no install command, because the upstream procedure was not verified.

**What remains true:**
- History is not rewritten, so commit `168bd90` still contains the files.
- A push publishes them in history, with the licence gap A-3. The owner accepted this by choosing to keep history.
- Secret scan after untracking: **167 files, 0 findings**. The scanner now skips the ignored skill folders; the 118 tooling files were scanned with 0 findings before untracking (§7).

## 3. O-1 implementation and tests (Task B)

**Policy (given by the owner in the request; recorded as DR-027):**
- Removing a member ends their access to that workspace immediately.
- Their other workspaces stay valid.
- Role changes and removals apply to subsequent protected requests.

**What already held before this pass:**
- Per-request membership and role lookup in the access pipeline: a removed member gets 404 and a missing permission gets 403 on the next request.

**Gap found and closed:**
- The pipeline check runs **before** the handler, outside any transaction.
- A removal or downgrade that commits between that check and the write did not stop the write.
- Shown by experiment: with the new re-check disabled, a removed owner's in-flight settings change returned **200**, and a downgraded owner's in-flight invitation returned **201**.

**Change (smallest correct fix):**
- In `apps/api/src/modules/workspaces/service.ts`, `lockAndConfirmActor()` takes the workspace row lock (`SELECT … FOR UPDATE`). That is the same lock removal and role changes already take.
- It then re-reads the actor's own membership row inside the transaction: 404 if no longer active, 403 if the current role lacks the permission.
- It is used by all five workspace mutations: `updateSettings`, `changeRole`, `removeMember`, `invite`, `revokeInvitation`.
- No session revocation, no new tables, no auth-system changes.

**Not re-checked (by policy):**
- A **read** already in flight when the removal commits returns data the member could see when the request started.

**Tests:** `apps/api/test/integration/revocation.int.test.ts` (new), real PostgreSQL, 6 tests, all passing.

| Required test | Test | Result |
|---|---|---|
| Removed member is denied on protected endpoints | The removed member was an OWNER. All 9 workspace endpoints return 404 `NOT_FOUND` | PASS |
| An existing session cannot bypass revocation | Same cookie, no re-login, after removal | PASS |
| Removed member cannot reach known record IDs | Requests use a real membership ID and invitation ID from the workspace; the ID is not echoed; nothing is written (audit counts unchanged, member list intact) | PASS |
| A role downgrade removes privileged access | OWNER → VIEWER: 8 privileged endpoints return 403; `GET workspace` returns 200 with `myRole: VIEWER` | PASS |
| Other memberships are unaffected | The removed user still reads and **writes** their own workspace with the same session; the session row is not revoked; `/auth/session` lists only the remaining workspace | PASS |
| Concurrent requests and stale role data cannot restore revoked access | (a) The test holds the workspace lock, starts the actor's request, waits until it is blocked (`pg_blocking_pids`), commits a removal, then releases. Result: **404**, workspace unchanged, no audit row. (b) Same with a downgrade. Result: **403**, no invitation row, no audit row, no email. (c) Two owners remove each other at once: exactly one 200 and one 404 | PASS |
| Auditable records are created | `member.removed` (actor, target, removed role, member user) and `member.role_changed` (from/to role) asserted | PASS |

**Mutation check:** the re-check was disabled, the suite was re-run, then the source was restored.
- Tests (a) and (b) **failed** (200 and 201 instead of 404 and 403).
- Test (c) still passed: it checks an invariant and depends on timing, so it is not a reliable detector by itself.

**Docs updated:**
- `docs/18` DR-027 entry and decision log.
- `docs/09` SEC-005 wording and evidence row (TESTED).
- `docs/02` FR-006 wording.
- Traceability SEC-005: PARTIAL → TESTED.

## 4. Browser results (Task C)

Playwright Chromium was downloaded with the owner's authorization in the request: `npx playwright install chromium`, 118.1 MiB, into `%LOCALAPPDATA%\ms-playwright`. No global npm package was installed.

| Run | Browser (exact, from `browser.version()`) | Passed | Failed | Skipped |
|---|---|---|---|---|
| Before UI fixes (`npm run test:e2e`) | Playwright Chromium headless shell **156.0.8078.4** (chromium-1248) | 9 | 0 | 1 (opt-in screenshots) |
| Before UI fixes (`E2E_CHANNEL=msedge`) | Microsoft Edge **157.0.4341.42** | 9 | 0 | 1 |
| Final (`E2E_SCREENSHOTS=1 npm run test:e2e`) | Chromium headless shell 156.0.8078.4 | **12** | 0 | 0 |
| Final (`E2E_CHANNEL=msedge npx playwright test`) | Edge 157.0.4341.42 | **11** | 0 | 1 (opt-in screenshots) |

**The final suite covers:**
- axe on sign-in, register, forgot-password, onboarding, Team, Settings and Audit.
- The auth flow.
- The neutral wrong-password message.
- Keyboard-only sign-in.
- A 360 px layout check.
- Shell reflow at 320–1920 px, including the CSS widths of 200 % and 400 % zoom.
- **New:** 44 px controls on a coarse pointer, and 36 px controls on a fine pointer.

**Not covered and not claimed:**
- Manual screen-reader testing.
- Real browser zoom (only CSS-width emulation).
- RTL / Arabic rendering (no Arabic catalogue in M1).
- Firefox and WebKit (not run).
- Real mobile devices (Chromium touch emulation only).

## 5. Engineering and UI review (Task D)

This is a self-review. Skills used in this pass:
- `agent-skills:code-review-and-quality`: invoked; five-axis review plus mutation checks.
- `ui-ux-pro-max`: invoked; its priority checklist was applied against `docs/design/DESIGN_SYSTEM.md` and `app.css`. **No database search queries were run in this pass.**
- `impeccable`: invoked in its "launcher unavailable" mode. The launcher was **deliberately not run** because of A-1, so the detector did not run. The review re-checked the open items of `M1_UI_AUDIT.md` against the current code and a fresh rendered screenshot. `reference/craft-floor.md` was read after the UI edits, not before. The edits do not conflict with it.

| ID | Area | Finding | Severity | Action |
|---|---|---|---|---|
| D-01 | Auth / CSRF | `POST /invitations/preview` and `/invitations/accept` require a session but checked Origin only. docs/07 allowed Origin-only for `accept` | Low (defence in depth: Origin allowlist and `SameSite=Lax` already block cross-site posts) | **Fixed.** The routes now require `X-OB-CSRF`. docs/07 and OpenAPI updated. Test added in `security.int.test.ts` |
| D-02 | Backend / SEC-004 | HTTP timeouts were Node defaults: 300 s per request, checked only every 30 s (slowloris) | Medium (SEC-004 is an M1 P0 row, previously PARTIAL) | **Fixed.** `apps/api/src/http/server.ts`: headers 15 s, request 30 s, keep-alive 5 s, checked every 1 s. 2 unit tests, including a real socket that never finishes its headers and receives `408` |
| D-03 | Backend / authz | O-1 in-flight gap (§3) | High (authorization) | **Fixed** (§3) |
| D-04 | UI, P2-3 | Buttons, menu items and switchers were 36 px on touch screens, below the design system's 44 px target | Medium | **Fixed.** `pointer-coarse:min-h-11`; mouse layouts keep 36 px. E2E checks both; mutation check: without the fix, the E2E fails at 36 px |
| D-05 | UI, P2-1 | Audit log showed raw codes such as `auth.login_locked` | Medium | **Fixed.** 17 `audit.action.*` localization keys, used in the column and the filter. A unit test checks that every code has a label. Unknown codes fall back to the code. The request-ID column remains for support lookups |
| D-06 | UI, P3-1 | `stroke="#fff"` in the brand mark (2 places) | Low | **Fixed.** Uses `var(--color-surface)` |
| D-07 | UI, P2-2 | Audit log has no phone row list. Columns sit in a labelled, focusable scroll region, which meets the CLAUDE.md §9 minimum, but touch browsers hide the scrollbar | Medium | Open (§8) |
| D-08 | UI, P2-4 | One 609 kB JS chunk (187.7 kB gzip) | Medium | Open (§8) |
| D-09 | UI, P3-1/P3-2 | `text-[0.8125rem]` on the request-ID cell; one single-word last line in the password help text at 360 px | Low | Open |
| D-10 | DB | Reviewed: one migration; checks, partial unique index `memberships_one_active_per_user_uq`, last-owner trigger, role grants. Nothing new found. A restore drill was done in the final review | — | No change |

No redesign, no new tokens, no M2 features.

## 6. Security findings (this pass)

| ID | Finding | Severity | Status |
|---|---|---|---|
| S-1 | In-flight mutation after removal or downgrade (D-03) | High | **Fixed and tested**, mutation-checked |
| S-2 | HTTP timeouts not configured (D-02, SEC-004) | Medium | **Fixed and tested** |
| S-3 | Session routes accepted Origin-only CSRF (D-01) | Low | **Fixed and tested** |
| S-4 | Tooling launcher trusts unverified binaries via env, `PATH` or home (A-1) | Medium | Open: owner decision (§9) |
| S-5 | Tooling licence and provenance gaps (A-3) | Medium (licensing) | Open: owner decision |
| S-6 | `npm audit`: 10 **moderate**, all `minimatch` 7.0.0–11.0.0 (GHSA-g3hv-75wg-m249, ReDoS-style DoS), pulled in by dev tooling (ESLint). No high or critical; the gate `--audit-level=high` passes. The suggested fix downgrades ESLint (breaking) | Low (dev-only) | Open: re-check when ESLint ships a patched dependency |
| S-7 | Pre-staging items (§8): in-memory login throttle, CSP `'unsafe-inline'` styles, email failure after commit, no DB statement timeout | See §8 | Open, each with a deadline |

## 7. Full gate results (Task F)

All gates were run locally on the final working tree. **GitHub CI: NOT RUN** (no remote); local results are not CI results.

| Gate | Command | Result |
|---|---|---|
| Format | `npm run format:check` | **PASS** (first run flagged 2 edited files; fixed with `prettier --write`) |
| Lint | `npm run lint` (`--max-warnings=0`) | **PASS** |
| Typecheck | `npm run typecheck` | **PASS** |
| Unit | `npm run test:unit` | **PASS: 89 passed, 0 failed, 0 skipped.** Scripts 4, contracts 5, API 42 (+2 timeouts), web 38 (+1 labels) |
| Integration, real PostgreSQL 18.6 (`orderbridge_test`) | `npm run test:integration` | **PASS: 57 passed, 0 failed, 0 skipped, 5 files** (+6 revocation, +1 CSRF) |
| Authorization / isolation | Included above: `access.int.test.ts` (route matrix, cross-tenant 404, IDOR) and `revocation.int.test.ts` | **PASS** |
| Session revocation | Included above: `auth.int.test.ts` (reset, revoke one/all, idle/absolute, peek) and `revocation.int.test.ts` | **PASS** |
| E2E Chromium | `E2E_SCREENSHOTS=1 npm run test:e2e` (builds first) | **PASS: 12 passed, 0 skipped** |
| E2E Edge | `E2E_CHANNEL=msedge npx playwright test` | **PASS: 11 passed, 1 skipped** (opt-in screenshots) |
| Production build | `npm run build` (run by `test:e2e`) | **PASS.** Warning: 609 kB chunk (D-08) |
| OpenAPI | `npm run openapi:check` | First **FAILED** as expected (the D-01 change adds the `X-OB-CSRF` parameter to 2 operations). Regenerated with `npm run openapi`; then **PASS** (21 paths / 23 operations) |
| Secret scan | `npm run security:secrets` | **PASS: 281 files, 0 findings** (includes all 118 tooling files) |
| Dependency audit | `npm run security:audit` | **PASS** at `high`; 10 moderate (S-6) |
| Docker image build and smoke | — | **NOT RUN** in this pass. `server.ts` now starts through `createHttpServer`; the E2E runs exercise the same built `dist/server.js`. The previous image build and smoke were in the final review |
| GitHub Actions | — | **NOT RUN** (no remote) |

## 8. Pre-staging backlog (Task E)

"Staging" means any deployment outside a developer machine. Nothing below is silently deferred: each item names the gate it blocks.

| # | Item | Severity | Actual risk | Files | Proposed solution | Regression tests required | Fix before |
|---|---|---|---|---|---|---|---|
| E-1 | Missing request timeouts | Medium | Slow-header and slow-body clients hold sockets for up to 5 min | `apps/api/src/server.ts`, `apps/api/src/http/server.ts` | **Fixed in this pass** (D-02). Remaining part: no PostgreSQL `statement_timeout` / `idle_in_transaction_session_timeout` for `ob_app` | Done: `server-timeouts.test.ts`. Still to add: a DB test that a long query is cancelled | **Fixed for HTTP. DB timeouts before staging** |
| E-2 | In-memory sign-in throttle (R-023) | Medium | Counters reset on restart, and each API instance counts separately, so with N instances an attacker gets N× the attempts. Per-account lock state is lost on deploy. Acceptable for one local instance only | `apps/api/src/modules/identity/throttle.ts`, `service.ts` | Store failures and locks in PostgreSQL (hashed key, window start, count, `locked_until`) with an upsert under row lock. The per-IP `express-rate-limit` either moves to a shared store or is documented as per-instance | Two app instances share one counter; a restart keeps the lock; lock expiry with a fake clock; same response for unknown and known accounts; concurrent failures counted once each | **Before staging** (any deploy with restarts or more than one instance) |
| E-3 | CSP allows `'unsafe-inline'` styles | Low | Style injection needs an HTML-injection bug first; scripts are already `'self'` only. App code has 0 `style={{…}}`; the inline styles come from Radix positioning | `apps/api/src/app.ts` | `style-src 'self'` plus `style-src-attr 'unsafe-inline'`: allows style attributes only, not `<style>` elements. Verify Radix dialogs and menus still position correctly | E2E with a `securitypolicyviolation` listener on every screen; dialog and menu placement asserted | **M7** (hardening) |
| E-4 | Email failure → 500 after registration (O-7) | Medium (data consistency + UX) | Today only the `dev-file` mailer can fail (disk). Staging/production must use `disabled` until DR-018. When it fails: the user row and verification token are committed, but the user sees an error. A retry gets the neutral 202 and an "account exists" email with no link. Recovery (sign in → resend) exists but is not shown. The same pattern applies to invitations (row committed, owner sees an error) | `identity/service.ts` (register, reset), `workspaces/service.ts` (invite), `infra/mailer.ts` | Transactional outbox (ADR-0002): write the email intent in the same transaction and always return the neutral 202 for register. A job delivers with retry, backoff and inspectable failures. Invitations return 201 with a delivery state; Team shows "not delivered — resend". The UI never reports delivery success before it happens | Failing mailer: register returns 202, one user, one outbox row; retry delivers once. Invite with a failing mailer returns 201, invitation listed as not delivered, audit row. Resend is idempotent. No duplicate tokens | **Before any real mail transport is enabled** (DR-018), which is a staging prerequisite |
| E-5 | Invitation routes without CSRF tokens | Low | — | — | **Fixed in this pass** (D-01) | Done | **Done** |
| E-6 | Outstanding medium UI issues | Medium | P2-2: phone users may miss Audit columns. P2-4: every screen loads 609 kB of JS | `apps/web/src/pages/workspace.tsx`, `apps/web/vite` config, routes | P2-1 and P2-3 are **fixed**. P2-2: build the "table with phone row list" pattern as a shared component, used by Team and Audit. P2-4: lazy-load workspace routes; check whether Zod runs on the client | E2E at 360 px shows every Audit field in the row list. A CI bundle budget for the initial chunk | **P2-2 before M2's order list** (shared component); **P2-4 by the end of M2** |
| E-7 | Docker image 878 MB | Low | Slower pulls; a larger surface for image scanning | `Dockerfile` | Multi-stage build with `npm ci --omit=dev`, prune unused Prisma engines, slim base image | Image builds in CI; health and auth smoke; image-size budget | **M7** |
| E-8 | Outdated screenshots | Low | Evidence did not match the UI | `docs/milestones/m1-screenshots/` | **Recaptured in this pass.** 7 images from Chromium 156.0.8078.4. `metadata.json` honestly records `a6644fc` plus a dirty tree. Recapture after the commit for a clean SHA | Opt-in `screenshots.e2e.ts` | **Done** (recapture after commit) |

## 9. Remaining owner decisions

1. ~~Tooling disposition~~ **Decided:** untrack, keep history (§2.3). Staged with this pass.
2. **Commit** the working tree (§12).
3. **GitHub remote.** Create the private repository (DR-018), add it as `origin`, and approve pushing `main` and `m1-foundation`.
4. **Open a pull request** `m1-foundation → main`. With the current triggers, this is what makes CI run. Alternative: add `m1-foundation` to the `push` trigger.
5. **Optional before push:** pin actions by commit SHA (O-9). This needs a lookup of the SHAs.
6. **Accept the §8 deadlines.** E-2 and E-4 block staging; E-6 P2-2 is due before M2's order list.
7. **Confirm DR-027.** It was recorded as approved from the policy given in this request.
8. **Authorize M2** separately. Not started.

## 10. GO / NO-GO for pushing

**Technical readiness: GO.**
- All local gates pass.
- No secrets in the 281 scanned files.
- No generated files tracked: `dist/`, `test-results/`, `.e2e-mail/` and `.env` are ignored.
- Workflow permissions are `contents: read`.
- A pull request will trigger both CI jobs.

**Recommendation: GO.** The tooling decision is made (§2.3). Next, steps 2–4 in order: commit, add the remote and push, open the PR. The push still publishes `168bd90`, which contains the tooling; the owner accepted this.

**Superseded by §13.** The owner later asked for a clean history. Only `main` and a squashed `m1-release` were pushed, so `168bd90` is **not** on GitHub.

## 11. GO / NO-GO for M2

**CONDITIONAL GO.**
- No open Critical or High finding in M1 scope: O-1 is closed, and the in-flight authorization gap is fixed and tested.
- The pre-staging items (§8) block **staging**, not M2 development on fictional local data.

**Conditions:**
- ~~A first **green GitHub CI run** on the PR.~~ **Met:** run 42483366192 passed (§13).
- Explicit M2 authorization.
- Plan E-6 P2-2 (shared phone table pattern) into M2 before the order list.

## 12. Diff summary and proposed commit

**Changes against `a6644fc`:**
- 24 tracked files changed (+164 / −35 lines, plus 7 recaptured PNGs).
- 4 new files.
- This report.

| File | Change |
|---|---|
| `apps/api/src/modules/workspaces/service.ts` | +30/−3: `lockAndConfirmActor()` used by 5 mutations (O-1, DR-027) |
| `apps/api/src/modules/workspaces/routes.ts` | −2: invitation preview/accept require the CSRF token (D-01) |
| `apps/api/src/http/server.ts` | **new**, 30 lines: explicit HTTP timeouts (SEC-004) |
| `apps/api/src/server.ts` | +2/−1: start through `createHttpServer` |
| `apps/api/test/integration/revocation.int.test.ts` | **new**, 6 tests |
| `apps/api/test/integration/security.int.test.ts` | +23: CSRF on invitation routes |
| `apps/api/test/unit/server-timeouts.test.ts` | **new**, 2 tests |
| `apps/web/src/components/ui.tsx`, `layout/AppShell.tsx`, `pages/workspace.tsx`, `pages/auth.tsx` | Coarse-pointer 44 px controls; brand-mark stroke token; audit action labels |
| `apps/web/src/i18n/en.ts` | +17 `audit.action.*` keys |
| `apps/web/src/i18n/en.test.ts` | **new**, 1 test |
| `e2e/auth.e2e.ts` | +35: coarse- and fine-pointer target tests |
| `docs/api/openapi.json` | Regenerated (`X-OB-CSRF` on 2 operations) |
| `docs/02`, `docs/07`, `docs/09`, `docs/18`, `docs/REQUIREMENTS_TRACEABILITY.csv`, `docs/design/DESIGN_SYSTEM.md` | DR-027, SEC-005/FR-006 wording, CSRF exception list, SEC-004 evidence, design-gap status |
| `docs/milestones/m1-screenshots/*` | 7 PNGs + `metadata.json` recaptured |
| `docs/milestones/M1_RELEASE_READINESS.md` | **new** (this file) |

**Tooling untrack (after the owner's decision):**
- 116 files are removed from the index; they stay on disk.
- `.gitignore` gets 3 lines.
- New file: `docs/dependencies/AGENT_TOOLING.md`.

**Not changed:** `prompts/`, `docs/reference/`, `.env`, `AGENTS.md` and `.impeccable/config.json`. No tooling file was edited or deleted on disk.

**Proposed commit (not made; awaiting approval):**

```
fix(m1): close O-1 in-flight revocation, CSRF on invitations, HTTP timeouts, UI P2 fixes

- Re-check the actor's membership and role inside every workspace mutation under the
  workspace row lock (DR-027): removed -> 404, downgraded -> 403, nothing written.
  Sessions and other memberships stay valid.
- Invitation preview/accept require the session CSRF token.
- Explicit HTTP timeouts (headers 15 s, request 30 s, keep-alive 5 s) for SEC-004.
- 44 px controls on coarse pointers, brand-mark stroke token, audit action labels.
- Tests: +6 revocation, +1 CSRF integration; +2 timeout, +1 label unit; +2 E2E.
- Docs: DR-027, SEC-005/FR-006, docs/07 CSRF exceptions, OpenAPI, screenshots,
  M1_RELEASE_READINESS.md.
- Untrack vendored agent skills (.claude/skills, .agents/skills; 116 files, kept
  on disk and in history) per owner decision; pinned install notes in
  docs/dependencies/AGENT_TOOLING.md.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
```

## 13. GitHub initial release and CI verification (2026-11-08)

### 13.1 Local branches and commits

| Branch | Commit | Notes |
|---|---|---|
| `m1-foundation` | `8ae42034f8a951bfb823276c3945f45379f88bbb` | Original local history (`b2617c8` → `b6cd43a` → `168bd90` → `a6644fc` → `8ae4203`). **Preserved unchanged; not pushed** |
| `main` | `b2617c8cdf556e3caf0398cfb14dd429dddffe6c` | Approved M0 baseline; 42 files; no vendored skills |
| `m1-release` | `c25b95d` → `96353c5` → the commit that adds this section | Clean release branch. After this pass, the local checkout is on `m1-release` |

**How `m1-release` was made (non-destructive):**
- `c25b95d` is a single squash commit made with `git commit-tree`. Its only parent is `b2617c8` (main), and its tree object is identical to `8ae4203^{tree}`.
- No history was rewritten, reset or force-pushed.
- `96353c5` is the CI fix (§13.4).

### 13.2 GitHub repository and pushed refs

| Item | Value |
|---|---|
| Repository | https://github.com/MohamedFawzy2004/orderbridge, **PRIVATE**, created empty (no README or licence) by `gh repo create --private` after owner confirmation |
| Authenticated account | `MohamedFawzy2004` (gh 2.103.0, keyring; scopes `repo`, `workflow`, `gist`, `read:org`) |
| Pushed | `main` = `b2617c8`; `m1-release` = `c25b95d`, then `96353c5`, then the report commit. Each push named one branch explicitly (`refs/heads/X:refs/heads/X`); no `--all`, `--mirror`, `--force` or tags |
| Not pushed | `m1-foundation`, tags (none exist), `.env`, ignored files |

### 13.3 Proof that the vendored skill files are excluded

| Check | Result |
|---|---|
| `git merge-base --is-ancestor 168bd90 m1-release` | **not an ancestor** |
| Commits reachable from `main` + `m1-release` (before the CI-fix and report commits) | 2 (`b2617c8`, `c25b95d`) |
| Paths under `.claude/` or `.agents/` in any reachable object | **0** |
| Distinct skill file contents in `168bd90` (59) vs all 244 reachable objects | **0 in common**: no skill content under another path either |
| Tree of `m1-release` vs `8ae4203` | Identical (same tree hash) |

The two later commits change only `package.json` and this report.

### 13.4 Pull request and GitHub Actions

| Item | Value |
|---|---|
| Pull request | https://github.com/MohamedFawzy2004/orderbridge/pull/1: "feat: OrderBridge M1 foundation and hardening", `m1-release` → `main`, **open, not merged** *(superseded: merged as `dafd4fc`, see §15)* |
| Trigger | `on: pull_request` started CI automatically; no workflow change needed. Pushing `main` started nothing: the M0 baseline has no workflow file |
| Run 1 | https://github.com/MohamedFawzy2004/orderbridge/actions/runs/42482698353 on `c25b95d`: **FAIL**. Static job passed. Database job: all 5 integration files failed with `ERR_MODULE_NOT_FOUND` for `../generated/prisma/client.js` |
| Root cause | The Prisma client is generated code (`apps/api/src/generated/`, git-ignored). The root `test:integration` script never generated it. `test:unit` had the same gap (2 API unit tests) but passed only because typecheck ran first. Locally, a previous typecheck or build had always left a generated client, which hid the problem. **Reproduced locally** by deleting the generated client |
| Fix | `96353c5` `fix(ci)`: both scripts run `prisma:generate` first, as `build` and `typecheck` already do. Verified locally from a state with no client: unit 89 passed, integration 57 passed. No test skipped or weakened |
| Run 2 | https://github.com/MohamedFawzy2004/orderbridge/actions/runs/42483366192 on `96353c5`: **PASS**. Static job [128739876784](https://github.com/MohamedFawzy2004/orderbridge/actions/runs/42483366192/job/128739876784) passed; database job [128739877058](https://github.com/MohamedFawzy2004/orderbridge/actions/runs/42483366192/job/128739877058) passed |
| Run for the report commit | Started by pushing this section; not known when this was written. Auto-fix is on for PR #1 and reports any failure |

**Counts from the run 2 logs** (Ubuntu 24.04, Node 24.19.0, `postgres:18.6-alpine`):

| Step | Result |
|---|---|
| Format, lint, typecheck, build | Pass |
| Unit | 89 passed (scripts 4, contracts 5, API 42, web 38), 0 failed, 0 skipped |
| Secret scan | 167 files, no findings |
| Dependency review | 51 direct dependencies pinned and reviewed |
| `npm audit` (high) | Pass; 10 moderate |
| OpenAPI | Up to date (21 paths / 23 operations) |
| Migrations | Applied to an empty database |
| Integration (real PostgreSQL) | 57 passed in 5 files |
| E2E on Chrome Headless Shell 156.0.8078.4 | 11 passed, 1 skipped (opt-in screenshots) |

### 13.5 Local test results (fresh checkout of `m1-release`)

Run before the push, at `c25b95d`:

| Check | Result |
|---|---|
| `npm ci` | Pass |
| Format, lint, typecheck | Pass |
| Unit | 89 passed |
| Integration | 57 passed |
| Secret scan | 167 files, no findings |
| Dependency review | Pass |
| npm audit (high) | Pass |
| OpenAPI check | Pass |
| E2E (Chromium 156) | 11 passed, 1 skipped |

**Caveat:** these local runs passed only because the generated Prisma client happened to be present. The CI fix closes that gap. Edge 157 results are from the identical tree before squashing (§4).

### 13.6 Remaining security issues

Unchanged by the release; details in §6 and §8.
- **Before staging:**
  - E-2: in-memory login throttle.
  - E-4: email failure after commit; needs an outbox.
  - E-1: PostgreSQL statement and idle-in-transaction timeouts.
- **M7:**
  - E-3: CSP `'unsafe-inline'` styles.
  - E-7: image size.
- **Supply chain and CI:**
  - S-6: 10 moderate `npm audit` findings (dev-only `minimatch`).
  - O-9: actions pinned by tag, not SHA. The repository is private, so this is not blocking yet.
- **Local tooling only:** A-1, A-3 (no longer in the published history).

### 13.7 Remaining M1 acceptance issues

None blocks M1 acceptance. Open items carried forward:
- O-5 / E-6: Audit log phone row list, and the 609 kB bundle.
- O-8: expiry-warning open state after extension. Probably superseded by the F-01 rewrite; not separately verified.
- O-10: reconcile docs/07 with the generated OpenAPI.
- O-11: common-password list is exact-match only.
- O-12: Node 26 decision at M7.
- F-12: `shell: true` deprecation warning.
- F-13: a bad `DEV_MAIL_DIR` gives a raw stack trace.
- The Docker image was not rebuilt after the hardening changes; CI does not build it.

### 13.8 GO / NO-GO for M2

**GO**, pending the owner's explicit M2 authorization.
- All §11 conditions are met: first green GitHub CI run, tooling decided, and no open Critical or High finding.
- Merging PR #1 is a separate owner decision.
- E-6 P2-2 (shared phone table pattern) should be planned into M2 before the order list.

### 13.9 Manual actions still required (owner)

1. Review PR #1 and decide whether to merge it. **Not merged.**
2. Authorize M2. **Not started.**
3. Optional: branch protection on `main` (require the CI checks). Pin actions by SHA (O-9).

## 14. PR #1 pre-merge review and fixes (2026-11-08)

**Self-review, not independent:** the same agent wrote the code. Scope: the server request pipeline, workspaces, identity and sessions, audit, the migration, the web API client, and the session and invitation pages. The rest of the UI was skimmed; tests were not read line by line.

### 14.1 Fixed in this pass (the three server findings)

| ID | Finding | Fix | Evidence |
|---|---|---|---|
| R-1 | The stored idempotent response was written **after** the business transaction. If that write failed, the key was released and a retry repeated the change. A crash mid-request left the key "in flight" for 24 h | The response is stored inside the business transaction (`IdempotencyRecorder.record(tx, …)`; workspace create and invite use it). An unfinished claim older than `IN_FLIGHT_LEASE_MS` (2 min) can be claimed again; this is safe because nothing commits without its response. Completing a claim that was taken over rolls the write back | 3 integration tests: retry after a post-commit failure replays 201 and one invitation exists; a key is refused inside the lease and freed after it; a taken-over claim rolls the change back |
| R-2 | Concurrent sign-in attempts all passed the lock check before the first failure was recorded | `LoginThrottle.begin` reserves a slot, and attempts still in flight count as failures. Once failures plus in-flight attempts reach the limit, further attempts get 429 | 2 unit tests; 1 integration test: 10 concurrent wrong passwords with a limit of 3 give at most 3 × 401, the rest 429, then the right password gets 429 |
| R-3 | Password reset and registration took longer for existing accounts (database writes and email), which revealed whether an account exists | The account-specific work runs in `BackgroundTasks` after the neutral 202. Registration still hashes the password in the request, at the same cost for every caller and with back-pressure. Failures are logged by task name, without personal data. Shutdown waits for queued work | 3 integration tests: with email held, both responses return before any email; failures are logged without the email address |

**Mutation checks:** reverting each fix makes its test fail. Recording outside the transaction fails the replay test. Removing the slot reservation fails the burst test. Awaiting the reset work in the request fails the reset timing test (time-out).

**E-4 partly addressed:** register and reset no longer return 500 when email fails; the failure is logged instead. The email is still lost if the process dies or the provider fails, because there is no retry yet. Invitations keep the E-4 behaviour. The outbox is still required before staging.

**One existing test changed:** "answers registration identically…" now waits for the first registration's background work before sending the duplicate. Two registrations for the same email at the same moment were already resolved silently by the unique-constraint path.

### 14.2 Local results after the fixes (Windows 11, Node 24.19.0, PostgreSQL 18.6)

| Check | Result |
|---|---|
| Typecheck, lint, format | Pass |
| Unit | 91 passed (API 44, was 42) |
| Integration | 64 passed (was 57) |
| E2E (Chromium) | 11 passed, 1 skipped |
| OpenAPI | Up to date (21 paths / 23 operations) |
| Secret scan | 168 files, no findings |
| Build | Pass |

GitHub CI for this commit is reported on PR #1; it is not claimed here.

### 14.3 Invitation-flow findings, fixed in a second pass

| ID | Finding | Fix | Evidence |
|---|---|---|---|
| R-4 | The invitation page showed "invalid" to an invitee whose own email was not verified yet, and also on a network or server error | An unverified invitee sees "verify your email first", with resend and "I've verified my email" (re-reads the session); preview is not called until verified. A network or 5xx failure shows "couldn't load" with Try again; an accept failure shows "joining didn't complete" and keeps the button. Only 410/422 show "invalid". The server still answers every unusable invitation with the same 410 (DR-024); the page uses only the session's own verification state | 2 web tests: unverified, then verified after re-check; network failure, then retry succeeds |
| R-5 | A refused invitation token stayed in session storage and was reused by a later visit to `/invite` | A final answer (409, 410, 422) removes the stored token; a transient failure keeps it | 2 web tests: removed after 410; kept after 503 |
| R-6 | After a lost response, an edited retry reused the Idempotency-Key and got 422 until reload (invite, onboarding) | `useIdempotencyKey`: one key per distinct request body. The same input reuses the key (a lost response is replayed); edited input gets a new key. The key resets after success | 1 web test |

**Mutation checks:** reverting each change fails its test. Every session treated as verified, a refused token kept, one key for any body, and every failure shown as "invalid" each fail the matching test.

**Local results after this pass:** unit 96 (web 43, was 38); integration 64; E2E 11 passed, 1 skipped. Typecheck, lint, format, OpenAPI, secret scan (170 files) and build pass. GitHub CI is reported on PR #1.

### 14.4 Still open from the review (not fixed, not blocking M1)

- R-7: `TRUST_PROXY` is passed to Express as a raw string. A hop count such as `1` stops startup. The setting is undocumented.
- R-8 and R-9: an unused `isAppError` export, and a hand-written UUID regex beside `z.uuid()`.

**STOP.** M2 not started. PR #1 open, not merged; nothing deployed. *(Superseded by §15.)*

## 15. Post-merge status (added 2026-11-08, during M2)

Read from GitHub with `gh pr view 1` and `gh run list --branch main`, not inferred.

| Fact | Value |
|---|---|
| PR #1 state | **MERGED** |
| Merged at | 2026-11-08 14:42:01 UTC |
| Merged by | the repository owner |
| Merge commit on `main` | `dafd4fc` ("Merge pull request #1: OrderBridge M1 foundation and hardening") |
| PR head at merge | `5bb1958` |
| GitHub CI on `main` at `dafd4fc` | push run 42491089917: **completed, success** |
| Deployed | **No.** Nothing has been deployed |

M2 work runs on `feature/m2-orders-ingestion`, branched from `main` after this merge. The M1 open items in §14.4 and the UI audit items E-1, E-2 and E-4 stay open unless a later report shows evidence that they are fixed.
