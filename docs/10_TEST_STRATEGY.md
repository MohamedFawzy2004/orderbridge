# 10 — Test Strategy

| Field | Value |
|---|---|
| Status | **APPROVED BASELINE** (M0, owner 2026-11-08) — **no test has been written or run**. Every test below is PLANNED / NOT RUN. |
| Date | 2026-11-08 |
| Inputs | [02](02_REQUIREMENTS.md), [03](03_USER_STORIES.md), [09](09_SECURITY_THREAT_MODEL.md), [reference/07](reference/07_QUALITY_SCORECARD_AND_RELEASE_GATES.md), [reference/09 §C–§D](reference/09_SECURITY_DATA_INTEGRATIONS_SPEC.md) |
| Tooling (CLAUDE.md §4) | Vitest, Supertest, React Testing Library, Playwright, axe, real PostgreSQL |

## 1. Principles

1. Integration tests hit a **real PostgreSQL** test database (constraints, triggers, transactions, locks). Mocks may complement, never replace.
2. Test doubles for providers (WooCommerce local instance, simulated carrier) are **labelled** and never reported as live-provider evidence.
3. A skipped test is NOT RUN, never PASSED. Flaky tests are tracked, not deleted.
4. Each report states: command, environment, DB version, browser versions, commit SHA, counts passed/failed/skipped.
5. Green unit tests ≠ provider correctness, accessibility, deployed behaviour or production readiness (CLAUDE.md §11).

## 2. Test pyramid and categories

| Layer | Tool | Scope | Target share / gate |
|---|---|---|---|
| Unit (pure) | Vitest | State-machine transition functions, money arithmetic/parsing, SLA calendar, mapping normalizers, matching criteria | ≥ 90% branch on `state-machines`, `money`, `sla`, `matching` (NFR-020) |
| Property-based | Vitest + fast-check (dependency approved in M1) | Money conservation, no double allocation, legal-graph invariants under random event sequences | T-020 + per machine |
| Integration (API + DB) | Vitest + Supertest + PostgreSQL | Every endpoint: happy path, validation, permission denial, tenant isolation, conflicts | Route inventory 100% covered by T-033/T-034 |
| Concurrency | Vitest + parallel DB connections | Claims, approvals, return caps, allocations, job claiming | T-013, T-046, T-070, T-030 |
| Contract | Vitest | Provider normalizers vs fixtures; OpenAPI drift | M6 |
| Component | React Testing Library | Forms, tables, status badges, error states | per slice |
| E2E | Playwright (Chromium, Firefox, WebKit) | Core journeys per role | M7: all three engines |
| Accessibility | axe (Playwright) + manual | WCAG 2.2 AA applicable checks; keyboard; screen-reader sample | T-053…T-060 |
| Performance | In-process request timing on the opt-in scale fixture (M7: no load tool added; k6/autocannon and Lighthouse not used) | NFR-001…NFR-003 on fixture | T-073 |
| Recovery | scripts | Isolated restore drill | T-074 |

## 3. Risk-weighted edge-case matrix

Risk weight: **H** = financial/security/tenant impact, **M** = workflow correctness, **L** = cosmetic. Minimums required by the M0 master prompt: ≥ 40 total, ≥ 12 financial, ≥ 8 webhook, ≥ 8 auth/tenant, ≥ 6 returns, ≥ 6 UI/a11y. This matrix has **74** edge cases: financial 20, webhook/sync 12, auth/tenant 12, returns 8, UI/a11y 8, import/shipment/exception/ops 14. Section 3.7 adds 4 CI gate checks (T-075…T-078) for M1 controls that previously had no test; they are not edge cases and are not counted above.

### 3.1 Financial / COD (T-001 … T-020)

Vectors T-001…T-016 are the 16 cases in [reference/09 §C](reference/09_SECURITY_DATA_INTEGRATIONS_SPEC.md); fictional EGP; fee agreement model `COLLECT_FULL_DEDUCT_FEES` unless stated.

