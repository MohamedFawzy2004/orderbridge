# 08 — Integrations

| Field | Value |
|---|---|
| Status | **APPROVED BASELINE** (M0, owner 2026-11-08) — no integration exists; no provider account was accessed |
| Date | 2026-11-08 |
| Sources | [15_COMPETITOR_RESEARCH.md](15_COMPETITOR_RESEARCH.md) research log RL-01…RL-06; [reference/09 §D](reference/09_SECURITY_DATA_INTEGRATIONS_SPEC.md) |
| Decisions | [ADR-0002](decisions/ADR-0002-postgres-jobs-outbox.md), [ADR-0007](decisions/ADR-0007-carrier-adapter-csv-first.md) |

## 1. Source-of-truth matrix

| Data | Authoritative source | OrderBridge behaviour on conflict |
|---|---|---|
| Order commercial facts (items, prices, customer, commercial status) | Storefront (WooCommerce) or manual entry/CSV for non-integrated orders | Store new `order_revisions`; after fulfilment open `STOREFRONT_CONFLICT` instead of overwriting ([02 §6.1](02_REQUIREMENTS.md#61-order-commercial-status)) |
| Logistics events and shipment status | Carrier (CSV export now; adapter later) | Append events; apply only legal, in-order transitions; conflicts → `ORDERING_CONFLICT` |
| COD statement lines (collected, fees, remitted) | Carrier statement | Never edited; corrections arrive as new statement or adjustment |
| Fee agreement terms | Merchant (entered by FINANCE/OWNER from their contract) | Versioned; locked once used in finalized batch |
| Exception ownership, notes, SLA, resolutions | OrderBridge | — |
| Return decisions, inspection, refund **decision** | OrderBridge | Not a payment |
| Reconciliation decisions and approvals | OrderBridge | Immutable; corrected by adjustment |

## 2. Provider status

| Provider | Use | Verified facts (date-bound) | Unknowns | MVP status |
|---|---|---|---|---|
| WooCommerce REST API | Backfill sync of orders | Basic auth over HTTPS with consumer key/secret; pagination headers `X-WP-Total`, `X-WP-TotalPages`, `Link`; default `per_page` 10 (RL-01) | Max `per_page`, rate limits (depend on host), order status list on pilot store version | PLANNED (M6), tested against a **local** WooCommerce instance with fictional data |
| WooCommerce webhooks | Near-real-time order changes | Signature header `X-WC-Webhook-Signature` = base64(HMAC-SHA256(raw body, secret)), algorithm filterable; headers Source/Topic/Resource/Event/ID/Delivery-ID; webhook disabled after repeated non-success (default 5 per docs); 60 s timeout; no redirects; secret defaults to API user's consumer secret if unset (RL-02, RL-03) | Exact behaviour on the pilot store's installed version; ping payload shape on activation | PLANNED (M6) |
| Bosta | Logistics events, COD statements | Documentation site exists (RL-04) | Auth, webhooks, status codes, COD/settlement data, sandbox, rate limits — **all UNVERIFIED** | **SIMULATED** adapter with fixtures only; CSV import is the real path |
| Other Egyptian couriers | CSV statements/status exports | None | Formats | Generic CSV mapping profiles (V1.1 additions after RS-05) |
| Shopify | — | — | — | V2 (DR-011) |

**Re-verification task INT-WOO-V01 (M6 entry criterion):** on a local WooCommerce instance at the version a pilot merchant runs, record actual headers, signature computation, ping behaviour, retry/disable behaviour and order status list; fill Template E below; reconcile any difference with this document via ADR.

## 3. Webhook ingestion sequence

Implements [reference/09 §D](reference/09_SECURITY_DATA_INTEGRATIONS_SPEC.md) steps 1–9 for WooCommerce.

| Step | Action | Detail |
|---|---|---|
| 1 | Read raw body under cap | Express raw-body parser on this route only; limit 1 MB → 413; keep exact bytes for HMAC |
| 2 | Identify integration | From path `integrationPublicId` (random, non-guessable); unknown/disabled → 404 with no detail; **never** trust tenant identifiers inside the payload |
| 3 | Verify authenticity | Compute base64(HMAC-SHA256(raw body, current webhook secret)); compare with `X-WC-Webhook-Signature` using constant-time comparison; during rotation also try the previous secret for a bounded grace window (SEC-016). Missing header → 401 |
| 4 | Reject safely | Invalid → 401, empty body; increment security metric; log request ID + integration hash only (no payload, no signature) |
| 5 | Persist inbox | Transaction: insert `webhook_inbox` (sanitized payload, payload SHA-256, headers subset: topic, resource, event, webhook ID, delivery ID, received_at) with `dedup_key` `ON CONFLICT DO NOTHING`; insert `jobs(process_inbox)`; commit; respond 200. Ping / non-order topics → stored `IGNORED`, 200 |
| 6 | Claim job | Worker claims with `FOR UPDATE SKIP LOCKED`, lease 60 s, heartbeat |
| 7 | Process | Normalize to internal order command; lock order by `(workspace, source, integration, external_id)`; compare `date_modified` to last applied revision (older → `IGNORED_STALE`, stored; **equal `date_modified` with a different payload hash → `CONFLICT`, not applied, flagged**); apply O2/revision rules; write state + history + audit + outbox; mark inbox `PROCESSED` — one transaction |
| 8 | Retry / quarantine | Transient (DB unavailable, lock timeout) → retry with exponential backoff `min(2^n × 5 s, 15 min)` + full jitter, max 8 attempts → `DEAD`; permanent (schema validation failure, unknown topic version) → `QUARANTINED` immediately; dead/quarantined items visible in jobs console; other jobs continue |
| 9 | Backfill | Scheduled sync (default every 30 min; on demand) lists orders modified since cursor − overlap (10 min) using documented pagination headers; each order goes through the same command path with its own idempotency (revision hash); honours `Retry-After` on 429; cursor advances only after a page is fully processed |

**Why 200 quickly matters:** WooCommerce counts non-success deliveries and disables the webhook after the configured threshold (RL-02/RL-03). The receiver therefore does minimal work before responding, and FR-049 surfaces consecutive failures. Backfill (step 9) is the safety net if a webhook gets disabled.

## 4. Deduplication and fingerprinting

| Source | Dedup key | Caveat |
|---|---|---|
| WooCommerce webhook | `topic + ':' + resource_id + ':' + payload_sha256` | The `X-WC-Webhook-Delivery-ID` is derived from webhook ID and a seconds-resolution timestamp in the inspected source (RL-03), so it is **not** used as the sole key. Two genuinely different updates with identical bodies collapse into one — acceptable because they have no different business effect |
| WooCommerce backfill | `order id + date_modified + payload_sha256` (revision hash) | Same as above |
| Carrier CSV event row | `provider_event_key` if a column provides it; else fingerprint SHA-256(normalized tracking, raw status, raw timestamp, location if present) | Two real scans with identical status and timestamp at second resolution collapse; documented; hub scans rarely matter for state |
| COD statement line | `statement_line_key` column if provided; else `row_hash` + reviewer confirmation on suspected duplicates | Cannot always distinguish a legitimate repeated payment from a duplicate — routed to `NEEDS_REVIEW` (`DUPLICATE_LINE`), never auto-dropped |
| Same resource and `date_modified`, different payload (webhook or backfill) | Cannot share a dedup key (the key contains the payload hash); detected at step 7 and stored with inbox status `CONFLICT` | Not applied; flagged for review (T-024). The dedup caveat above assumes the payload carries `date_modified` — verify in INT-WOO-V01 |

All keys are scoped by integration/carrier account and workspace (T-026, T-007).

## 5. Carrier adapter contract (ADR-0007)

```text
interface CarrierAdapter {
  code: string                       // e.g. "GENERIC_CSV", "BOSTA_SIMULATED"
  mode: "CSV" | "SIMULATED"          // "LIVE" not allowed in MVP
  parseStatusFile(file, profile): ParsedRow<NormalizedShipmentEvent>[]
  parseStatementFile(file, profile): ParsedRow<NormalizedStatementLine>[]
  // V1.1+, only after authorized access and Template E sign-off:
  // fetchEvents(since, cursor): Page<NormalizedShipmentEvent>
  // verifyWebhook(rawBody, headers, secret): boolean
}
```

- **Mapping profile** = versioned config: column mapping, delimiter, encoding, date format + assumed timezone, decimal/thousands separators, status code mapping version, rounding rule (default: none).
- Contract tests run every adapter against shared fixtures; the simulated Bosta adapter reads fixture files that are **invented** and labelled as such — they are not a description of Bosta's real format.

### 5.1 As built in M3 (2026-11-10)

`apps/api/src/modules/shipments/adapters.ts` implements the status-file half of the contract; `parseStatementFile` waits for COD (M5) and the commented V1.1 methods do not exist.

| Adapter | Mode | File layout | Used when |
|---|---|---|---|
| `GENERIC_CSV` | `CSV` | Any CSV; the merchant maps columns in the wizard (template headers `tracking_number`, `status`, `occurred_at`, `event_id`, `sequence`, `location` are suggested) | Every `CSV`-mode carrier account, including `BOSTA` in CSV mode |
| `BOSTA_SIMULATED` | `SIMULATED` | **Invented** fixed layout, every header prefixed `invented_` (`invented_awb`, `invented_state_code`, `invented_event_time`, …). Remapping a column → 422 `LAYOUT_MISMATCH` | `BOSTA` accounts in `SIMULATED` mode |

Both adapters only turn text into named values; validation, tracking lookup, status mapping, deduplication and the FR-021 decision are shared and identical. Neither makes network calls or holds credentials. Contract tests: `test/unit/carrier-adapters.test.ts` (shared invented events read identically by both; empty file; missing required column; fixed layout; adapter selection) and `shipments.int.test.ts` "simulated carrier adapter through the import". The invented layout says nothing about Bosta's real export, which remains UNVERIFIED (§7.2).

## 6. Retries, backoff, DLQ, reconciliation

| Concern | Policy |
|---|---|
| Outbound to WooCommerce | Timeout 10 s connect / 30 s total; retry on network errors, 429 (respect `Retry-After`, cap 15 min), 5xx; no retry on 4xx except 408/429; credential errors (401/403) → mark integration `CREDENTIAL_ERROR`, stop, alert via `SYNC_FAILURE` |
| Job attempts | default `max_attempts = 8`; then `DEAD` |
| Poison messages | Validation/unknown schema → `QUARANTINED` on first failure; never blocks queue (claims skip locked/failed rows) |
| Operator retry | Console retry re-queues the same job ID with `attempts` reset and audit; idempotent effect keys prevent double effects (T-030) |
| Periodic reconciliation | Backfill sync compares object revisions, not only timestamps; `UNMAPPED_STATUS` re-evaluation is explicit |
| Worker crash after commit but before job completion mark | Job lease expires → re-run → effect key / revision check makes it a no-op (T-030) |

## 7. Integration contract validation (Template E, [reference/10](reference/10_REPORT_AND_REVIEW_TEMPLATES.md))

### 7.1 WooCommerce

```text
Provider/service and docs checked date: WooCommerce REST API + webhooks; 2026-11-08 (RL-01, RL-02, RL-03)
Authorized test account/environment: NONE YET — local WooCommerce with fictional data planned for M6
Exact API version/endpoint/source: REST API v3 per docs (to confirm on installed version); webhook source = trunk class-wc-webhook.php (2026-11-08)
Permissions/scopes: Read access sufficient for MVP (no write-back); key permission to be "Read" — verify on install
Credentials storage and rotation: integration_secrets AES-256-GCM, key_version; rotation runbook in 11_DEPLOYMENT.md
Webhook authentication/signature and raw-body handling: base64 HMAC-SHA256 of raw body; raw-body route; constant-time compare
Expected/unknown status mapping: DR-016 (WooCommerce statuses → Order states) — UNVERIFIED list until INT-WOO-V01
Rate limits and pagination source: pagination headers documented (RL-01); rate limits UNKNOWN (host-dependent)
Idempotency and ordering guarantees (source or unknown): No ordering guarantee documented in sources read → assume none; delivery ID not unique (RL-03)
Reconciliation/backfill strategy: §3 step 9
Data residency/privacy considerations: customer PII crosses into OrderBridge — counsel review DR-014
Fixtures pass? NOT RUN (no code)
Live sandbox test pass? NOT RUN
Negative test results: NOT RUN (T-021…T-032 planned)
Known limitations: version-specific behaviour unverified
Review decision: PENDING (owner)
```

### 7.2 Bosta (candidate)

```text
Provider/service and docs checked date: docs.bosta.co, 2026-11-08 — content not readable (JS-rendered)
Authorized test account/environment: NONE
Exact API version/endpoint/source: UNKNOWN
Permissions/scopes: UNKNOWN
Credentials storage and rotation: would reuse integration_secrets
Webhook authentication/signature and raw-body handling: UNKNOWN
Expected/unknown status mapping: UNKNOWN — status mapping table must be built from real documentation
Rate limits and pagination source: UNKNOWN
Idempotency and ordering guarantees: UNKNOWN
Reconciliation/backfill strategy: CSV import of merchant-exported files (if the merchant can export)
Data residency/privacy considerations: UNKNOWN
Fixtures pass? NOT RUN
Live sandbox test pass? NOT RUN — requires authorized merchant credentials
Negative test results: NOT RUN
Known limitations: no claim of a working integration may be made
Review decision: SIMULATED ONLY (DR-010)
```

### 7.3 Generic CSV (orders, carrier status, COD statement)

```text
Provider/service and docs checked date: N/A (operator files)
Authorized test account/environment: fictional fixtures under prisma/seed and e2e/fixtures (M2+)
Exact API version/endpoint/source: mapping profile version
Permissions/scopes: order.import / shipment.import_events / cod.statement.import
Credentials storage and rotation: N/A
Webhook authentication/signature and raw-body handling: N/A — upload checks: size, type sniffing, encoding, row/column caps
Expected/unknown status mapping: status_mappings versioned
Rate limits and pagination source: per-user upload rate limit (SEC-004)
Idempotency and ordering guarantees: file SHA-256 + row fingerprint; ordering by provider timestamp in file
Reconciliation/backfill strategy: re-upload is safe (idempotent)
Data residency/privacy considerations: files deleted after 90 days (NFR-011)
Fixtures pass? NOT RUN
Live sandbox test pass? N/A
Negative test results: NOT RUN (T-061…T-064 planned)
Known limitations: real courier formats unknown until RS-05
Review decision: PENDING (owner)
```

## 8. Provider API change workflow

1. Detect: schema validation failures → `QUARANTINED` spike / `SYNC_FAILURE` exception, or provider changelog.
2. Freeze: pause the integration's processing (inbox keeps receiving and persisting).
3. Reproduce with sanitized captured payload in a fixture.
4. Update normalizer + contract tests; ADR if semantics change.
5. Replay quarantined inbox items through the console (audited); confirm no duplicate effects.
6. Record in milestone report and risk register (R-004).
