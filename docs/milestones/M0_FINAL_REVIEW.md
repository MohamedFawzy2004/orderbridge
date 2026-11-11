# M0 Final Review

| Field | Value |
|---|---|
| Date / timezone | 2026-11-08, Africa/Cairo |
| Reviewer | Claude Code (Opus 5.5), the same agent that wrote the M0 documents. **This is a self-review, not an independent review** (M0-D4 stays open) |
| Git branch / SHA | `main` / no commits (all files untracked) |
| Scope reviewed | `CLAUDE.md`; every file in `docs/` (00–19, ADR-0001…0008, design proposal, traceability CSV, M0 report); `docs/reference/07`–`10`; `prompts/05_ORDERBRIDGE_M0_MASTER_PROMPT.md` |
| Approved product scope | **None approved yet.** The baseline is CLAUDE.md §1–§3 and the PROPOSED MVP table in [02 §2](../02_REQUIREMENTS.md#2-release-scope-table-mvp--v11--v2) |
| Quality scorecard | [reference/07](../reference/07_QUALITY_SCORECARD_AND_RELEASE_GATES.md), mapped in [19](../19_QUALITY_RUBRIC.md) |
| Code / tests | None written, none run. No test result is claimed anywhere in this review |

## 1. Summary

| Severity | Found | Fixed in docs (or accepted) | Open |
|---|---:|---:|---:|
| Critical | 0 | 0 | 0 |
| High | 6 | 3 | 3 (F-04, F-05, F-06; all due before M4/M5, not M1) |
| Medium | 17 | 17 | 0 (F-12 decided 2026-11-08, DR-024) |
| Low | 14 | 9 (6 fixed, 2 accepted, 1 decided) | 5 |
| **Total** | **37** | **29** | **8** |

**What the fixes changed:** they resolved contradictions between documents or filled gaps where a requirement already existed but its schema, API, test or screen was missing.
- They added **no new product capability** and moved nothing between MVP, V1.1 and V2.
- Four fixes changed a PROPOSED behaviour and needed owner confirmation: F-07, F-08, F-09 and F-10. **All four were confirmed on 2026-11-08** (DR-019, DR-025; see §9).

**Recommendation: CONDITIONAL GO for M1** (see §5).

### Verification status values used below
| Value | Meaning |
|---|---|
| FIXED — script PASS | Documents edited; the consistency script was re-run and reports no duplicate IDs, dangling references, broken links or CSV gaps |
| FIXED — diagram valid | As above, and the edited Mermaid diagram passed the Mermaid validator |
| OPEN — owner decision | Needs a product-owner choice; recommendation given |
| OPEN — before M4 / M5 | Must be resolved in that milestone's plan before implementation; does not block M1 |
| ACCEPTED | Documented limitation; no change proposed |
| NOT RUN | Verification requires something that does not exist yet (code, provider access) |

## 2. Coverage of the 12 review areas

| # | Area | Result | Findings |
|---|---|---|---|
| 1 | Completeness of MVP requirements | Every CLAUDE.md §5–§10 invariant has an FR/NFR/SEC. Two persistence gaps and one domain-data gap were found | F-06, F-13 |
| 2 | PRD ↔ user stories | All 54 FRs map to stories; personas and JTBD match roles. One threshold contradiction and one story with no scenario | F-19, F-28 |
| 3 | Architecture and database | Modular boundaries sound. One uniqueness bug, one index/sort mismatch, one module-boundary contradiction, one PK nullability issue | F-01, F-16, F-22, F-30 |
| 4 | API ↔ business workflows | Missing endpoints for adjustment review, return notes and mapping profiles; adjustment lifecycle was undefined | F-14, F-31 |
| 5 | Multi-tenant security and authorization | Tenant scoping, 404-on-foreign and negative matrix are consistent. Permission matrix contradicted §6.3, some keys were missing, and the CSRF rule would block webhooks | F-09, F-10, F-11, F-12 |
| 6 | Webhook idempotency and failures | Inbox/outbox/retry/DLQ design is coherent. The "same key, different body" case was impossible as specified; jobs lacked a quarantine state | F-02, F-15, F-36 |
| 7 | COD reconciliation and money | Integer money, NEEDS_REVIEW default and SoD are consistent. Settlement-status derivation is ambiguous in three ways | F-03, F-04, F-05, F-27, F-37 |
| 8 | Return and shipment transitions | Missing order transition, return-policy contradiction, LOST edges, cross-reference naming | F-07, F-08, F-25, F-26 |
| 9 | UI/UX and accessibility | 22 screens cover every FR with a UI. Settings access contradicted permissions; no UI for sessions or MFA enrolment; two WCAG 2.2 criteria missing | F-20, F-23, F-31, F-33 |
| 10 | Testability and milestone dependencies | Release-table test IDs disagreed with the roadmap; M1 controls had no tests; outbox was scheduled after its first use; the validation gate was bypassable | F-17, F-18, F-21, F-24 |
| 11 | Missing requirements and contradictions | Covered by the findings above | — |
| 12 | Unnecessary complexity and scope creep | No scope creep beyond CLAUDE.md. Two simplification candidates | F-32, F-33, §4 |

## 3. Findings

### High

#### F-01 — External order identity is not unique for CSV/manual orders
- **Severity:** High
- **Affected:** [06](../06_DATABASE_ERD.md) `orders`, DB-01; [17](../17_MILESTONE_ROADMAP.md) M1
- **Explanation:** the partial unique index `(workspace_id, source, integration_id, external_id)` treats NULLs as distinct in PostgreSQL. `integration_id` is NULL for CSV and manual orders, so two CSV orders with the same `external_id` would both be accepted. That breaks DB-01 and CLAUDE.md §5 ("tenant- and source-scoped identity").
- **Correction:** the index now uses `NULLS NOT DISTINCT`, which requires PostgreSQL 15 or later. That requirement is recorded in 06 (Engine) and in the M1 schema notes in 17.
- **Verification:** FIXED — script PASS. Behaviour NOT RUN (T-061 planned for M2).

#### F-02 — Webhook "same dedup key, different body" case was impossible
- **Severity:** High
- **Affected:** [06](../06_DATABASE_ERD.md) `webhook_inbox`; [08 §3–§4](../08_INTEGRATIONS.md); [10](../10_TEST_STRATEGY.md) T-024
- **Explanation:** the dedup key includes `payload_sha256`, so the same key always means identical bytes. The documents nevertheless defined a `conflict = true` case for "same key, different payload", and T-024 tested it. The real risk (two different payloads for the same order revision timestamp) had no rule, so step 7 could overwrite arbitrarily.
- **Correction:**
  - Step 7 now treats "equal `date_modified`, different payload hash" as inbox status `CONFLICT`: not applied, flagged.
  - The inbox status enum now includes `IGNORED_STALE` and `CONFLICT`.
  - The 08 §4 row and T-024 were rewritten to match.
- **Verification:** FIXED — script PASS. Provider behaviour NOT RUN (INT-WOO-V01).

#### F-03 — Settlement status precedence was undefined
- **Severity:** High
- **Affected:** [02 §6.5.3](../02_REQUIREMENTS.md#653-settlement-status-per-shipment-derived)
- **Explanation:** the rules overlapped. For example, `A = 0` with `final_settlement = true` matched both `NOT_RECEIVED` and `SHORT_PAID`. Two implementations could derive different statuses, which is an HB-2 risk ("incorrect reconciliation status").
- **Correction:** explicit evaluation order `REVERSED → OVERPAID → COMPLETE → SHORT_PAID → PARTIAL → NOT_RECEIVED`.
- **Verification:** FIXED — script PASS. Property test T-020 NOT RUN.

#### F-04 — Allocations counted in settlement: draft or finalized?
- **Severity:** High
- **Affected:** [02 §6.5.3](../02_REQUIREMENTS.md#653-settlement-status-per-shipment-derived), [06](../06_DATABASE_ERD.md) `shipment_settlement_v`
- **Explanation:** `A` sums allocations "in batches not `DISCARDED`". That includes allocations in batches still in `DRAFT` or `IN_REVIEW`, so a shipment could show `COMPLETE` before anyone approved the statement.
- **Proposed correction:** expose two values.
  - `settlement_status` counts only `FINALIZED` (and `CORRECTED_BY_ADJUSTMENT`) batches plus finalized adjustments.
  - `provisional_status` counts all committed batches.
  - The UI labels provisional values.
- **Verification:** OPEN — before M5 (owner and FINANCE persona confirmation).

#### F-05 — Settlement status when expected remittance is unknown
- **Severity:** High
- **Affected:** [02 §6.5.3](../02_REQUIREMENTS.md#653-settlement-status-per-shipment-derived), [06](../06_DATABASE_ERD.md)
- **Explanation:** with no fee agreement (`FEE_UNKNOWN`), `E` is null and none of the six statuses can be derived. CLAUDE.md §7 forbids guessing.
- **Proposed correction:** add a seventh derived value, `EXPECTATION_UNKNOWN`. It is shown with the reason, cannot be `COMPLETE`, and blocks submit (C1) for affected lines. This requires the enum change in 02, 06 and 07.
- **Verification:** OPEN — before M5 (owner decision; enum change).

#### F-06 — "Delivered quantity" has no source when an order has several shipments
- **Severity:** High
- **Affected:** [02 FR-029/FR-030](../02_REQUIREMENTS.md#34-returns-and-exchanges-m4), [06](../06_DATABASE_ERD.md) `order_items.delivered_quantity`
- **Explanation:** the return cap relies on `delivered_quantity` (CLAUDE.md §8), but shipments carry no item lines. With more than one shipment per order (FR-018) the system cannot know which items were delivered, and nothing defines who sets the value.
- **Proposed correction, choose one in M4 planning:**
  - (a) MVP rule: one shipment delivered sets all items delivered; for multi-shipment orders, OPERATIONS_MANAGER confirms delivered quantities per item, with audit.
  - (b) Add `shipment_items`. This is more schema and arguably beyond MVP.
- **Recommendation:** (a).
- **Verification:** OPEN — before M4.

### Medium

| ID | Affected | Explanation | Correction | Verification |
|---|---|---|---|---|
| F-07 | [02 §6.1](../02_REQUIREMENTS.md#61-order-commercial-status) O8/O9 | An order put `ON_HOLD` from `PROCESSING` with a parcel already handed over had **no legal path** when the storefront cancels. O8 forbids it, and O9 only started from `PROCESSING` | Added `ON_HOLD → CANCEL_REQUESTED` (O9 now `PROCESSING/ON_HOLD`; guard "shipment beyond `READY_FOR_PICKUP`", aligned with O8) | FIXED — diagram valid. **Confirmed** by owner 2026-11-08 (DR-025) |
| F-08 | 02 §6.4, FR-036, US-033, 06 `return_policies`, T-051 | FR-036 lets the OWNER turn off "require inspection before resolution", but the state machine had no path from `RECEIVED` to `RESOLUTION_RECORDED`, so the switch could never have an effect | Added R13 `RECEIVED → RESOLUTION_RECORDED`, allowed only when `require_inspection = false`; US-033 gained acceptance scenarios; CSV links T-051 to FR-036 | FIXED — diagram valid. **Confirmed** by owner 2026-11-08 (DR-025); toggle kept |
| F-09 | 02 §5 vs §6.3, FR-025 | §6.3 gives FINANCE the OWNER/OPS exception rights for category `COD` (which include assignment), but the matrix said `exception.assign` FINANCE = N. A FINANCE user could not take ownership of a COD exception | Matrix: FINANCE = S (COD only; self-claim or assign to FINANCE/OWNER); FR-025 and FR-023 roles updated | FIXED — script PASS. **Confirmed** by owner 2026-11-08 (DR-019) |
| F-10 | 02 §5, 07 §3.6 | R10 lets SUPPORT cancel their own return, and R5/R11/R12 have actors, but no permission keys existed for them | Added `return.cancel` (SUPPORT = S, own request before receipt); noted that `return.review` covers reopen and `return.receive_inspect` covers mark-in-transit; `note.create` FINANCE Y → S to match its own note | FIXED — script PASS. **Confirmed** by owner 2026-11-08 (DR-019) |
| F-11 | 07 §1, 09 SEC-006 | "All non-GET requests require `X-OB-CSRF` + allowed Origin" would reject WooCommerce webhooks and leaves login/register (no session yet) undefined | Explicit exemptions: `/api/v1/webhooks/*` ignores cookies and uses HMAC only; pre-session endpoints use the Origin check only | FIXED — script PASS. T-043 NOT RUN |
| F-12 | 02 FR-005, 09 TM-27 | Accepting an invitation needs only the token. Anyone who obtains a forwarded or leaked invitation link joins with its role, which could be FINANCE | **Proposed:** require the accepting account's verified email to equal the invitation email; otherwise 410 with a neutral message. Not applied, because it changes the invite behaviour owners may rely on (forwarding to a personal address) | **DECIDED** 2026-11-08 (DR-024): verified email must match. Applied to FR-005, US-005, T-037, 07 `invitations/accept`, SEC-033 — script PASS |
| F-13 | 06, 05, 17, FR-017, FR-012/FR-037 | FR-017 notes and the versioned CSV mapping profiles (08 §5, referenced by `import_batches.mapping_profile_id`) had **no tables** | Added `notes` (append-only, revision chain) and `mapping_profiles` (versioned, append-only); ERD, module table and M2 schema updated; table count now 45 + 1 view | FIXED — script PASS |
| F-14 | 07 §3.6–§3.7, 02 §6.5.4 | FR-042 says adjustments "go through review" and `cod_adjustments` has an approver, but no lifecycle or endpoint existed. No endpoints existed for return notes (FR-017) or mapping profiles | Defined adjustment lifecycle `DRAFT → IN_REVIEW → APPROVED → FINALIZED`, approver ≠ creator; added `POST WS/cod/adjustments/{id}/review`, `POST WS/returns/{id}/notes` and `GET/POST WS/mapping-profiles` | FIXED — script PASS |
| F-15 | 06 `jobs`, 07 §3.8, 08 §3 step 8, 04 SCR-18 | 08 sends poison jobs to `QUARANTINED` and SCR-18 filters by it, but the `jobs.status` enum and the API filter lacked it | Added `QUARANTINED` to the jobs enum and API filter | FIXED — script PASS |
| F-16 | 06 `exceptions` index, 02 §6.3.2–§6.3.3 | Index `(…, breached_at nulls last, severity, …)` orders breached items by breach time, not severity, which contradicts the specified sort `breached, severity, sla_due_at, created_at, id`. Nothing stated who sets `breached_at` | Partial index on `(workspace_id, (breached_at is null), severity, sla_due_at, created_at, id)` for non-terminal statuses; SLA sweep stamps `breached_at` (≤ 1 min lag documented) | FIXED — script PASS. T-071/T-073 NOT RUN |
| F-17 | 17 M2/M3, 02 §6 rule 1 | Every M2 order transition writes an outbox event, but `outbox_events` was scheduled for M3 | `outbox_events` moved to the M2 schema (rows written from M2; relay and consumers start in M3) | FIXED — script PASS |
| F-18 | 17 §1 diagram and table | PRD §9 and DR-015 gate building **past M3**, yet the roadmap drew `M3 → M5` directly, so COD could start without validation | `G3 → M5`; M5 dependency lists DR-015 | FIXED — diagram valid |
| F-19 | 01 N-1 vs 01 §9, DR-015 | N-1 said "stop if ≤ 1 of 5" while the gate says "continue only if ≥ 3 of 5". With 2 of 5 the documents disagreed | N-1 now cites the ≥ 3-of-5 gate | FIXED — script PASS |
| F-20 | 04 §2 nav, SCR-20; FR-002, FR-010 | Settings was OWNER-only, but OPS manages status mappings and FINANCE manages fee agreements there. There was no screen for "sign out all devices" or MFA enrolment | Settings tabs filtered by permission; new **My account** tab for all users (sessions, MFA, password). No new screen ID | FIXED — script PASS |
| F-21 | 10, CSV; SEC-019, SEC-024, SEC-025, NFR-016 | Four M1 controls (three P0) had no test, so M1 could not prove them | Added CI gate checks T-075…T-078 (separate from the 74 edge cases); CSV, roadmap and README updated | FIXED — script PASS. All NOT RUN |
| F-22 | 05 module table vs 02 O8 | The orders module "must not change shipment state", but O8 cancels not-yet-handed-over shipments in the same transaction | O8 now calls the shipments module's **public command** inside the same DB transaction; 05 records this as the one allowed cross-module write. Also listed `processed_events`, `idempotency_keys` and `notes` owners | FIXED — script PASS |
| F-23 | 04 §7 | A 12 h idle timeout is under WCAG 2.2.1's 20-hour exception, so a warning and extension are required. 3.3.7 Redundant Entry and 3.1.2 Language of Parts (Arabic names) were not addressed | Added the expiry warning with "Stay signed in" plus draft preservation, wizard answer retention, and `lang="ar"` on Arabic content | FIXED — script PASS. Manual a11y NOT RUN |

### Low

| ID | Affected | Explanation | Correction | Verification |
|---|---|---|---|---|
| F-24 | 02 §2 | Release-table acceptance tests disagreed with the roadmap. M1 listed T-033…T-044, which includes M2 T-038, M7 T-042/T-044 and UI tests for screens that don't exist yet; shipments listed webhook tests T-021/T-022 | Aligned with 17 | FIXED — script PASS |
| F-25 | 02 §6.2 | S5 allows a merchant LOST declaration from any non-terminal state; the diagram showed only two LOST edges | Note added under the diagram | FIXED |
| F-26 | 02 §6.3.1 | The trigger column said "S4"/"S5"/"S6" (shipment transitions) next to severities S1/S2, which reads ambiguously | Triggers now say "shipment transition S4 (§6.2)" and "order transition O9 (§6.1)" | FIXED |
| F-27 | 03 US-031, 02 R8, 10 T-010 | The refund-after-payout trigger was "remitted", "allocated" or "finalized" depending on the document | Unified to "has a non-reversed COD allocation"; T-010 remains the finalized sub-case | FIXED |
| F-28 | 03 US-033 | The only story without an acceptance scenario | Two scenarios added (window flag; inspection toggle) | FIXED |
| F-29 | 01 KPI-05/06/07 | KPI-06/07 named columns that don't exist (`uploaded_at`, `requested_at`) — fixed to `created_at`. KPI-05 excludes lines with an "open carrier dispute flag", but no such field exists | Column names fixed. Dispute flag: add a `disputed_at` on `cod_statement_lines`, or drop the exclusion | Partly FIXED. Dispute flag OPEN — before M5 |
| F-30 | 06 `idempotency_keys` | PK `(workspace_id, …)` cannot hold pre-workspace calls such as `POST /workspaces` | PK uses `scope_id` (workspace ID or user ID) | FIXED |
| F-31 | 04 SCR-06 vs 07 | SCR-06 offers "escalate", but escalation (a field) has no endpoint or permission | Define `POST WS/exceptions/{id}/escalate` under `exception.transition`, or remove the action from MVP. **Recommendation:** remove (severity can be changed by OWNER/OPS) | DECIDED 2026-11-09 — DR-037: escalation = raise severity (OWNER/OPS; FINANCE for COD), reason required, deadline never extended; built in M3 |
| F-32 | 07 §3.1 `auth/register` | Public self-registration widens the abuse surface for a pilot that is invite-driven | Option: operator-provisioned or invite-only workspace creation in MVP. That narrows scope, so it is not applied | **DECIDED** 2026-11-08 (DR-026): keep self-registration; no change |
| F-33 | 04 SCR-04 and SCR-16 | Overview and Analytics both present KPI-01…08 with drill-downs | Simplification option: merge into one screen for MVP | OPEN — owner decision (M7) |
| F-34 | All Mermaid | 7 of 17 diagrams are now machine-validated (4 in M0 + the 3 edited here, all valid); 10 NOT RUN | Validate in M1 CI (mermaid-cli) | OPEN — NOT RUN |
| F-35 | 02 FR-013 | Order-list filters "has open exception" and "carrier" depend on M3 data | Accepted: filters ship disabled in M2 and are enabled in M3 | ACCEPTED |
| F-36 | 08 §4 | The webhook dedup caveat assumes the payload contains `date_modified`; not verified against a running WooCommerce | Verify in INT-WOO-V01 | NOT RUN |
| F-37 | 02 §6.5.2 | The strict amount criterion sends every partial payout to `NEEDS_REVIEW` (`AMOUNT_SHORT`) even when a later statement completes it | Accepted as the conservative choice required by CLAUDE.md §7; revisit after real statements (RS-05) | ACCEPTED |

## 4. Complexity and scope-creep assessment

- **No scope creep** relative to CLAUDE.md §1–§3:
  - no Shopify, inventory, payments, mobile app, workflow builder, paid AI, microservices or brokers
  - Bosta stays SIMULATED
  - returns record decisions only
- **Complexity that is justified:**
  - Three reconciliation dimensions: matching, settlement and review answer different questions.
  - PostgreSQL inbox, outbox and jobs instead of a broker (ADR-0002).
  - Fee-agreement versioning and the exclusion constraint.
  - Separate state machines (ADR-0005).

  Each one traces to a CLAUDE.md invariant or a reference/09 vector.
- **Candidates to simplify (not applied):**
  - Merge SCR-04 and SCR-16 (F-33).
  - Drop the MVP escalate action (F-31).
  - The `CANDIDATE` matching status is transient. It can stay internal to the matching run, but keeping it costs little and aids debugging, so no change is proposed.
- **Watch item:** 45 tables is reasonable for five workflows, but M1 must create only its own 10 tables plus what the slices need (17 §2). No schema should be front-loaded.

## 5. GO / NO-GO for M1

**Recommendation: CONDITIONAL GO.** The owner decides.

**Why GO:**
- No Critical finding.
- Every High finding that touches M1 is fixed (F-01). The remaining High items (F-04, F-05, F-06) concern COD and returns and are gated to M4/M5 planning.
- The documents are internally consistent: no duplicate IDs, no dangling references, no broken links, and complete traceability with 78 tests mapped.
- The M1 work package has a named check for every P0 control.

**Conditions that must hold before any M1 code:**

| # | Condition | Owner action |
|---|---|---|
| 1 | Approve the M0 document set (or list changes) | **Met** 2026-11-08 |
| 2 | Decide DR-002, DR-003, DR-005, DR-017, DR-018 (Git hosting), DR-019, DR-022 | **Met** 2026-11-08 ([18](../18_DECISION_REGISTER.md)) |
| 3 | Confirm or reject the behaviour fixes F-07, F-08, F-09, F-10 | **Met** 2026-11-08 — all confirmed |
| 4 | Decide F-12 (invitation bound to email) | **Met** 2026-11-08 — DR-024 |
| 5 | Explicitly authorize M1, including dependency installation and PostgreSQL ≥ 15 | **Not yet given** — the owner will say when |

**Would become NO-GO if:**
- the owner rejects the permission matrix without replacement (it blocks slice 4), or
- PostgreSQL ≥ 15 is unavailable without an alternative for F-01 (a `COALESCE`-based expression index).

**Not gating M1, tracked:**

| Item | Due |
|---|---|
| F-06 | Before M4 |
| F-04, F-05, F-29 dispute flag | Before M5 |
| F-31 | M3 |
| F-32 | Closed (DR-026) |
| F-33 | M7 |
| F-34 | M1 CI |
| Validation interviews (DR-015) | Before M4/M5 |
| Independent review (M0-D4) | Recommended before approval |

## 6. Scorecard position

- **Implementation score:** 0/100 (nothing implemented), per [19 §2](../19_QUALITY_RUBRIC.md).
- **Release verdicts:** PORTFOLIO_READY NO · DEMO_READY NO · PRODUCTION_READY NO.
- **Hard blockers:** HB-1…HB-8 remain OPEN; none can close in M0.
- The documentation is not self-scored. This review is evidence for the Documentation category only after an owner or independent review.

## 7. Checks executed in this review

| Check | Method | Result |
|---|---|---|
| ID uniqueness, dangling refs, links, CSV completeness, enum/role consistency, edge-case minimums | Python consistency script, re-run after all edits | PASS. Counts: FR 54, NFR 20, US 48, SEC 40, T 78, DR 23, R 22, KPI 8, SCR 22, ADR 8 |
| Edited Mermaid diagrams (order §6.1, return §6.4, roadmap §1) | Mermaid validator | 3/3 valid |
| Manual cross-reading of 01–10, 17, 19 against CLAUDE.md and reference/07, 09 | Reading | Findings above |
| Tests, builds, scans, provider tests, a11y, performance | — | **NOT RUN** (no code exists) |

## 8. Files changed by this review

- **Created:** `docs/milestones/M0_FINAL_REVIEW.md`.
- **Edited:**

| File | Findings |
|---|---|
| `docs/01_PRODUCT_PRD.md` | F-19, F-29 |
| `docs/02_REQUIREMENTS.md` | F-03, F-07, F-08, F-09, F-10, F-16, F-22, F-24, F-25, F-26, F-27, F-14 |
| `docs/03_USER_STORIES.md` | F-27, F-28 |
| `docs/04_UX_SPECIFICATION.md` | F-20, F-23 |
| `docs/05_ARCHITECTURE.md` | F-13, F-22 |
| `docs/06_DATABASE_ERD.md` | F-01, F-02, F-13, F-15, F-16, F-30 |
| `docs/07_API_CONTRACTS.md` | F-11, F-14, F-15 |
| `docs/08_INTEGRATIONS.md` | F-02, F-36 |
| `docs/09_SECURITY_THREAT_MODEL.md` | F-11 |
| `docs/10_TEST_STRATEGY.md` | F-02, F-21 |
| `docs/17_MILESTONE_ROADMAP.md` | F-01, F-17, F-18, F-21 |
| `docs/REQUIREMENTS_TRACEABILITY.csv` | F-08, F-21 |
| `docs/milestones/M0_REPORT.md` | count notes |
| `README.md` | link, test count |

- **Not modified:** `CLAUDE.md`, `prompts/`, `docs/reference/`, ADRs, design proposal, 11–16, 18, 19.
- **Git:** nothing committed at review time. See §9 for the later baseline commit.

## 9. Owner decisions — 2026-11-08 (addendum)

Recorded after the review, from the owner's answers in chat. Details and the decision log are in [18](../18_DECISION_REGISTER.md).

| Item | Decision |
|---|---|
| M0 document set | Approved as the M1 baseline; ADR-0001…0008 accepted; status headers updated |
| DR-002 | Design system promoted to [`docs/design/DESIGN_SYSTEM.md`](../design/DESIGN_SYSTEM.md) |
| DR-003 | Fira Sans + Noto Sans Arabic; Fira Code for IDs and amounts |
| DR-005 | Default timezone Africa/Cairo |
| DR-017 | Sessions: 12 h idle, 7 d absolute |
| DR-018 | Git hosting only: GitHub, private repository; no push or paid plan without separate approval |
| DR-019 | Permission matrix approved as written, incl. F-09, F-10; invitations expire after 7 days |
| DR-022 | One local commit on `main` (docs/, README.md, CLAUDE.md, prompts/, .gitignore); `.claude/` and `.impeccable/` excluded; no push |
| DR-024 (F-12) | Invitation usable only by an account whose verified email equals the invited email |
| DR-025 (F-07, F-08) | Both state-machine fixes approved |
| DR-026 (F-32) | Keep self-registration |
| M1 start | **Not authorized.** The owner will give a separate go-ahead |

**Still open:** F-04, F-05 (before M5), F-06 (before M4), F-29 dispute flag, F-31, F-33, F-34, F-36; DR items not listed above remain PROPOSED.

**STOP.** M1 has not started.