| ID | Case | Inputs | Expected | Risk | Layer | Req |
|---|---|---|---|---|---|---|
| T-001 | Simple exact | COD 100000, fee 5000 (agreement), net 95000 | Line `MATCHED`; shipment `COMPLETE` | H | API+DB | FR-039, FR-040 |
| T-002 | Short payout | expected 95000, net 90000 | `NEEDS_REVIEW` (`AMOUNT_SHORT`); after FINANCE marks final → `SHORT_PAID`; no write-off | H | API+DB | FR-039 |
| T-003 | Overpayment | expected 95000, net 98000 | `NEEDS_REVIEW` (`AMOUNT_OVER`); settlement `OVERPAID` after decision | H | API+DB | FR-039 |
| T-004 | Unknown fee | COD 100000, no agreement, net 95000 | `NEEDS_REVIEW` (`FEE_UNKNOWN`); fee not assumed | H | API+DB | FR-038 |
| T-005 | Partial payouts | expected 95000; lines 50000 then 45000 (two statements) | after 1st: `PARTIAL`; after 2nd: `COMPLETE`; Σ allocations = 95000; no double allocation | H | API+DB | FR-040 |
| T-006 | Repeated payout line | same statement line key submitted twice / same file twice | counted once; second flagged `DUPLICATE_LINE` / file blocked | H | API+DB | FR-037 |
| T-007 | Same tracking in different carriers/workspaces | `ABC123` in carrier A (ws1), carrier B (ws1), carrier A (ws2) | identities scoped; no auto-merge; each matches only its own | H | API+DB | FR-018 |
| T-008 | Wrong currency | line currency `USD` | `NEEDS_REVIEW` (`CURRENCY_MISMATCH`); never `MATCHED`; no FX | H | API+DB | FR-039 |
| T-009 | Negative payout | line net −10000 | `NEEDS_REVIEW` (`NEGATIVE_AMOUNT`); only resolvable via adjustment/reversal decision; audited | H | API+DB | FR-042 |
| T-010 | Return after paid | finalized 95000; later refund decision on return | proposed adjustment linked to original line; original unchanged; batch → `CORRECTED_BY_ADJUSTMENT` after adjustment finalized | H | API+DB | FR-034, FR-042 |
| T-011 | Unknown delivery status | shipment `IN_TRANSIT`/`UNKNOWN`, line present | `NEEDS_REVIEW` (`STATUS_NOT_COLLECTED`) | H | API+DB | FR-039 |
| T-012 | Statement corrected | corrected statement linked to original | appended; original kept; differences become adjustments; no silent replace | H | API+DB | FR-037 |
| T-013 | Two approvers race | two FINANCE users approve same version concurrently | exactly one `APPROVED` event; other 409 `VERSION_CONFLICT` or idempotent replay | H | Concurrency | FR-043 |
| T-014 | Unconfigured tax/discount | line has VAT column non-zero | `NEEDS_REVIEW` (`UNCONFIGURED_DEDUCTION`) | H | API+DB | FR-038 |
| T-015 | Shared customer name/phone | 2 orders same customer, line without tracking | never matched by name/phone; `MISSING_IDENTIFIER` | H | API+DB | FR-039 |
| T-016 | Missing statement identifier | line without tracking or shipment ID | `NEEDS_REVIEW`; manual match requires reason | H | API+DB | FR-041 |
| T-017 | Separation of duties | importer attempts approve | 403 `SEPARATION_OF_DUTIES`; DB check also rejects direct update | H | API+DB | FR-043 |
| T-018 | Edit after finalize | update line/allocation of finalized batch via API and via direct SQL as app role | API 409; DB trigger raises | H | DB | FR-043 |
| T-019 | Exact parsing and fee rounding | `950.005`; `1.234,50` with comma profile; Arabic-Indic digits; 2.5% fee on 99999 | 3-decimal row rejected; separators per profile; digits normalized with flag; fee `(99999×250+5000)/10000 = 2500` | H | Unit | FR-037, NFR-019 |
| T-020 | Property: conservation | random lines/allocations/adjustments | Σ allocations per line ≤ line amount; no line allocated twice; settlement status consistent with amounts | H | Property | FR-040 |

