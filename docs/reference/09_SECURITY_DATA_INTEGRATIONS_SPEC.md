# OrderBridge — Domain Integrity, Security and Integration Acceptance Specification

> This is a **proposed validation baseline**, not verified implementation. During M0, refine each table according to actual merchant processes, authorized provider contracts, applicable law and approved PRD. When uncertain, prefer a non-final `NEEDS_REVIEW` state. No financial or user data may be inferred silently.

## A. Trust boundaries and authoritative data

| Boundary | Origin | Trust policy | Persistence/observability |
|---|---|---|---|
| Browser → API | authenticated merchant staff | server session + CSRF/Origin, schema, per-record role and tenant authorization | request ID; redacted audit on mutation |
| Store → OrderBridge | WooCommerce via HTTPS/API or webhook | credential scope, signature verification, tenant-binding, replay controls | raw header subset/event hash/inbox, sanitized payload; version/source |
| Carrier → OrderBridge | manual CSV or authorized provider webhook | source-specific authentication, normalized legal transitions, upload validation | shipment_event history and source confidence |
| Financial CSV → reconciliation | operator uploaded statement | type/size/schema/encoding/formula safety, batch dedup + reviewer approval | immutable import attempt, normalized lines, error report |
| DB → background workers | durable jobs | limited service credentials, row locking/leases, retry/backoff, idempotent handler | job state, attempts, sanitized exception traces |
| Runtime → secrets | env/secret manager | least access, no logs, rotation/backup plan | health indicators not raw values |
| Staging/demo → hosted public | synthetic dataset | separate database/keys, restricted actions, no real external side effects | reset evidence and security smoke |

**Sources of truth:** Store controls commercial order facts; carrier controls reported shipment events; OrderBridge controls its own exception assignments/actions and settlement review decisions. No single source has automatic authority to overwrite an unrelated domain's historical state. A store can cancel an order while carrier delivers a shipment; preserve both facts and raise a conflict/action if necessary.

## B. Proposed state-machine contracts

### B1. Order commercial status (NOT shipment status)

| State | Allowed progression (proposed) | Guard |
|---|---|---|
| `DRAFT` | `CONFIRMED`, `CANCELLED` | required items/amount/currency validated; manual orders only |
| `CONFIRMED` | `PROCESSING`, `CANCELLED`, `ON_HOLD` | source-of-truth policy; external change recorded |
| `PROCESSING` | `FULFILLED`, `CANCEL_REQUESTED`, `ON_HOLD` | fulfillment evidence; do not equate shipped with delivered |
| `FULFILLED` | `CLOSED`, `RETURN_REQUESTED` flag/event | do not force commercial cancel after physical delivery |
| `ON_HOLD` | previous legal state, `CANCELLED` | reason, ownership, retry policy |
| `CANCEL_REQUESTED` | `CANCELLED` or escalated | carrier may already possess parcel; needs exception |
| `CANCELLED` / `CLOSED` | normally terminal, exception/correction record | no silent reopen or destructive rewrite |

**Note:** Final approved states follow WooCommerce realities and target merchant policy. Do not map generic WooCommerce `completed` directly to carrier `delivered` without evidence.

### B2. Shipment logistics status

Proposed: `CREATED`, `READY_FOR_PICKUP`, `PICKED_UP`, `IN_TRANSIT`, `OUT_FOR_DELIVERY`, `DELIVERY_FAILED`, `DELIVERED`, `RETURN_INITIATED`, `RETURN_IN_TRANSIT`, `RETURNED`, `LOST`, `CANCELLED`, `UNKNOWN`.

- `DELIVERY_FAILED` can be temporary with multiple attempts; does **not** always mean terminal.
- A second `IN_TRANSIT` after a `DELIVERED` event may be an out-of-order webhook, a correction, or a second parcel. Never blindly overwrite; retain raw events and reconcile.
- Each shipment may have many events and attempt records; one order may have multiple parcels (MVP scope: record separately even if UI only supports primary shipment initially).
- Provider-specific statuses normalize through a versioned mapping; unknown code must be retained in a `NEEDS_MAPPING/UNKNOWN` path.

