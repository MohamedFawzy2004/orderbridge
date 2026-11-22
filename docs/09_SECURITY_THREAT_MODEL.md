# 09 — Security Threat Model and Privacy

| Field | Value |
|---|---|
| Status | **APPROVED BASELINE** (M0, owner 2026-11-08) — self-written design-time threat model; **not** a penetration test or certification |
| Date | 2026-11-08 |
| Standards referenced | OWASP ASVS **5.0.0** (published 30 May 2025, RL-11) — mapped by **topic area**; exact chapter/requirement IDs to be verified against the official document in M1 (VERIFY-ASVS-01). OWASP API Security Top 10 **2023** (RL-12). |
| Inputs | [05 §5 DFD](05_ARCHITECTURE.md#5-data-flow-diagram-with-trust-boundaries), [reference/09 §A, §F, §H](reference/09_SECURITY_DATA_INTEGRATIONS_SPEC.md), CLAUDE.md §5, §10 |
| Legal note | Egypt Personal Data Protection Law No. 151 of 2020 is referenced from a **secondary source** (RL-14). Nothing here is legal advice or a compliance claim (DR-014). |

## 1. Assets

| Asset | Sensitivity | Why |
|---|---|---|
| Customer PII (names, phones, addresses) | High | Personal data; legal exposure |
| COD amounts, statements, approvals | High | Financial integrity; fraud target |
| Session tokens, password hashes, MFA secrets | Critical | Account takeover |
| Integration secrets (WooCommerce keys, webhook secret) | Critical | Store data access, forged events |
| App encryption key, DB credentials | Critical | Decrypts all secrets |
| Audit log | High | Non-repudiation |
| Availability of webhook endpoint | Medium | Provider disables webhook after repeated failures (RL-02) |

## 2. Trust boundaries (from DFD)

TB-1 browser ↔ API · TB-2 providers ↔ API/worker · TB-3 application zone · TB-4 data zone · TB-5 secrets · TB-6 operator-uploaded files · TB-7 demo/staging ↔ production. Additional boundary: **TB-8 developer tooling** (Claude Code skills, MCP servers, hooks, npm packages) ↔ source code and secrets.

## 3. STRIDE by boundary

| ID | Boundary / flow | STRIDE | Threat | Mitigations (SEC IDs) | Verification |
|---|---|---|---|---|---|
| TM-01 | TB-1 DF-1 | S | Credential stuffing / brute force | SEC-001, SEC-003, SEC-032 | T-036 |
| TM-02 | TB-1 DF-1 | S | Session hijack / fixation | SEC-002, SEC-005, SEC-013 | T-043, session tests |
| TM-03 | TB-1 DF-1 | T | CSRF on state-changing endpoints | SEC-006 | T-043 |
| TM-04 | TB-1 DF-1 | I | IDOR/BOLA across workspaces | SEC-007, SEC-034 | T-034 |
| TM-05 | TB-1 DF-1 | E | Role escalation (support approves COD; viewer mutates) | SEC-008, SEC-010, SEC-011 | T-033, T-017 |
| TM-06 | TB-1 DF-1 | I | Over-exposure of fields (PII to FINANCE/VIEWER) | SEC-009, SEC-029 | T-038 |
| TM-07 | TB-1 DF-1 | T | Mass assignment (`workspaceId`, `status`, `approvedBy` in body) | SEC-011 | T-043 |
| TM-08 | TB-1 DF-9 | I/T | XSS via notes/imported cells; formula injection in exports | SEC-012, SEC-023 | T-063, XSS tests |
| TM-09 | TB-1 | D | Request floods, huge JSON, slowloris | SEC-004 | load/abuse tests (M7) |
| TM-10 | TB-1 | R | User denies approving a batch/return | SEC-021 | T-041, E2E audit check |
| TM-11 | TB-2 DF-3 | S | Forged WooCommerce webhook | SEC-015 | T-022 |
| TM-12 | TB-2 DF-3 | T | Replay of an old, validly signed webhook (no signed timestamp in WooCommerce headers per RL-03) | SEC-016 (dedup + `date_modified` staleness), SEC-035 | T-021, T-023 |
| TM-13 | TB-2 DF-3 | D | Webhook flood / 10 MB body | SEC-004, SEC-036 | T-027 |
| TM-14 | TB-2 DF-3 | S | Payload claims another tenant | SEC-015 (tenant from path `public_id`, never payload) | T-026 |
| TM-15 | TB-2 DF-4 | I | SSRF via store URL (metadata service, internal hosts, DNS rebinding, redirects) | SEC-014 | T-031 |
| TM-16 | TB-2 DF-4 | T | Malicious/compromised store returns hostile data (huge pages, unexpected types) | SEC-017 | contract tests (M6) |
| TM-17 | TB-3/TB-4 | T | Staff edits finalized financial records directly | DB-07 triggers, SEC-021, privileges §2 of [06](06_DATABASE_ERD.md) | T-018 |
| TM-18 | TB-3/TB-4 | E | App DB role can alter audit/history | privilege separation, SEC-021 | T-041 |
| TM-19 | TB-3 workers | D | Poison job / retry storm blocks queue | SEC-036 | T-030 |
| TM-20 | TB-5 | I | Secrets in logs, repo, error pages, test snapshots | SEC-018, SEC-019, SEC-020, SEC-024 | T-040, secret scan |
| TM-21 | TB-5 | I | Stolen DB dump reveals integration secrets | SEC-018 (encrypted with app key held outside DB), SEC-031 | key separation review |
| TM-22 | TB-6 DF-2 | T/D | Malicious CSV: formulas, zip bomb, huge rows, bad encoding, script content | SEC-022 | T-062, T-064 |
| TM-23 | TB-6 DF-2 | T | Tampered COD statement (altered amounts) | SHA-256 recorded; SoD approval (SEC-010); header-total check | T-017, T-006 |
| TM-24 | TB-7 | I | Real data in demo; demo keys reach production | SEC-028 | T-072, demo scan |
| TM-25 | TB-8 | E/I | Malicious skill/MCP/hook/npm script exfiltrates source or secrets | SEC-025, SEC-039 | dependency review, install log |
| TM-26 | all | R | Incomplete audit of security events (invites, role changes, reveals) | SEC-021 | audit coverage test |
| TM-27 | TB-1 | S | Invitation/reset token theft or reuse | SEC-033 | T-037 |
| TM-28 | TB-4 | I | Backups leaked or restored into wrong environment | SEC-031 | restore drill (T-074) |
| TM-29 | TB-1 | E | Business-flow abuse: bulk actions, mass reveal of PII, repeated approvals | SEC-010, SEC-029 (reveal rate limit) | T-038 |
| TM-30 | legal | — | Processing personal data without legal basis / breach notification gaps | SEC-037 | counsel review (DR-014) |

## 4. Security requirements

Mapping columns: **ASVS 5.0 topic** (chapter/requirement numbers to verify, VERIFY-ASVS-01) and **API Top 10 2023** ID.

| ID | Requirement | ASVS 5.0 topic | API Top 10 | Test(s) | Owner | Milestone |
|---|---|---|---|---|---|---|
| SEC-001 | Passwords: Argon2id (parameters tuned to ≥ ~250 ms on target host, recorded), min length 12, max ≥ 64, no composition rules, offline breached-password list check, no hint questions | Authentication | API2 | T-036 | Backend | M1 |
| SEC-002 | Session: 256-bit random token; cookie `HttpOnly; Secure; SameSite=Lax`; idle 12 h, absolute 7 d (DR-017); rotate on login/privilege/MFA; server-side store | Session Management | API2 | session suite | Backend | M1 |
| SEC-003 | Login throttling per account and per IP with exponential backoff; generic errors; audit lockouts | Authentication | API2, API4 | T-036 | Backend | M1 |
| SEC-004 | Rate limits per IP/user/integration; body caps (JSON 256 KB, upload 5 MB, webhook 1 MB); request timeouts; pagination max 100 | Validation and Business Logic / API | API4 | T-027, abuse tests | Backend | M1/M6 |
| SEC-005 | Revoke sessions on password reset; on removal from a workspace, end access to that workspace immediately (DR-027: sessions and other memberships stay valid); re-authorize role per request and re-check the actor inside every workspace mutation | Session Management | API2, API5 | T-035 | Backend | M1 |
| SEC-006 | CSRF: session-bound token header on non-GET + `Origin` allowlist check. Exemptions are explicit and tested: `/api/v1/webhooks/*` (no cookies accepted; HMAC only, SEC-015) and pre-session endpoints (login, register, password reset, invitation accept) which require the `Origin` check only | Web Frontend Security / Session | API8 | T-043 | Backend | M1 |
| SEC-007 | Object-level authorization: repositories require `workspaceId` from session membership; composite FKs; cross-tenant → 404 | Authorization | API1 | T-034 | Backend | M1+ every slice |
| SEC-008 | Function-level authorization: deny-by-default permission middleware on every route; route inventory test fails if a route lacks a permission declaration | Authorization | API5 | T-033 | Backend | M1+ |
| SEC-009 | Property-level authorization: role-specific response serializers (allowlist); PII masked server-side | Authorization / Data Protection | API3 | T-038 | Backend | M2+ |
| SEC-010 | Sensitive business flows: separation of duties (importer ≠ approver), MFA for approvals when enabled, bulk caps (100), reveal rate limit | Validation and Business Logic | API6 | T-017, T-044 | Backend | M5/M7 |
| SEC-011 | Strict schemas (`.strict()`), unknown fields rejected; server-controlled fields never accepted from client | Validation and Business Logic | API3 | T-043 | Backend | M1+ |
| SEC-012 | Output encoding: React default escaping; ban `dangerouslySetInnerHTML` (lint); notes plain text | Encoding and Sanitization / Web Frontend | — | XSS tests | Frontend | M1+ |
| SEC-013 | Security headers: CSP (`default-src 'self'`, no inline scripts, `frame-ancestors 'none'`), HSTS (staging+), `X-Content-Type-Options: nosniff`, `Referrer-Policy: same-origin`, `Permissions-Policy` minimal | Web Frontend Security / Configuration | API8 | header test | Backend | M1 |
| SEC-014 | SSRF: store URL `https` only; resolve DNS and reject private, loopback, link-local, metadata, multicast ranges (IPv4 and IPv6); re-check on every connection (rebinding); redirects disabled; outbound timeouts | API and Web Service / Secure Communication | API7 | T-031 | Backend | M6 |
| SEC-015 | Webhook authenticity: HMAC-SHA256 over raw bytes, constant-time compare, tenant from path `public_id` only | API and Web Service | API2, API10 | T-022, T-026 | Backend | M6 |
| SEC-016 | Webhook secret rotation with bounded dual-secret grace window; replay neutralized by dedup + revision staleness | API and Web Service / Cryptography | API10 | T-021, T-032 | Backend | M6 |
| SEC-017 | Unsafe consumption: validate provider responses with schemas, cap sizes/pages, timeouts, no redirect follow, treat as untrusted | API and Web Service | API10 | contract tests | Backend | M6 |
| SEC-018 | Integration secrets encrypted at rest (AES-256-GCM, random nonce, key version), key outside DB, rotation runbook ([11](11_DEPLOYMENT.md)); secrets never returned by API | Cryptography / Data Protection | API8 | unit + review | Backend | M6 |
| SEC-019 | No secrets in Git: `.gitignore` for env files, secret scanning in CI and pre-commit (tool chosen M1), `.env.example` only | Configuration | API8 | CI scan | DevOps | M1 |
| SEC-020 | Structured logging with field allowlist; redact cookies, auth headers, signatures, tokens, PII; workspace/user IDs hashed in logs | Security Logging and Error Handling | API8 | T-040 | Backend | M1 |
| SEC-021 | Audit: append-only (privileges + trigger), covers auth, membership, permission, PII reveal, integration secret changes, approvals, discards; includes request ID | Security Logging and Error Handling | API9 | T-041 | Backend | M1+ |
| SEC-022 | Import safety: size/row/column/cell caps; content sniffing (reject binary/zip); streaming parser with limits; explicit encoding; values stored as text; no formula evaluation | File Handling | API4 | T-062, T-064 | Backend | M2 |
| SEC-023 | Export safety: prefix `'` for cells starting `= + - @ \t \r`; CSV quoting; `Content-Disposition: attachment`; PII masked unless permitted and opted-in | File Handling / Encoding | API3 | T-063 | Backend | M2 |
| SEC-024 | Configuration validated at boot; production mode refuses debug flags, default secrets, missing HTTPS settings; errors without stack/SQL | Configuration / Logging and Error Handling | API8 | config test | Backend | M1 |
| SEC-025 | Supply chain: lockfiles committed; dependency vulnerability scan in CI; review new dependencies (licence, maintenance, install scripts); SBOM at release; Claude skills/MCP/hooks reviewed before install (as done in M0 install audit) | Secure Coding and Architecture | API8 | CI scan, review log | DevOps | M1/M7 |
| SEC-026 | Container: minimal base, non-root user, read-only filesystem where possible, image scan | Configuration | API8 | image scan | DevOps | M7 |
| SEC-027 | Inventory: OpenAPI generated from contracts; CI fails on undocumented route; environments listed; old API versions retired explicitly | API and Web Service | API9 | route inventory test | Backend | M1 |
| SEC-028 | Demo isolation: separate DB/keys/domain; startup guard refuses demo mode if non-demo workspaces exist; outbound integrations disabled; destructive/account actions limited; visible banner | Configuration | API8, API9 | T-072 | DevOps | M8 |
| SEC-029 | PII minimization: collect only fields needed; masking by default; reveal audited and rate-limited; anonymization (FR-054); retention jobs (NFR-011) | Data Protection | API3, API6 | T-038, T-042 | Backend | M2/M7 |
| SEC-030 | No product-level super-admin; infrastructure/DB access via named accounts and break-glass procedure with audit outside app | Authorization / Configuration | API5 | ops review | Owner | M7 |
| SEC-031 | Backups encrypted at rest; restore only into new isolated database; restore drill per release candidate | Data Protection | — | T-074 | DevOps | M7 |
| SEC-032 | TOTP MFA for OWNER and FINANCE before real pilot; recovery codes hashed; MFA reset audited and requires OWNER + re-verification. **As built (M7 slice 4):** TOTP, recovery codes (HMAC, single use), replay refusal, per-user wrong-code lock (5 tries), password re-check to enrol/disable, session rotation on enrol/disable, step-up policy. **Not built:** an in-app MFA reset by an OWNER; a lost device without recovery codes goes through the break-glass procedure (SEC-030). Wrong-code throttle is in process memory (resets on restart; one API instance) | Authentication | API2 | T-044 | Backend | M7 |
| SEC-033 | Reset/invitation tokens: ≥ 128-bit, hashed at rest, single-use, short expiry, identical responses (no enumeration); an invitation is usable only by an account with the invited verified email (DR-024) | Authentication | API2 | T-037 | Backend | M1 |
| SEC-034 | No cross-tenant enumeration: 404 for foreign IDs; non-sequential IDs; errors/logs never include other-tenant data | Authorization / Logging | API1 | T-034, T-040 | Backend | M1+ |
| SEC-035 | Idempotency keys scoped `(workspace, user, key)`; request hash compared; 24 h retention | Validation and Business Logic | API6 | T-039 | Backend | M1 |
| SEC-036 | Worker robustness: per-job max attempts, quarantine, leases, fairness across workspaces (claim ordering by `run_at` + per-workspace cap) | Validation and Business Logic | API4 | T-030 | Backend | M6 |
| SEC-037 | Privacy governance: counsel review before real data (DR-014); incident response runbook incl. breach notification timelines **as advised by counsel** (secondary source mentions 72 h to the regulator — RL-14, unverified) | Data Protection | — | runbook review | Owner | M7 (blocking pilot) |
| SEC-038 | Transactional emails contain no sensitive data; links only to the app's own origin; email provider chosen with DPA review (DR-018) | Data Protection | `m8-mail-hygiene.int.test.ts` (M8: no member-typed text in emails, app-origin links, token in fragment; names refuse control and bidi characters) | integration | Owner | M1, M8 |
| SEC-039 | Developer/agent tooling: memory, telemetry, context tools opt-in; never feed production secrets/PII; Impeccable live Apply not used; hooks reviewed | Secure Coding and Architecture | — | install audit log | Owner | ongoing |
| SEC-040 | Server clock synchronized (NTP) — SLA, token expiry and audit times depend on it | Configuration | — | ops check | DevOps | M7 |

## 5. Negative test inventory (summary)

Full matrix in [10_TEST_STRATEGY.md](10_TEST_STRATEGY.md). Minimum security suite before M7 exit: T-033 (5 roles × every route), T-034 (cross-tenant IDs for every resource type), T-036, T-037, T-038, T-039, T-040, T-041, T-043, T-044, T-022, T-026, T-027, T-031, T-063, T-064, T-072.

## 6. Privacy

| Topic | Proposal | Status |
|---|---|---|
| Data minimization | Customer: display name, phone, address only; no national ID, no email unless storefront supplies it (then stored masked-by-default) | PROPOSED |
| Masking | Server-side masking per role (SEC-009) | PROPOSED |
| Retention | NFR-011 defaults; DR-021 for approval. Built M7 slice 5: daily worker sweep, owner-rights purge functions with fixed cut-offs | BUILT (counsel review pending) |
| Data subject requests | FR-054 anonymization (built M7 slice 5, OWNER + step-up); export of a customer's data on request (V1.1) | PARTIAL |
| Cross-border transfer / hosting location | UNKNOWN — Law 151/2020 restricts transfers per secondary source (RL-14); hosting decision DR-018 must await counsel input | BLOCKED for real data |
| Licensing / registration with the Personal Data Protection Centre | UNKNOWN — secondary source mentions licences/permits (RL-14) | Counsel (DR-014) |
| DPO requirement | UNKNOWN for this processing profile | Counsel |
| Demo / screenshots | Fictional data only (CLAUDE.md §9–§10) | Rule |

## 7. Residual risks (accepted only by owner)

- Self-written threat model; no independent penetration test planned before demo (planned before real pilot — R-007).
- WooCommerce signatures do not include a timestamp (per inspected source) → replay limited by dedup/staleness, not prevented cryptographically.
- ASVS mapping by topic until VERIFY-ASVS-01 is done.

## 8. M1 delta (2026-11-08, implementation of TB-1 browser↔API and workers↔DB foundations)

Status words: TESTED = automated test on real PostgreSQL or a real browser; PARTIAL = part implemented or part tested; NOT RUN = no evidence.

| Threat / requirement | M1 control | Evidence | Status |
|---|---|---|---|
| TM-02 session hijack/fixation (SEC-002) | Opaque server-side session, only a hash stored; `HttpOnly`, `SameSite=Lax`, `Secure` outside local; rotated on login; idle 12 h, absolute 7 d | `auth.int.test.ts` (cookie attributes, rotation, idle and absolute expiry, logout replay → 401); E2E sign-out then reload → 401 | TESTED |
| Credential stuffing / brute force (SEC-001, SEC-003) | Argon2id (64 MiB, t=3 default; production minimums enforced by config); identical response for wrong password and unknown email; lockout after 5 failures with `Retry-After`; per-IP auth rate limit | `auth.int.test.ts`, `security.int.test.ts`, `config.test.ts` | TESTED; throttle state is in memory (single instance only — open item) |
| Breached/common passwords | Exact-match list check | `identity.test.ts` documents the limit: near-variants are not caught | PARTIAL |
| Idle timeout defeated by the client (SEC-002, DR-017) — found in the [M1 final review](milestones/M1_FINAL_REVIEW.md) F-01 | The expiry warning re-checked with a normal `GET /auth/session`, which counted as activity, so an unattended open tab never idled out. Fixed: the re-check uses `?peek=true` (no activity); only "Stay signed in" or dismissing the dialog extends the session | `auth.int.test.ts` (peek keeps the idle limit; strict query 422), `shell.test.tsx` (warning uses peek; only Stay extends; both fail on the old component) | TESTED |
| CSRF (SEC-006) | `X-OB-CSRF` token bound to the session + Origin allowlist on every state change, including login | `security.int.test.ts` (missing, wrong, evil origin → 403) | TESTED |
| BOLA / cross-tenant (SEC-007, SEC-034) | Membership check before permission; a non-member sees 404 identical to a missing id; `workspaceId` in a body rejected | `access.int.test.ts` (T-034) | TESTED |
| BFLA (SEC-008, SEC-027) | Deny-by-default permission per route; 23-route inventory test fails on any new unlisted route; 5-role matrix with negative cases; OpenAPI drift check | `access.int.test.ts` (T-033), `npm run openapi:check` | TESTED |
| Mass assignment (SEC-011) | Strict Zod schemas, unknown fields → 422 with JSON pointer | `security.int.test.ts` | TESTED |
| XSS / headers (SEC-012, SEC-013) | React escaping; lint bans `dangerouslySetInnerHTML` and `eval`; helmet CSP `default-src 'self'`, `frame-ancestors 'none'`, `Referrer-Policy: same-origin` | `lint-boundaries.test.ts`, `security.int.test.ts`; header seen on the running container | TESTED; CSP still allows `'unsafe-inline'` styles (open item) |
| Floods / body size (SEC-004) | Global and auth rate limits; JSON cap → 413; unsupported media → 415 | `security.int.test.ts`, `server-timeouts.test.ts` | M1 part TESTED: explicit HTTP timeouts (headers 15 s, request 30 s, keep-alive 5 s, checked every 1 s; slow-header client gets 408). Per-integration limits and webhook caps are M6 |
| Session revocation (SEC-005) | Password reset revokes all sessions; user can revoke one or all. Removal from a workspace ends access to that workspace on the next request (404) and stops a mutation already in flight (in-transaction re-check under the workspace row lock; 404 removed, 403 downgraded); sessions and other memberships stay valid (DR-027) | `auth.int.test.ts`, `members.int.test.ts`, `revocation.int.test.ts` (6 tests, incl. lock-held in-flight removal and downgrade; mutation-checked) | TESTED (O-1 closed by DR-027) |
| Token hygiene (SEC-033) | Reset and invitation tokens single use, hashed, expiring, superseded on reissue; all failures give one generic 410 | `auth.int.test.ts`, `members.int.test.ts` | TESTED |
| Audit tampering (SEC-021) | `audit_events` append-only: `ob_app` has no UPDATE/DELETE grant; a trigger also blocks the migrator | `security.int.test.ts`; fresh-database check (`ob_app` DELETE → permission denied) | TESTED |
| Log leakage (SEC-020) | pino redaction allowlist; IP stored as a keyed hash reference | `security.int.test.ts` (T-040), `identity.test.ts` | TESTED |
| Unsafe configuration (SEC-024) | Boot-time validation; staging/production refuse HTTP origins, insecure cookies, dev mail, debug logs, weak Argon2, default DB passwords; messages never echo values | `config.test.ts` (T-076) | TESTED |
| Secrets in Git (SEC-019) | `.env` git-ignored; `npm run setup:env` generates random local values; secret scanner over every tracked/new file; CI uses per-run throwaway passwords | `scan-secrets.test.mjs` (T-075); scan of 273 files clean | TESTED |
| Supply chain (SEC-025) | Exact pins, lockfile, `allowScripts`, dependency review table enforced in CI, `npm audit` high gate | `check-deps-reviewed.mjs` (incl. negative check); audit: 0 production findings | TESTED; GitHub Actions not yet pinned to commit SHAs (open item) |
| Workers↔DB least privilege | Three roles: `ob_migrator` (DDL), `ob_app` (DML, no DDL), `ob_readonly`; app never holds DDL rights | Fresh-database check: `ob_app` CREATE TABLE → permission denied | TESTED |
| Container | Non-root `node` user, loopback-only port binding, migrations not run by the app image | `docker exec … id` → uid 1000; health check healthy | TESTED (local) |

New residual risks: in-memory login throttle (lost on restart, not shared across instances); exact-match password list; `'unsafe-inline'` styles in CSP; email delivery failure during registration surfaces as a 500 after the user row exists (dev-file transport only in M1; outbox planned).

## 9. M2 delta (2026-11-08, orders, CSV import, customer contact details)

New trust boundaries: **import file ↔ parser** and **generated export ↔ spreadsheet** (TB-6, operator-uploaded files, §2), plus new TB-1 browser ↔ API routes that carry customer PII. Same status words as §8. Evidence is local; GitHub CI has not run on this branch.

| Threat / requirement | M2 control | Evidence | Status |
|---|---|---|---|
| BOLA on orders, customers, imports (SEC-007, T-034) | Every route resolves the record inside the session's workspace; another workspace's id → the same 404 as a random id, in the API and the UI | `orders.int.test.ts` (read, change, note, reveal across workspaces), `imports.int.test.ts`, `access.int.test.ts`; E2E outsider test | TESTED |
| BFLA (SEC-008, T-033) | Route inventory (34 paths / 38 operations) with an access rule on each; negative 5-role matrix incl. import and reveal | `access.int.test.ts`, `orders.int.test.ts` "negative matrix" | TESTED |
| Property-level exposure of PII (SEC-009, FR-016, T-038) | The server masks phone and street for **every** role in list, detail and timeline payloads; full values only from the reveal endpoint, for OWNER and OPERATIONS_MANAGER; `no-store`; phone-suffix search limited to revealing roles (DR-032) | `orders.int.test.ts`: payloads of all 5 roles searched for the full phone and street | TESTED |
| PII harvesting via reveal (SEC-029) | Audited (`customer.pii.revealed`, no values in the audit row); per-user rate limit; a refused reveal returns nothing and is not audited | `orders.int.test.ts` reveal + rate-limit tests; rate-limit test fails when the limiter is removed (mutation check) | TESTED |
| PII in logs (SEC-020, T-040) | Redaction allowlist; order and import code logs ids and counts only | `orders.int.test.ts` "never logs customer names, phones or addresses" | TESTED |
| Hostile import files (SEC-022, T-062, T-064) | Size 5 MB, 5,000 rows, 50 columns, 2,000 chars per cell; binary/magic-byte rejection; strict UTF-8 / Windows-1256 decoding; RFC 4180 parser that only splits strings (nothing evaluated or used as a path); unknown columns ignored and reported | `csv-import.test.ts`, `imports.int.test.ts` "hostile and malformed files" | TESTED |
| Formula injection in exports (SEC-023, T-063) | Error report neutralizes cells starting with `= + - @`, TAB, CR or their full-width forms, with a leading apostrophe, quotes per RFC 4180, UTF-8 BOM, CRLF | `csv-import.test.ts`, `imports.int.test.ts`; E2E downloads the report | TESTED for the error report. Other exports do not exist yet. **M7 slice 7:** the orders, exceptions and returns exports use the same writer (`toCsv`); `m7-exports.int.test.ts` checks a `=HYPERLINK(…)` name and an `@SUM(…)` title — TESTED |
| Duplicate business effects (T-039) | Idempotency keys on create, notes, transitions, upload, commit; batch row lock; duplicate check repeated at commit; unique external identity per workspace and source; one committed batch per file hash | `orders.int.test.ts`, `imports.int.test.ts` (concurrent commits, overlapping files, retried commit) | TESTED |
| Lost updates (CLAUDE.md §6) | `expectedVersion` on edits, transitions, preview and commit → 409 `VERSION_CONFLICT`; one of two concurrent changes wins | `orders.int.test.ts`, `imports.int.test.ts` | TESTED |
| Tampering with history (SEC-021) | `order_status_history`, `order_revisions`, `notes` append-only by grant and trigger | `orders.int.test.ts` "the database refuses what the API refuses" | TESTED |
| Stored XSS via notes or imported text | Plain text only, rendered as React text (`whitespace-pre-wrap`); no HTML path | E2E: a note containing `<b>not html</b>` shows as literal text | TESTED |
| Retention of import files and raw rows (SEC-029, NFR-011) | Files and raw rows stored; **no purge job** (R-026) | — | NOT RUN (open) |

Residual risks added: R-026 (import retention), R-027 (unpaginated timeline). The M1 residuals E-1 (DB statement timeouts), E-2 (in-memory sign-in throttle) and E-4 (email failure after registration) are unchanged and still open.

## 10. M2 hardening delta (2026-11-09, mapping profiles, timeline cursor, focused review)

Evidence is local at the time of writing; GitHub CI on the new commits is reported in [M2_RELEASE_READINESS.md](milestones/M2_RELEASE_READINESS.md).

| Threat / requirement | Control | Evidence | Status |
|---|---|---|---|
| BOLA via mapping profile ids (SEC-007) | Profiles are read inside the session's workspace; a preview that names another workspace's profile gets the same 422 `NOT_FOUND` as an unknown id; the composite FK stops a cross-workspace link in the database | `mapping-profiles.int.test.ts` "permissions and isolation"; `access.int.test.ts` route inventory (35 paths / 40 operations) and role matrix | TESTED |
| BFLA on mapping profiles (SEC-008) | `order.import` on GET and POST; SUPPORT_AGENT, FINANCE, VIEWER → 403 | same | TESTED |
| Tampering with saved mappings (SEC-021) | Append-only by grant (`ob_app` SELECT/INSERT) and trigger (also blocks the migrator); a change is a new version | `mapping-profiles.int.test.ts` "database invariants" | TESTED |
| Lost or duplicated versions under concurrency | Advisory lock per profile name, unique `(workspace, kind, name, version)`, Idempotency-Key on POST | "concurrent saves … gap-free versions" (fails when the lock is removed); idempotent replay test | TESTED |
| Injection through profile names | Name trimmed, 1–80 characters, control characters refused by the API and a DB check; rendered as React text | validation test | TESTED |
| Timeline cursor tampering / cross-order use | HMAC-signed cursor in its own domain (`orders-timeline-cursor`), bound to the order; extra segments, forged or list cursors → 400 | `orders.int.test.ts` cursor rejection test | TESTED |
| Import batch state machine | A committed batch cannot be discarded, previewed or committed again (409 `ILLEGAL_TRANSITION`), counts unchanged | `imports.int.test.ts` | TESTED |
| Per-IP request limit (SEC-004) | 300 requests per minute per IP on the API | New `security.int.test.ts` "per IP address" (fails when the limit is lifted). The E2E server raises it because the whole browser suite shares 127.0.0.1 | TESTED |
| Raw PII in import rows and error report (SEC-009, SEC-021, SEC-029, TM-29) | DR-036: review list masked and minimized; error report needs reveal permission, shares the per-user reveal limit, audited without values; all import responses `no-store`; 3 sample rows kept for mapping | `import-pii.int.test.ts`: masked values for OWNER/OPS, 403 for other roles, 404 across workspaces, audit per download and none for refusals, the extra permission check, the shared limit, formula-safe cells, no PII in logs. Mutation checks: each control removed → a test fails | TESTED (R-028 mitigated) |
| Retention of import files, raw rows | No purge job | — | NOT RUN (open, R-026) |

Reviewed with no new finding: integer money paths, the outbox written inside each business transaction, CSV limits and formula neutralization, idempotency and `expectedVersion` handling, and the order-list cursor (all list timestamps are written with millisecond precision, so its millisecond keyset is exact).

## 11. M3 delta (2026-11-10, shipments, carrier statuses, exceptions, SLA, worker)

New attack surface: carrier-status CSV files (TB-6 again, new parser path), operator-edited status mappings, the exception commands (including bulk), business-calendar and SLA settings, and the worker ↔ DB boundary now that a worker actually runs (TB-4). No provider webhook exists yet (M6). Evidence is local on `feature/m3-shipments-exceptions`; GitHub CI has not run on it. Same status words as §8.

| Threat / requirement | M3 control | Evidence | Status |
|---|---|---|---|
| BOLA on carriers, shipments, events, exceptions (SEC-007, T-034, T-065) | Every route resolves the row inside the session's workspace; another workspace's carrier, shipment or exception answers exactly like an id that does not exist; composite `(workspace_id, id)` FKs stop cross-workspace links in the database | `shipments.int.test.ts` "scopes tracking numbers…" (cross-tenant carrier and shipment), `exceptions.int.test.ts` Action Center test ("another workspace cannot see or touch any of it") | TESTED |
| BFLA (SEC-008, T-033) | Route inventory now **61 paths / 70 operations**, each with one permission; bulk only OWNER/OPS; calendar and SLA writes only OWNER; status mappings OWNER/OPS | `access.int.test.ts` inventory; `exceptions.int.test.ts` calendar/SLA, bulk and role tests | TESTED |
| Property-level exposure (SEC-009) | FINANCE sees COD exceptions only (`categoriesVisibleTo`) in list, counts and detail; SUPPORT_AGENT contact reveal only while an active exception on that order is assigned to them (D6), still audited and rate limited | `exceptions.int.test.ts` "SUPPORT_AGENT scoped contact reveal", Action Center role test | TESTED |
| Lost updates and double claims (SEC-021, T-070) | `expectedVersion` on every exception, shipment, mapping and calendar write; claim uses a conditional update so exactly one of two concurrent claims wins (409 `ALREADY_CLAIMED`) | `exceptions.int.test.ts` "concurrent claim" | TESTED |
| Duplicate, replayed or out-of-order carrier events (T-023, T-068) | Fingerprint and provider-key unique indexes per workspace + carrier; FR-021 decision keeps old events as not applied; ambiguous terminal outcomes → `ORDERING_CONFLICT` for review, never silently applied | `shipments.int.test.ts` T-023 and T-068 tests; `decideEvent` unit cases | TESTED |
| Repeated delivery of internal events (DR-039) | One delivery job per (consumer, event) under a unique idempotency key; effect and `processed_events` marker commit together; rules re-read state before acting | `worker.int.test.ts` "relays each event once per consumer…"; `exceptions.int.test.ts` "rules re-check state before acting" | TESTED |
| Hostile carrier-status files (SEC-022) | Same size/row/column/cell limits, binary sniffing and RFC 4180 parser as order imports (shared `infra` code); values stored as text; nothing evaluated | `shipments.int.test.ts` "hostile carrier status files on the event-import route": ZIP bytes and JSON content type → 415, over 5 MB → 413, empty → 422, nothing stored; 5,001 rows → `TOO_MANY_ROWS`; a formula-like location is stored as the exact text, a control character is stripped, an over-long cell fails only its row (`CELL_TOO_LONG`). Shared parser also covered by `csv-import.test.ts` | TESTED |
| Tampering with history (SEC-021) | `status_mappings`, `shipment_events`, `exception_actions`, `processed_events` append-only by grant and trigger; `shipments` and `exceptions` guarded by update triggers | `exceptions.int.test.ts` "the database refuses what the API refuses (M3 tables)": runtime role denied UPDATE/DELETE on each history table and DELETE on exceptions; identity and breach-stamp triggers fire; append-only triggers also stop the migration role | TESTED |
| Stored XSS via notes, mapping codes, resolution notes | Plain text only, rendered as React text; codes normalized and length-checked | Web tests render user text as text; no HTML path exists | TESTED (by construction; no dedicated M3 XSS test) |
| Worker resource exhaustion / long transactions (E-1) | DR-042 role timeouts (worker statement 60 s, lock 10 s, idle-in-tx 60 s); relay is one set-based insert per batch with explicit transaction limits; job leases with owner-checked completion | `worker.int.test.ts`; M3 scale fixture (M3_REPORT) | TESTED |
| Secrets or PII in worker logs (SEC-020) | Job failures log id, type, attempts, outcome and error **name** only; tick failures log name and the first 200 characters of the message; stored `last_error` is sanitized | `worker.int.test.ts` "stores a sanitized error"; no log-capture test for M3 routes | PARTIAL |
| Abuse of bulk actions | ≤ 100 items, per-item authorization and version checks, per-item results (never all-or-nothing); Idempotency-Key | `exceptions.int.test.ts` bulk test (incl. > 100 → 422) | TESTED |
| Provider webhooks (TB-2) | Not built in M3 | — | NOT APPLICABLE (M6) |

Residual risks: E-1 is reduced (statement timeouts now exist) but not closed for the API under real load; E-2 (in-memory sign-in throttle), R-026 (import retention) unchanged. New items are in [12_RISK_REGISTER.md](12_RISK_REGISTER.md) "M3 updates".

## 12. M4 delta (2026-11-11, returns, inspections and refund decisions)

New attack surface: return requests and quantities (TB-1), review/receipt/inspection/resolution commands, money-like decision amounts, the return policy setting, a second worker consumer (TB-4) and a `RETURN_OVERDUE` sweep. No file upload (DR-008: no photos), no payment or provider call (DR-007). Evidence is local on `feature/m4-returns`; GitHub CI has not run on it. Same status words as §8.

| Threat / requirement | M4 control | Evidence | Status |
|---|---|---|---|
| BOLA on returns, items, notes, policy (SEC-007) | Every route resolves the return or order inside the session's workspace; another workspace's id answers like a random id; return items are checked against the return's own items (`UNKNOWN_ITEM`); composite `(workspace_id, id)` FKs from `returns`, `return_items`, `return_resolutions`, `return_events`, `exceptions.return_id` | `returns.int.test.ts` "keeps tenants apart: another workspace gets the same 404 as a random id" | TESTED |
| BFLA (SEC-008, T-033) | Route inventory **71 paths / 81 operations**, one permission each; FINANCE never approves eligibility, VIEWER never mutates, SUPPORT_AGENT cannot approve or record decisions; policy write OWNER only | `access.int.test.ts` inventory; `returns.int.test.ts` lifecycle (FINANCE/VIEWER/SUPPORT approve → 403), policy, notes; `m4-domain.test.ts` role × status matrix | TESTED |
| Scoped rights | SUPPORT_AGENT cancels only returns they created (`return.cancel` = S); delivery override only OWNER/OPS with a reason | "SUPPORT cancels only returns they created…"; "needs delivery evidence or a manager override with a reason" | TESTED |
| Over-allocation and races on quantities (FR-030, DB-04) | Order-item rows locked before counting; DB trigger re-checks Σ reserved ≤ delivered after every item insert and on reopen | T-045, T-046 (concurrent requests: exactly one 201), DB-04 bypass test, T-049 | TESTED |
| Lost updates (SEC-021) | `expectedVersion` on every return and policy write → 409 `VERSION_CONFLICT`; Idempotency-Key (UUID) on every POST | Policy version test; idempotent create replay test; E2E stale-screen cancel | TESTED |
| Money tampering (CLAUDE.md §7) | Amounts are strings of integer piasters parsed to `bigint`; caps computed in integer arithmetic (floor per return); DB checks: EGP only, non-negative, bounded, refund type needs a positive amount, other types none; decisions append-only, superseded only by a new revision | T-048 (item cap, shipping cap across returns), T-052; `m4-domain.test.ts` cap cases | TESTED |
| Misrepresenting money movement | No payment, refund or COD record is created; `moneyMoved: false` in API and outbox; UI says "Decision recorded — no money has been transferred." | Lifecycle test (outbox payload), E2E journey | TESTED |
| Tampering with history (SEC-021) | `return_events`, `return_resolutions`, `return_items` append-only/guarded by grant and trigger; `returns` identity immutable | "the database refuses what the API refuses (M4 tables, DB-08, SEC-021)" (runtime role and migration role) | TESTED |
| PII exposure (SEC-009) | Return list and detail use the shared `maskedCustomer` helper: name, masked phone, no street line; reveal stays on the order screen with its own permission and audit | Shared helper covered by M2 tests; `returns.int.test.ts` "a stale version is a 409 that changes nothing; contact details stay masked for every role" (list and detail for OWNER, SUPPORT_AGENT, FINANCE, VIEWER never contain the raw phone or street line) | TESTED |
| Stored XSS via reasons, notes, instructions | Plain text, length-limited, control characters refused by DB checks; rendered as React text | By construction; no dedicated XSS test | TESTED (by construction) |
| Worker consumer (TB-4) | `returns.shipment_progress` reads the shipment's new status and only moves an `APPROVED` return with that linked shipment to `RETURN_IN_TRANSIT`; idempotent through `processed_events`; never writes the shipment | "a linked return shipment moves the return to RETURN_IN_TRANSIT…" | TESTED |
| Statutory rights | Policy screen says it is the merchant's own policy, "not the customer's legal rights"; no legal entitlement is encoded | E2E policy step; web test | TESTED |

Residual risks unchanged from §11 (E-1, E-2, E-3, E-4, R-026). New items: [12_RISK_REGISTER.md](12_RISK_REGISTER.md) "M4 updates".

## 13. M5 delta (2026-11-15, COD reconciliation)

New attack surface: carrier statement CSV upload and parsing (import files↔parser), fee agreements, line decisions, statement and adjustment review, a CSV export (generated exports↔spreadsheets), a third worker consumer (`cod.refund_proposals`) and two COD exception rules. No money is moved: no payment, refund transfer, bank call, write-off or FX exists. Evidence is local on `feature/m5-cod`; CI evidence is in [M5_REPORT](milestones/M5_REPORT.md) §5.4.

| Threat / requirement | M5 control | Evidence | Status |
|---|---|---|---|
| BOLA on statements, lines, adjustments, settlement (SEC-007) | Every route resolves the record inside the session's workspace; composite `(workspace_id, id)` keys; manual matches only to shipments of the statement's carrier (`SHIPMENT_NOT_OF_CARRIER`) | `cod.int.test.ts` "another workspace cannot see or touch a statement, line or settlement"; "manual matches are capped … same-carrier only"; T-007 | TESTED |
| BFLA (SEC-008, T-033) | Route inventory **89 paths / 101 operations**, one permission each; OPERATIONS_MANAGER `cod.read` is scoped (S) to shipment settlement and gets 403 on statement, fee and adjustment reads; VIEWER and SUPPORT_AGENT have no COD access | `access.int.test.ts` matrix with `SCOPE_REFUSED`; "OPERATIONS_MANAGER sees only shipment-level settlement; VIEWER sees none" | TESTED |
| Separation of duties (SEC-010, DR-006, T-017) | API: statement approver ≠ importer; adjustment approver ≠ creator, or ≠ submitter for a system proposal. DB checks repeat both. The UI disables Approve with the reason; the API still decides | T-017 (API 403 and direct SQL); T-010 (system proposal: API 403 and direct SQL); web tests with mutation checks | TESTED |
| MFA step-up for approval (SEC-010) | Not built (DR-009, M7) | — | DEFERRED (M7) |
| Money tampering and ambiguity (CLAUDE.md §7) | Integer piasters (`bigint`); more than 2 decimals refused; absent ≠ 0; unknown fee, currency ≠ EGP, unconfigured deductions, missing identifier, status not collected and duplicates → `NEEDS_REVIEW`, never auto-matched; an unknown expectation can never be accepted (F-05); allocation cap trigger | T-001…T-016, T-019, T-020 (unit, property and API+DB) | TESTED |
| Races (SEC-021, T-013) | `expectedVersion` on every write; row locks on statement, line and shipments; Idempotency-Key on every POST | "two concurrent approvals have exactly one effect"; "concurrent manual matches never exceed the line amount" | TESTED |
| Tampering with finalized history (T-018) | Triggers freeze finalized statements, lines, allocations and adjustments; review events and runs append-only; snapshot SHA-256 on finalization | T-017/T-018 direct-SQL tests as the runtime role | TESTED |
| Malicious statement file (SEC-022) | Size and row limits, encoding and delimiter detection, row diagnostics; any invalid row blocks the commit; content is never executed | "parses exact amounts and refuses a file with any invalid row" | TESTED |
| Formula injection in export (T-063) | Cells starting with `=`, `+`, `-`, `@`, tab or CR are prefixed; amounts written as exact decimal text | `cod-rules.test.ts` export safety; "exports exact decimals with formula-safe text cells" | TESTED |
| Misrepresenting money movement | UI and API say decisions and adjustments move no money; refund proposals are DRAFT for FINANCE review | T-010; web copy | TESTED |
| Worker consumer (TB-4) | `cod.refund_proposals` is idempotent through `processed_events`; a later resolution revision discards only an unreviewed DRAFT proposal | T-010 | TESTED |

Residual: refund decisions recorded before M5 was deployed are not replayed into proposals (R-033). New items: [12_RISK_REGISTER.md](12_RISK_REGISTER.md) "M5 updates".

## 14. M6 delta (2026-11-16, WooCommerce integration and failed-job console)

New attack surface: a public webhook endpoint (TB-2 DF-3), outbound calls from the API and worker to a merchant-supplied store address (TB-2 DF-4), encrypted integration secrets, an inbox of raw storefront payloads with customer contact details, and a console that retries or discards jobs. OrderBridge never writes to the store. Evidence is local on `feature/m6-woocommerce`; INT-WOO-V01 ran against a local WooCommerce 11.3.0 only ([M6_INT_WOO_V01.md](milestones/M6_INT_WOO_V01.md)).

| Threat / requirement | M6 control | Evidence | Status |
|---|---|---|---|
| Forged webhook (TM-11, SEC-015) | base64 HMAC-SHA256 over the raw bytes, constant-time compare; missing or wrong signature → 401 and nothing stored; logs carry the request ID and a pseudonymized integration reference only | "T-022 refuses a missing or wrong signature and stores nothing"; INT-WOO-V01 O-10 (wrong secret on a real store: every delivery refused) | TESTED |
| Replay (TM-12, SEC-016) | Dedup key `topic:resource:payload_sha256`; older `date_modified` → `IGNORED_STALE`; same time, other content → `CONFLICT`; previous secret valid for 24 h after rotation only | T-021, T-023, T-024, T-025; "keeps the previous webhook secret valid for the grace window only" | TESTED |
| Tenant confusion (TM-14, SEC-015) | Tenant from the path `public_id` (32 random characters); payload tenant fields ignored; integration identity is workspace-scoped (composite keys) | T-026 | TESTED |
| Webhook flood / oversized body (TM-13) | 1 MB cap (413), content type (415), malformed JSON (400), per-IP rate limit; nothing stored on refusal | T-027 | TESTED |
| SSRF via store URL (TM-15, SEC-014) | https only; no credentials, path, port or IP literal; every DNS answer must be public (private, loopback, link-local, metadata, CGNAT, documentation, IPv6 equivalents refused, and IPv6 forms that embed or tunnel to IPv4: mapped, IPv4-compatible, NAT64 incl. local-use, 6to4, Teredo); the request connects to the address that was checked (DNS rebinding); redirects refused; re-checked on every backfill run. Development exception D-3 only for exact origins and refused at start-up outside `APP_ENV=development/test` | T-031 (unit: guard, pinned transport, rebinding, redirect, size); "re-checks the address on every run"; E2E: loopback refused on the field; config tests | TESTED |
| Hostile store responses (TM-16, SEC-017) | 10 s connect / 30 s total timeouts, 5 MB response cap, no redirects, JSON shape validated (Zod), page count capped (20 per run), amounts parsed as exact decimals, non-EGP quarantined | "WooCommerce client responses (FR-047)"; normalizer tests; real 11.3.0 fixture; size cap, unreachable store and "gives up on a store that accepts the request and never finishes (T-029 timeout)" in "T-031 pinned transport" | TESTED (the 10 s idle timeout has no separate test; the 30 s total limit does) |
| Secrets at rest and in transit (TM-20, TM-21, SEC-018) | AES-256-GCM with random nonce and key version; key from `INTEGRATION_ENCRYPTION_KEY` (outside the DB); previous keys readable for rotation; secrets never returned by the API or shown again in the UI; 503 when no key is configured; secret rows undeletable and immutable (trigger) | "integration secret box (SEC-018)"; "tests read access, stores secrets encrypted, never returns them"; "keeps inbox facts immutable and secrets undeletable for the application role"; secret scan | TESTED |
| BOLA / BFLA (SEC-007, SEC-008) | Integrations: OWNER manages, OPERATIONS_MANAGER reads health; jobs: OWNER and OPERATIONS_MANAGER; other workspaces → 404; route inventory 113 operations | "lets operations managers read health but not manage; hides other workspaces (BOLA)"; "roles: only OWNER and OPERATIONS_MANAGER"; `access.int.test.ts` | TESTED |
| Poison job / retry storm (TM-19, SEC-036) | Permanent failures quarantined at once; backoff capped at 15 min, 8 attempts; retry and discard only from DEAD/QUARANTINED under a status guard; idempotent; audited | `m6-jobs.int.test.ts` (7 tests incl. crash after commit and a three-way race) | TESTED |
| Personal data from storefronts (DR-014) | Inbox payloads are never returned by the API or shown in the UI; WooCommerce's own delivery log holds headers only | inbox list test "without payloads" | PARTIAL — 30-day payload redaction built in M7 slice 5 (`m7-retention.int.test.ts`); counsel review before any real store |
| HTTPS + Basic auth against a real store | Production path built and unit-tested with injected transports; the local check used the development HTTP origin with OAuth 1.0a | — | NOT RUN against a real store |

Residual: one WooCommerce version on a fresh local install; no merchant store, tunnel or public URL was used. New items: [12_RISK_REGISTER.md](12_RISK_REGISTER.md) "M6 updates".

## M7 slice 7 delta (2026-11-18): list exports (FR-052)

Boundary **generated export ↔ spreadsheet** (TB-6) now covers three more files, and **browser ↔ API** gains three PII-bearing downloads.

| Threat | Mitigation | Evidence | Status |
|---|---|---|---|
| Bulk harvesting of customer contact details | Masked by default; full phone and street line only on an explicit `includeContact=true` from OWNER or OPERATIONS_MANAGER (the roles that may reveal); every export audited with the opt-in and filter names; per-user rate limit 20 per 15 min | "adds the full phone and the order’s street line only on opt-in…", "slows down repeated exports per user (429)" | TESTED. Residual: the rate limit is in memory per process (R-023, slice 9); an OWNER or manager can still export up to 5,000 contacts per request by design |
| FINANCE reading operational lists through `export.create` | Scope check: FINANCE `S` covers COD statement exports only; orders/exceptions/returns exports answer 403 | T-033 matrix (scope-refusal rows) | TESTED |
| Cross-tenant rows in an export | Each export walks the screen's list query, which is workspace-scoped; contact lookup also filtered by workspace | "never includes another workspace’s orders" | TESTED |
| Filter values (names, phone digits) leaking into the audit log | Audit summary stores filter names only | export audit assertions (`filters: 'q'`) | TESTED |
| Resource exhaustion by large exports | 5,000-row cap checked before any file is built; 500-row internal pages | "exports 5,000 rows, refuses 5,001…" | TESTED |
| Cross-site GET starting an export | Downloads go to the signed-in user's own browser (CORS blocks reading); still audited. Same as the M5 COD export | — | ACCEPTED (documented) |

## M7 slice 9 delta (2026-11-18): security hardening

No new trust boundary. Changes at **browser ↔ API** (throttles, headers, cookies), **API ↔ database** (two new tables) and **API/worker ↔ logs**.

| Threat | Mitigation | Evidence | Status |
|---|---|---|---|
| Object-level access across workspaces (API1:2023 BOLA) through record ids in paths or bodies | Every lookup is scoped by the session's workspace; unknown and foreign ids answer alike | `m7-bola.int.test.ts`: 69 route calls with real Workspace B ids vs random ids, whole response bodies equal with ids masked, every workspace-scoped row of B unchanged; mutation (workspace filter dropped from one adjustment lookup) caught | TESTED. Timing differences not measured |
| Password guessing spread over API instances or across a restart (R-023) | Throttle and lock state in `auth_throttle`, one row lock per key; in-flight attempts counted; a crashed attempt's slot expires after 60 s | `m7-throttle.int.test.ts` (two instances, restart, burst ≤ 5 checks, lease); mutation (in-flight attempts ignored) caught: 13 checks ran | TESTED |
| Credential, reveal and export limits reset by a restart or multiplied by instances | Counters in `rate_limit_counters` (atomic upsert); a database error refuses the request | shared-budget test (two instances + restart); `RATE_LIMIT_NAMESPACE` refused in staging/production (config unit test) | TESTED. Residual: the per-IP and per-user budgets on every request stay per process |
| Throttle table filled with rows for invented emails | Per-IP credential limit (30 per 15 min) bounds the rate; daily retention deletes idle rows through a `SECURITY DEFINER` function; the worker role has no other access | retention test | TESTED |
| Customer data in logs through error messages (database client errors quote call arguments) | `errorForLog`: first line only for database client errors, emails and long digit runs masked, stack frames without the message; used by the API error handler, the worker tick, background tasks and bulk exception actions | `log-redaction.test.ts` (fixture of the error format, not a real failing call); `m7-log-redaction.int.test.ts` | TESTED |
| Unsafe production start | Config refusal at boot names settings only | real process start (T-076) | TESTED |
| Container breakout or tampering | Image runs as `node`; compose adds read-only root, `/tmp` tmpfs, `no-new-privileges`, all capabilities dropped | `docker compose config` validates; **container not started, Trivy image scan NOT RUN** (base image and a fresh vulnerability database need downloads, awaiting approval) | PARTIAL |
| Vulnerable dependencies | `npm audit` gate | **Fails today**: 16 advisories (8 high) in build and test tooling only (`npm ls --omit=dev` finds none at runtime); `picomatch` has no fixed release (R-057) | OPEN, owner decision |