### 3.2 Webhooks and sync (T-021 … T-032)

| ID | Case | Expected | Risk | Layer | Req |
|---|---|---|---|---|---|
| T-021 | Same webhook delivered 3× | one inbox row; one business effect; 200 each time | H | API+DB | FR-046 |
| T-022 | Invalid / missing signature | 401; nothing persisted except metric | H | API | FR-046 |
| T-023 | Out-of-order events (old `IN_TRANSIT` after `DELIVERED`; old order revision after newer) | stored `not applied` / `IGNORED_STALE`; state unchanged | H | Worker+DB | FR-021, FR-046 |
| T-024 | Same order and same `date_modified`, different payload | inbox status `CONFLICT`; not applied; flagged; no silent overwrite | H | API+DB | FR-046 |
| T-025 | Event with no provider ID | fingerprint dedup; documented collision behaviour verified | M | Worker+DB | FR-046 |
| T-026 | Two tenants, same event ID / payload claims other tenant | isolated by integration; payload tenant ignored | H | API+DB | FR-046 |
| T-027 | 10 MB body; malformed JSON; wrong content type | 413 / 400 / 415 without crash; worker never sees it | H | API | FR-046 |
| T-028 | Outage then backfill | missed orders ingested once; cursor resumes; overlap window dedups | H | Worker+DB | FR-047 |
| T-029 | Provider 429 with `Retry-After`; 5xx; timeout | backoff respects header; bounded attempts; no hot loop | M | Worker | FR-047 |
| T-030 | Poison job; worker crash after commit before completion mark; operator retries | poison quarantined, others continue; re-run is no-op; repeated retries no double effect | H | Worker+DB | FR-048 |
| T-031 | SSRF store URLs | `http://`, `127.0.0.1`, `10.x`, `169.254.169.254`, `[::1]`, DNS rebinding to private IP, redirect to internal → all refused | H | API | FR-045 |
| T-032 | Secret rotation / expired credential / ping topic | old secret accepted only in grace window; 401 on credentials → `CREDENTIAL_ERROR`; ping stored `IGNORED` | M | API+Worker | FR-045, FR-046 |

#### 3.2.1 M6 results (2026-11-16, local on `feature/m6-woocommerce`, real PostgreSQL 18)

Files: `apps/api/test/unit/m6-integrations.test.ts` (secret box, configuration, SSRF guard, pinned transport, WooCommerce client, normalizer, real 11.3.0 fixture), `apps/api/test/integration/integrations.int.test.ts` (connect, webhooks), `m6-processor.int.test.ts` (ingestion), `m6-backfill.int.test.ts` (sync), `m6-jobs.int.test.ts` (failed-job console), `e2e/integrations.e2e.ts` (browser), `e2e/woocommerce-local.e2e.ts` (INT-WOO-V01, opt-in, local WooCommerce 11.3.0 only). Counts are in [M6_REPORT](milestones/M6_REPORT.md).