### B3. Exception workflow

| State | Action | Allowed actors | Required evidence |
|---|---|---|---|
| `OPEN` | assign, snooze with reason, investigate | Ops Manager; Support if permitted | rule trigger, source, severity, creation time |
| `ASSIGNED` | start work, reassign, escalate | assignee/manager | actor/version/time |
| `IN_PROGRESS` | waiting, resolve, escalate | assignee/manager | note/next action and target |
| `WAITING_EXTERNAL` | resume, escalate, timeout | manager/assignee | provider/customer follow-up, due date |
| `RESOLVED` | verify close, reopen | manager/authorized role | outcome/evidence and transaction |
| `CLOSED` | reopen with reason if policy permits | manager only | immutable reopening audit |

Do not let two automatic rules create duplicate active exceptions for the same workspace+shipment+incident key. Prioritization must use documented severity/age/SLA algorithm. An exception may remain open when carrier status changes if manual action is still outstanding.

### B4. Return/exchange workflow

`REQUESTED → ELIGIBILITY_REVIEW → APPROVED/REJECTED → RETURN_IN_TRANSIT → RECEIVED → INSPECTED → RESOLUTION_RECORDED → CLOSED` (with explicit `CANCELLED`/`REOPENED` rules).

Returnable quantity per order item must never exceed eligible quantity minus accepted/pending returns under concurrent requests. Track item-level quantities, reason, condition, inspection evidence, actor and timestamps. A requested `REFUND_DECISION` is not payment completion; external payouts are OUT OF SCOPE.

### B5. COD reconciliation decision/status

**Separate dimensions instead of overloading one enum:**
- Matching: `UNMATCHED`, `CANDIDATE`, `NEEDS_REVIEW`, `MATCHED`, `REJECTED`.
- Settlement: `NOT_RECEIVED`, `PARTIAL`, `COMPLETE`, `OVERPAID`, `SHORT_PAID`, `REVERSED`.
- Review: `DRAFT`, `IN_REVIEW`, `APPROVED`, `FINALIZED`, `CORRECTED_BY_ADJUSTMENT`.

A line can be `MATCHED` identity but `PARTIAL` payment; a batch can be `APPROVED` after deliberate known discrepancy. Never report `fully reconciled` without explaining the money and review criteria. Every approved decision has immutable actor/effective version, corrections append adjusting records.

## C. COD model and test vectors (fictional EGP)

Use **integer piasters**: 1 EGP = 100 piasters if money denomination applies; confirm imported carrier statement's decimal separators/rounding, whether fee values are charged to merchant or customer, and applicable tax conditions. Never assume a carrier's fees/settlement contract from generic marketing docs.

**Example assumption for test only:** carrier collects full COD amount from customer and deducts a merchant-borne shipping/handling fee before merchant remittance, no tax/extra deductions:

`expected_remittance_minor = eligible_collected_minor - validated_merchant_fees_minor + validated_adjustments_minor`

This formula is *not universal*. For customer-paid shipping, refunds, unsuccessful delivery fees, prepayments, discounts, disputed collections, and fee VAT, use a distinct approved formula or route to review.