| Test | Evidence | Status |
|---|---|---|
| T-021 duplicate delivery | API "T-021 stores the same delivery once and answers 200 every time"; INT-WOO-V01 O-5 (`order.updated` beside `order.created` stored, no second effect) | PASS |
| T-022 bad signature | API "T-022 refuses a missing or wrong signature and stores nothing"; INT-WOO-V01 O-10 (a real store with the wrong secret) | PASS |
| T-023 older revision | Worker+DB "T-023: an older revision after a newer one is IGNORED_STALE and changes nothing" (orders; shipment ordering was T-023's M3 half) | PASS |
| T-024 same time, other content | "T-024: same date_modified with different content is CONFLICT, not applied, and flagged" | PASS |
| T-025 no delivery ID | "T-025: without a delivery ID, the payload fingerprint deduplicates; other content is kept"; collision caveat in docs/08 §4 | PASS |
| T-026 tenant confusion | API "T-026 isolates tenants by integration…" | PASS |
| T-027 hostile bodies | API "T-027 refuses an oversized body, malformed JSON and a wrong content type without storing" (cap is 1 MB, so 1 MB + 1 byte is used, not 10 MB) | PASS |
| T-028 outage and backfill | "ingests missed orders once, resumes from the cursor and absorbs the overlap window"; paging, page limit and schedule tests; INT-WOO-V01 O-9. M7 (R-040): "an order edited during the run does not make the run skip the next one" (fails on the offset code: order 51 missing) | PASS |
| T-029 429 / 5xx / timeout | "honours Retry-After, backs off, opens SYNC_FAILURE after 3 failures…" (exact delays); unit "honours Retry-After on 429, capped at 15 minutes"; refused keys test; unit "gives up on a store that accepts the request and never finishes (T-029 timeout)" (30 s total limit, TIMEOUT is transient; fails when the limit is changed). M7 (R-042): unit table of 403 bodies (7 cases) and integration "a firewall 403 is retried and keeps the keys; WordPress refusing the key is CREDENTIAL_ERROR" | PASS |
| T-030 poison job, crash, retries | `m6-jobs.int.test.ts`: quarantine at once; crash after commit is a no-op; retry once; two operators racing; discard | PASS |
| T-031 SSRF | Unit "T-031 store URL guard" and "T-031 pinned transport" (private ranges, IPv6, DNS failure, rebinding, redirect, size); API refuses a redirecting store; backfill re-check; E2E loopback refused on the field | PASS |
| T-032 rotation / credentials / ping | API grace window, "T-032 stores a signed ping…", REST key rotation; backfill "refused keys: CREDENTIAL_ERROR…"; INT-WOO-V01 O-2 (real unsigned ping) | PASS |

Real-store evidence is local only: [M6_INT_WOO_V01](milestones/M6_INT_WOO_V01.md). HTTPS with Basic auth and queued delivery on a real store were **NOT RUN**.

### 3.3 Authentication, authorization, tenancy (T-033 … T-044)

| ID | Case | Expected | Risk | Layer | Req |
|---|---|---|---|---|---|
| T-033 | 5 roles × every route (generated from route inventory) | matrix in [02 §5](02_REQUIREMENTS.md#5-permission-matrix-proposed-default--dr-019) exactly; deny by default | H | API | FR-007 |
| T-034 | Cross-tenant IDs for every resource type | 404; no data; no timing/body difference vs nonexistent. **M7 slice 9:** every workspace route called through Workspace A with real Workspace B ids in the path and in body references (bodies generated from each route's schema, four hand-written); same response as random ids, B's rows unchanged (`m7-bola.int.test.ts`; timing not measured) | H | API | FR-007 |
| T-035 | Member removed / role changed mid-session; last owner | next request reflects change; exceptions unassigned; last-owner 409 | H | API+DB | FR-006 |
| T-036 | Login enumeration, throttling, lockout | identical responses; throttle per account and IP; audit. **M7 slice 9 (R-023):** lock shared by two app instances and kept after a restart; a 16-request burst over two instances runs at most 5 password checks; a crashed attempt's slot expires (`m7-throttle.int.test.ts`) | H | API | FR-001 |
| T-037 | Invitation expired / revoked / reused / accepted by an account whose verified email differs from the invited email; reset token reused | 410 / rejected; no membership; sessions revoked after reset | H | API | FR-003, FR-005 |
| T-038 | PII masking per role; reveal audit; reveal rate limit | FINANCE/VIEWER never receive full PII; SUPPORT only when assigned; audit row per reveal | H | API | FR-016 |
| T-039 | Idempotency replay and key reuse | same key+body → same response; different body → 422 | H | API+DB | NFR-013 |
| T-040 | Log redaction | captured logs contain no cookie, token, signature, phone, address, secret. **M7 slice 9:** order phone/address, REST keys, webhook secret and signatures (`m7-log-redaction`); error objects sanitized (`log-redaction.test.ts`) | H | API | NFR-008 |
| T-041 | Audit immutability | `UPDATE`/`DELETE` as `ob_app` fails | H | DB | FR-008 |
| T-042 | Anonymization | PII tombstoned; financial facts + audit retained; idempotent. Implemented M7: `m7-retention.int.test.ts` (4 anonymization tests: tombstone + redaction + audit + idempotency, finalized COD lines unchanged, import rows of that customer only, OWNER-only / confirmation / tenant 404 / MFA step-up; 5 retention tests: inbox 30 days, one-way redaction in the database, imports 90 days, sessions and audit, privileges; 1 sweep audit test), web `orders.test.tsx` (2). 12 of 14 mutations caught; the 2 survivors are each blocked by a second layer (service permission re-check; inbox check constraint) | H | API+DB | FR-054 |
| T-043 | CSRF missing/wrong token; foreign Origin; mass-assignment fields (`workspaceId`, `status`, `approvedByUserId`); stored XSS payload in a note | 403 / 422 `UNKNOWN_FIELD`; no change; note rendered as plain text | H | API+E2E | SEC-006, SEC-011, SEC-012, FR-017 |
| T-044 | MFA enforcement for approvals when policy on | 401 `MFA_REQUIRED`; after verification allowed. Implemented M7: `m7-mfa.int.test.ts` (17, incl. all 11 gated requests, expiry, roles, replay, lock), `m7-totp.test.ts` (RFC 6238/4226 vectors), web `mfa.test.tsx` (14), `e2e/mfa.e2e.ts` (enrol, policy, recovery-code sign-in, disable, not-enrolled prompt). The enrolled step-up prompt is not covered in E2E (needs a 15-minute wait) | H | API+E2E | FR-010 |

### 3.4 Returns (T-045 … T-052)

| ID | Case | Expected | Risk | Layer | Req |
|---|---|---|---|---|---|
| T-045 | Partial return cap | delivered 3, active 1 → request 3 refused; request 2 allowed | H | API+DB | FR-030 |
| T-046 | Concurrent requests for last units | exactly one succeeds (lock + trigger) | H | Concurrency | FR-030 |
| T-047 | Received > approved | 422 | M | API | FR-033 |
| T-048 | Refund decision > cap; shipping refund separate | 422; cap computation correct with discounts | H | API | FR-034 |
| T-049 | Reopen rejected/cancelled | re-validates caps under lock | M | API+DB | FR-035 |
| T-050 | Cancel after received | 409 `ILLEGAL_TRANSITION` | M | API | FR-035 |
| T-051 | Resolution without inspection when required | 409 | M | API | FR-034 |
| T-052 | Exchange instruction & refund decision semantics | no order or payment created; response `moneyMoved: false`; UI copy present | M | API+E2E | FR-034 |

### 3.5 UI and accessibility (T-053 … T-060)

| ID | Case | Expected | Risk | Layer | Req |
|---|---|---|---|---|---|
| T-053 | axe scan on every screen and key states (empty, error, drawer open) | 0 serious/critical violations | M | E2E | NFR-005 |
| T-054 | Keyboard-only Action Center triage (claim, open, resolve, close drawer) | completes without mouse; focus visible and returns to row | H | E2E + manual | FR-024 |
| T-055 | Dialog/drawer focus management | trap, `Esc`, return focus, labelled | M | E2E | NFR-005 |
| T-056 | Live-region announcements for async results | polite announcements per design system §6 | M | E2E + manual SR | NFR-005 |
| T-057 | Breakpoints 360/390/768/1024/1440/1920 and 200%/400% zoom | no lost actions; no page-level horizontal scroll | M | E2E + screenshots | NFR-006 |
| T-058 | RTL / pseudo-locale on 4 key screens | layout mirrored per rules; LTR tokens isolated | M | E2E | NFR-007 |
| T-059 | Reduced motion | no transform animations | L | E2E | NFR-005 |
| T-060 | Non-colour status and contrast tokens | every badge has icon + text; computed contrast ≥ targets | M | Unit + E2E | NFR-005 |

### 3.6 Imports, shipments, exceptions, operations (T-061 … T-074)

| ID | Case | Expected | Risk | Layer | Req |
|---|---|---|---|---|---|
| T-061 | Order CSV duplicates within file / vs existing | flagged; never overwritten | H | API+DB | FR-012 |
| T-062 | Malformed CSV: BOM, Windows-1256, ragged rows, wrong delimiter, missing required columns | diagnostics; no partial commit in all-or-nothing | M | API | FR-012 |
| T-063 | Formula injection in export (`=`, `+`, `-`, `@`, tab, CR) | neutralized | H | Unit+API | FR-044, FR-052 |
| T-064 | Oversized / malicious file: 50 MB, 1M rows, zip renamed `.csv`, 10k-char cell | rejected early; memory bounded | H | API | SEC-022 |
| T-065 | Tracking uniqueness scoping | per workspace + carrier account | M | DB | FR-018 |
| T-066 | Unmapped status then mapping added | one exception per code; re-evaluation explicit; past events unchanged | M | Worker+DB | FR-020 |
| T-067 | Cancel after handover | `CANCEL_REQUESTED` + exception; shipment unchanged | H | API+DB | FR-015 |
| T-068 | Delivery reversed | S4 applied; `DELIVERY_REVERSED` S1; COD allocations flagged | H | Worker+DB | FR-021 |
| T-069 | Exception lifecycle incl. duplicate rule trigger, reopen ≤/> 30 days | one active per incident key; rules per §6.3 | M | API+DB | FR-022, FR-026 |
| T-070 | Concurrent claim | one assignee; other 409 `ALREADY_CLAIMED` | H | Concurrency | FR-025 |
| T-071 | SLA across DST change, holiday, Friday closure | due times correct in `Africa/Cairo`; breach flag never cleared | M | Unit | FR-027 |
| T-072 | Demo guards | demo flag refused on DB with non-demo workspace; outbound disabled; banner visible; reset restores seed | H | API+E2E | FR-053 |
| T-073 | Performance fixture | NFR-001…NFR-003 measured and reported with machine spec. **M7 slice 8: run, all three targets met server side ([M7_PERFORMANCE](milestones/M7_PERFORMANCE.md)); browser end-to-end at volume NOT RUN** | M | Perf | NFR-001 |
| T-074 | Backup → isolated restore drill | counts, constraints, checksums match; secrets procedure works. **M7 slice 10: RUN twice, PASS with 0 differences (dev database; test database at 369,491 rows after the scale fixture); tamper refused before restore; upgrade rehearsal on the restored copy ([11 §6.2](11_DEPLOYMENT.md))**. Scheduled backups and a hosted restore NOT RUN | H | Ops | NFR-009 |

### 3.7 CI gate checks for M1 controls (T-075 … T-078)

Added in the M0 final review so that every M1 P0 control has a named, failing-capable check.

| ID | Check | Expected | Risk | Layer | Req |
|---|---|---|---|---|---|
| T-075 | Secret scanning in CI and pre-commit on a seeded fake secret | build fails on the planted fixture; real history scan clean | H | CI | SEC-019 |
| T-076 | Boot-time configuration validation | production mode refuses debug flags, default/missing secrets, missing HTTPS settings; error output has no stack or SQL. **M7 slice 9:** a real `src/server.ts` process with unsafe production settings exits 1, naming the settings, without the secret value, stack frames or connection string; a valid production config sends HSTS and `Secure; HttpOnly; SameSite=Lax` cookies (`m7-production-start`) | H | Unit + CI | SEC-024 |
| T-077 | Supply-chain gate | lockfile present and unchanged by install; dependency vulnerability scan runs; new dependency without review note fails the check | M | CI | SEC-025 |
| T-078 | Module-boundary lint | import from another module's internals fails lint | M | CI | NFR-016 |

## 4. Coverage of the 16 COD vectors

| reference/09 §C case | Test |
|---|---|
| Simple exact | T-001 |
| Short payout | T-002 |
| Overpayment | T-003 |
| Unknown fee | T-004 |
| Partial payouts | T-005 |
| Repeated payout line | T-006 |
| Same tracking ID in different providers | T-007 |
| Wrong currency | T-008 |
| Negative payout | T-009 |
| Return after paid | T-010 |
| Unknown delivery status | T-011 |
| Statement corrected | T-012 |
| Two finance approvers race | T-013 |
| Fee tax/discount | T-014 |
| Multiple orders share customer | T-015 |
| Missing statement ID | T-016 |

16 / 16 covered.

### 4.1 M5 results (2026-11-15, local on `feature/m5-cod`, real PostgreSQL 18)

Files: `packages/contracts/src/cod-rules.test.ts` (unit and fast-check property tests), `apps/api/test/integration/cod.int.test.ts` (API+DB), `apps/web/src/pages/cod/cod.test.tsx` (screens), `e2e/cod.e2e.ts` (browser). Counts are in [M5_REPORT](milestones/M5_REPORT.md) §5.

| Test | Evidence | Status |
|---|---|---|
| T-001 simple exact | Unit "T-001 simple exact"; API "matches an exact payment and nothing else (T-001)"; E2E journey | PASS |
| T-002 short payout | API "sends every ambiguous or unsafe line to NEEDS_REVIEW…" (`AMOUNT_SHORT`); "a short payout marked final is SHORT_PAID…, with no write-off" | PASS |
| T-003 overpayment | Same two API tests (`AMOUNT_OVER`, then `OVERPAID` after acceptance and finalization) | PASS |
| T-004 unknown fee | Unit; API "never assumes a fee … (T-004)": `FEE_UNKNOWN`, `EXPECTATION_UNKNOWN`, accept and forced match refused | PASS |
| T-005 partial payouts | Unit; API "settles a shipment paid across two statements (T-005…)": `PARTIAL` then `COMPLETE`, Σ = 95000 | PASS |
| T-006 repeated line | API "flags duplicates across statements and inside one file…"; "refuses the same file twice unless it is imported as a correction" | PASS |
| T-007 same tracking, other carrier or workspace | API "the same tracking number under another carrier or workspace matches only its own shipment" (found and fixed R-035) | PASS |
| T-008 wrong currency | Unit; API `CURRENCY_MISMATCH`, never matched, no FX | PASS |
| T-009 negative payout | Unit; API `NEGATIVE_AMOUNT` → NEEDS_REVIEW; resolvable by adjustment (carrier-correction test) | PASS |
| T-010 return after payout | API "a refund decision proposes a linked adjustment; the finalized statement is never edited" incl. SoD by API and DB | PASS |
| T-011 unknown delivery status | Unit; API `STATUS_NOT_COLLECTED` | PASS |
| T-012 statement corrected | API "a corrected statement is appended; the original stays finalized and nothing counts twice"; differences via adjustments ("a finalized carrier correction reverses the shipment…") | PASS |
| T-013 two approvers race | API "two concurrent approvals have exactly one effect (T-013)" | PASS |
| T-014 unconfigured deduction | Unit; API `UNCONFIGURED_DEDUCTION` | PASS |
| T-015 shared customer | Matching has no name or phone path (by construction); API line without tracking → `MISSING_IDENTIFIER` | PASS |
| T-016 missing identifier | API `MISSING_IDENTIFIER`; manual match needs a reason of at least 3 characters (request schema; no dedicated negative API test) | PASS |
| T-017 separation of duties | API 403 and direct SQL as the runtime role (statements); system-proposal variant in T-010; web disables Approve | PASS |
| T-018 edit after finalize | API 409; direct SQL refused by triggers (lines, statements, allocations, review events) | PASS |
| T-019 exact parsing and fee rounding | Unit (3 decimals refused, separators, Arabic-Indic digits, 2.5 % of 99999 = 2500 half-up); API comma profile | PASS |
| T-020 conservation | fast-check properties in `cod-rules.test.ts`; DB cap under concurrent manual matches | PASS |
| T-063 formula injection | Unit export safety; API "exports exact decimals with formula-safe text cells". M7 slice 7: `m7-exports.int.test.ts` (orders name `=HYPERLINK(…)`, exception title `@SUM(…)`, phone `+20…` prefixed) | PASS |

## 5. Performance fixtures and thresholds

| Fixture | Content | Purpose |
|---|---|---|
| `perf-5k` | 3 workspaces; target workspace 5,000 orders, 3,000 shipments, ~12,000 shipment events, 600 exceptions (mixed states), 300 returns, 10 statements × 300 lines | NFR-001/002 |
| `import-5k` | 5,000-row order CSV, 50 columns, mixed valid/invalid | NFR-003 |
| `noisy-neighbour` | second workspace with 20,000 orders | tenant index selectivity |

| Metric | Baseline threshold | Aspirational | Reporting rule |
|---|---|---|---|
| List API p95 (server) | ≤ 500 ms | ≤ 300 ms | after warm-up; ≥ 3 runs; machine CPU/RAM/OS/Node/PostgreSQL versions disclosed |
| Action Center first page p95 | ≤ 1 s | ≤ 600 ms | desktop Chrome unthrottled + throttled separately |
| CSV preview 5k rows | ≤ 30 s | ≤ 10 s | file size reported |
| Lighthouse (login, Action Center) | ≥ 90 mobile performance when feasible | — | ≥ 3 runs, median; lab only (not field data) |
| CLS | ≤ 0.1 | — | — |

All thresholds are DOCUMENTED HYPOTHESES (reference/07). Missing the aspirational target is not a failure; missing the baseline is reported as FAILED with analysis.

## 6. Test data and doubles

- Deterministic fictional seed ([04 §8](04_UX_SPECIFICATION.md#8-fictional-seed-data-requirements-for-m2-development-screenshots-demo)).
- WooCommerce: local instance (Docker) with fictional products/orders for M6; captured payloads sanitized into fixtures. Reported as "local WooCommerce vX.Y" — never as a merchant's store.
- Carrier: CSV fixtures (invented formats) and `BOSTA_SIMULATED` fixtures — labelled SIMULATED in every report.
- Clock: injectable; SLA tests use fixed instants around DST transitions taken from the runtime's tz database (version recorded).

## 7. Manual accessibility protocol (M7)

- Screen readers: NVDA + Firefox (Windows) and VoiceOver + Safari (macOS/iOS) sample on SCR-01, SCR-05, SCR-06, SCR-12, SCR-15 — if a platform is unavailable the result is NOT RUN, not inferred.
- Keyboard-only journeys for the three journeys in [04 §5](04_UX_SPECIFICATION.md#5-user-journeys).
- Zoom 200%/400% on desktop browsers; Windows high contrast spot-check.

## 8. CI gates (introduced M1, expanded per milestone)

lint · typecheck · unit · integration (PostgreSQL service) · contracts/OpenAPI drift · build · secret scan · dependency scan · E2E smoke (Chromium) → full browser matrix + axe + perf baseline in M7. Required checks must be green on the merge commit; no `--no-verify`, no silent skips.

## 9. Evidence template

Results go into `docs/milestones/M{N}_REPORT.md` using the "Actual quality-gate executions" table of [reference/10 Template A](reference/10_REPORT_AND_REVIEW_TEMPLATES.md).