| Case | Inputs | Expected safe result |
|---|---|---|
| Simple exact | COD=1000 EGP, fee=50 EGP, payout=950 EGP | MATCHED identity, COMPLETE if contract verified |
| Short payout | expected=950, actual=900 EGP | short=50 EGP, NEEDS_REVIEW/SHORT_PAID, no silent write-off |
| Overpayment | expected=950, actual=980 | over=30 EGP, review required |
| Unknown fee | COD=1000, fee absent, payout=950 | NEEDS_REVIEW; do not assume fee=50 |
| Partial payouts | expected=950; payouts 500+450 | 500 PARTIAL, then COMPLETE; no double allocation |
| Repeated payout line | same provider statement line submitted twice | amount counted once; duplicate report |
| Same tracking ID in different providers | two businesses/carriers use number `ABC123` | scoped provider/workspace identities; never auto-merge |
| Wrong currency | expected EGP, statement USD | CURRENCY_MISMATCH; no FX conversion or MATCHED |
| Negative payout | -100 for correction | require adjustment/reversal contract, explicit audit |
| Return after paid | previous 950 payout, returned goods | compensating record/review, do not edit original payout |
| Unknown delivery status | no reliable collected evidence | NEEDS_REVIEW/UNMATCHED depending policy |
| Statement corrected | corrected statement changes amount | append corrected batch/adjustment, link original |
| Two finance approvers race | both finalize same version | one committed effect; other conflict/idempotent replay |
| Fee tax/discount | extra VAT/deduction not configured | NEEDS_REVIEW with missing-data reason |
| Multiple orders share customer | same name/phone, separate orders | never match by name alone |
| Missing statement ID | invoice ID/tracking absent | require manual review with evidence, no fuzzy auto-financial matching |

For each scenario generate API integration tests against PostgreSQL; consider property-based testing: conserved amounts, no duplicate financial allocation, aggregate payout never double counted, legal transition graph, tenant isolation. Fuzz CSV parsing with caps and performance limits. Store all amounts and outputs with currency and units in tests.

## D. Webhook, job and sync reliability specification

**Ingestion sequence (review with provider API):**
1. Read exact raw body under request byte cap.
2. Identify provider endpoint and credential version without trusting payload-supplied tenant IDs.
3. Validate expected auth/signature/header semantics (provider-specific) and timing/replay policy.
4. Reject malformed/unauthorized events with safe error and security metrics; do not log secrets or full PII.
5. Persist sanitized event envelope to `webhook_inbox` inside transaction with tenant-scoped dedup key; ack only after durable persistence.
6. Enqueue outbox/job atomically; worker claims job with lease/advisory lock or SELECT FOR UPDATE SKIP LOCKED.
7. Normalize event, locate tenant order/shipment mapping, check legal business transitions and idempotency effect key; transact business state+audit+outbox.
8. On transient error retry with bounded exponential backoff and jitter; on permanent/unknown error quarantine and make it operator-visible. Repeated fail cannot block entire queue.
9. Backfill by API polling/sync cursor; compare missing objects, not just timestamps; document rate limits and canonical APIs. Avoid infinite duplicate scans.

**Critical failures to test:** invalid signature, malformed JSON, 10MB body request, duplicate deliveries, same event ID different body, events with no IDs, two tenants using same event ID, out-of-order terminal updates, old event arriving after refund, provider 429 with Retry-After, 5xx, expired credential, network half-close, worker crash after transaction before ack, DB outage during webhook, poison job, repeated operator retries, missing event backfill, provider API/schema change. Classify what is fully handled vs queued/manual.

**Provider access:**
- WooCommerce REST API/Webhooks official docs: https://woocommerce.github.io/woocommerce-rest-api-docs/ and https://developer.woocommerce.com/docs/apis/rest-api/ . Validate current authentication/signatures and privacy permissions on a controlled store.
- Bosta adapter candidate: https://docs.bosta.co/ (verify live exact documentation, auth, event/status mapping and authorized merchant access before claiming live integration).
- Shopify is V2; GraphQL and scopes verified before optional launch: https://shopify.dev/docs/api/admin-graphql .

**Do not replay arbitrary webhooks to live store/carrier** without provider authorization. Avoid production-side effects in tests.

## E. Authorization matrix template (fill in M0/M1)

| Action | OWNER | OPS_MANAGER | SUPPORT_AGENT | FINANCE | VIEWER |
|---|---|---|---|---|---|
| View scoped order with masked PII | Y | Y | assigned/scoped | only if financial need | restricted/read-only |
| Create/edit manual order | configurable | Y | policy-defined | N | N |
| Assign/resolve exception | Y | Y | assigned/scoped | N | N |
| Approve return | configurable | Y | N by default | financial decision only | N |
| Import COD statement | Y | optional | N | Y | N |
| Approve reconciliation | configurable | N by default | N | Y | N |
| Manage integration secrets | Y | N | N | N | N |
| Add/change roles | Y | N | N | N | N |
| View audit | Y | relevant operations only | self-scoped | financial scope | N |

This is **illustrative**. Each row needs route inventory, record scope, minimum necessary fields, negative integration test and ability to audit. Clear owner-defined separation-of-duties policy for finance changes. Never allow configurable role permission to bypass tenancy.

## F. Threat model — STRIDE outline

| Threat | Attack path | Mitigation | Verification |
|---|---|---|---|
| Spoofing | fake WooCommerce webhook or stolen session | provider auth/signatures, strong sessions/MFA, rotation | reject invalid signatures, replay, stolen/expired session |
| Tampering | altered COD statement, staff edits immutable financial state | exact checksums, DB append-only/audit, signed/mapped rows | DB mutation test and audit verification |
| Repudiation | manager denies approving return/payout | actor/context/request ID/audit event, timestamp and immutable history | E2E approval audit and negative audit-edit tests |
| Information disclosure | tenant IDOR, CSV export exposes phone/address | tenant scoping, field-based permissions, masking and redacted logs | cross-workspace endpoint matrix and export tests |
| Denial of service | huge CSV, webhook flood, retry storms | caps, queues, rate limiting, timeout, poison-message quarantine | 10k row and rate/outage tests |
| Privilege escalation | support approves COD or changes integration key | RBAC+record scope and service separation | role×endpoint, mass assignment, no implicit admin fallback |
| SSRF | import URL or webhook callback URL points to metadata service | fixed/provider-verified endpoints, outbound allowlist, redirect rules | blocked internal IP/metadata URL tests |
| Supply chain | malicious Skill/MCP/plugin/npm script | review/version pin, lockfiles, least privileges, SCA | SBOM/audit/scanner, install change review |
| Data retention | leaked real data in demo or memory logs | synthetic-only demo, controlled telemetry/memory, retention policy | demo scan, secrets scan, observability review |

## G. Data model constraints and migrations

- `orders`: unique `(workspace_id, source_id, external_id)` where external ID present; never global external ID unique.
- `webhook_inbox`: unique provider+tenant+stable event key; version/digest conflict stored and flagged.
- `shipment_events`: append-only semantic history, separate normalized current derived state.
- `exception_actions`: immutable action history; clear owner/assignee version and SLA.
- `return_items`: positive integer quantities, not exceeding eligible balance under lock.
- `settlement_lines`: provider statement source + line key unique; if no stable key, use reviewed import batch/row hash without assuming duplicates can always be determined.
- `reconciliation_allocations`: unique line allocation, constraints on exact currency/amount, never overallocate without explicit `OVERPAID` model.
- Sensitive operations record `created_by`, `updated_by`, timestamps, request ID, source version and audit event. Use DB constraints/triggers for invariants ORM checks alone cannot enforce.
- Migrations must be tested on empty and upgraded test DB. Document transaction locks, backfills, rollback/recovery steps, and backup before risky changes. **Never test destructive migrations on live data**.
- Add indexes based on actual query plan and workload; do not index every column mechanically.

## H. Privacy, legality, demo and security tools

- Minimize customer PII; display only fields needed by role; store consent/retention basis in legal assessment, not assume compliance.
- Egypt-specific privacy, consumer and financial requirements must be reviewed with qualified local counsel before real merchant deployment. This document is not legal advice.
- Use synthetic realistic names/numbers/addresses that do not identify actual individuals. Do not use real phone numbers or personal accounts in screenshots.
- No real courier bookings, delivery notifications, refund transactions or bank transfers on public demo.
- Hooks/MCP/agent-memory tools may read source and session context; explicitly approve provider and privacy before enabling them. Use safe local graph/code lint where possible.

## I. Independent verification requirement

A clean test report must carry exact commands, environment, SHA and test counts. A mocked carrier adapter does not qualify as live provider validation. A self-written threat model does not qualify as third-party penetration test. An isolated restore does not prove hosted disaster recovery. Lighthouse mobile score does not prove real field Core Web Vitals. Label every gap.
