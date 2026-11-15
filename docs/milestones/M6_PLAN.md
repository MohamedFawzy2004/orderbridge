# M6 plan — WooCommerce integration and worker hardening

| | |
|---|---|
| Date | 2026-11-15, Africa/Cairo |
| Authorization | "ORDERBRIDGE — FINAL PROJECT COMPLETION MASTER PROMPT" and "RESUME FINAL COMPLETION" (owner, 2026-11-15): M6 → M7 → M8 authorized; decisions below need one owner answer before code |
| Branch | `feature/m6-woocommerce` from `main` `a786d44` (PR #7 merge) |
| Requirements | FR-045…FR-049, US-041…US-045, SEC-015…SEC-018, docs/08 §3–§7.1, docs/06 §4.6, tests T-021…T-032, INT-WOO-V01 (docs/08 §2) |
| Decisions in force | DR-016 and DR-053 (D-1…D-4 below, **APPROVED** by the owner 2026-11-15), DR-018 (GitHub private; no hosting), DR-014 (customer PII from a storefront needs counsel before any real store), DR-015 (no real pilot) |
| Out of scope | Write-back to WooCommerce, Shopify (DR-011), product/inventory sync, real merchant stores or credentials, any public URL or tunnel, carrier network calls (FR-050 stays CSV + simulated) |

## 1. Scope

Built in M6:
- **Connect a store (FR-045):** OWNER enters store URL, consumer key/secret and webhook secret; URL passes the SSRF guard; a read-only test call (`GET /wp-json/wc/v3/system_status` or `orders?per_page=1`) verifies access; secrets stored AES-256-GCM with `key_version`; rotate and disable; everything audited. The webhook URL shown to the owner contains a random `public_id`, never the workspace ID.
- **Webhook receiver (FR-046):** the 9-step sequence of docs/08 §3 on a raw-body route: 1 MB cap (413), JSON content type (415), malformed body (400), HMAC-SHA256 base64 verified in constant time against the current secret and, during rotation, the previous one for a bounded grace window; inbox row + `process_inbox` job in one transaction before 200; ping and non-order topics stored `IGNORED`.
- **Inbox processor:** WooCommerce order → the existing O2 ingestion path (customer, items, amounts in piasters, COD flag, `source_status`); revision rules: older `date_modified` → `IGNORED_STALE`, same `date_modified` with a different payload → `CONFLICT`, edits after fulfilment → new `order_revisions` row + `STOREFRONT_CONFLICT` (docs/02 storefront conflict policy); status mapping per DR-016; permanent failures → `QUARANTINED`.
- **Backfill sync (FR-047):** scheduled every 30 min and on demand; cursor = last `modified` − 10 min overlap; documented pagination headers; `Retry-After` honoured on 429; bounded retries on 5xx and timeouts; 401/403 → integration `CREDENTIAL_ERROR` + `SYNC_FAILURE` exception; cursor advances only after a page is fully processed.
- **Failed-job console (FR-048):** search, inspect sanitized error, retry (idempotent, audited), discard with reason (audited); OWNER and OPERATIONS_MANAGER.
- **Integration health (FR-049):** last webhook, last sync, failure counts, credential status (never values), the "WooCommerce may disable this webhook after repeated failures" warning.
- **Web:** the "Integrations" item stops being "Planned": store list, connect form, health, inbox and jobs console, all lazy-loaded (R-031: the initial bundle is at 98.7 % of budget).
- **INT-WOO-V01:** a real WooCommerce on this machine with fictional data (D-2), used to record actual headers, signature, ping, status list, retry and disable behaviour, and to capture sanitized fixtures for CI.

## 2. Decisions (approved as recommended by the owner, 2026-11-15)

| # | Decision | Recommended | Alternative | Why it matters |
|---|---|---|---|---|
| D-1 | **DR-016 status mapping** | As proposed in docs/18, made explicit: `pending`, `failed`, `checkout-draft` → not ingested (inbox `IGNORED`, reason recorded); `processing` → CONFIRMED; `on-hold` → ON_HOLD; `completed` → FULFILLED only with shipment evidence, else CONFIRMED + timeline note; `cancelled` / `refunded` → CANCELLED while no shipment is beyond CREATED, else commercial status unchanged + `STOREFRONT_CONFLICT`; any other (custom) status → new order not ingested, existing order keeps its status, `source_status` recorded and `UNMAPPED_STATUS` opened. Final list checked against the local install (INT-WOO-V01) and any difference reported before merge | Map `completed` to FULFILLED unconditionally | Wrong commercial status; a storefront "completed" is not proof of delivery |
| D-2 | **Local WooCommerce for INT-WOO-V01** | Download official images and the plugin, run them only on this machine: `wordpress:php8.4-apache` (~279 MB), `wordpress:cli-php8.4` (~73 MB), `mariadb:11.8` (~106 MB) from Docker Hub, WooCommerce 11.3.0 zip (16.6 MB) from downloads.wordpress.org — about 475 MB compressed. Separate Compose project `orderbridge-woo` in `tools/woocommerce-local/`, bound to 127.0.0.1, fictional data, never exposed, never pushed as an image; credentials generated locally and git-ignored | No download: build only against documentation and hand-written fixtures; INT-WOO-V01 stays NOT RUN and the M6 exit criterion is PARTIAL | Without it, signature, ping and status behaviour stay UNVERIFIED |
| D-3 | **Development-only exception to the SSRF guard** so the API can call the local store (`http://localhost:8090`) | `INTEGRATION_DEV_ALLOWED_ORIGINS` (exact origins) honoured only when `NODE_ENV` is `development` or `test`; the API refuses to start if it is set with `NODE_ENV=production`; production rules unchanged (https, public DNS, resolved IP pinned for the request, no redirects). T-031 runs with the variable unset | Test only through injected transports (no real local store sync) | Needed for D-2; must never weaken production |
| D-4 | **Order data taken from WooCommerce** | `payment_method = "cod"` → COD (amount due = order total); anything else → PREPAID; currency other than EGP → inbox `QUARANTINED` (`UNSUPPORTED_CURRENCY`), never converted; customer matched by WooCommerce customer ID or normalized phone inside the workspace, else created; shipping and billing kept as the order address snapshot; line items by name, SKU, quantity and unit price in piasters; amounts parsed as exact decimals (more than 2 decimals → quarantined) | Ingest non-EGP orders flagged for review | Money rules (CLAUDE.md §7): no float, no silent FX |

Everything else follows approved docs (08 §3–§6, 06 §4.6) and is recorded as DR-054 "as built" at the end, as DR-052 was for M5.

## 3. Slices (each: schema → API → tests → UI)

| # | Slice | Tests |
|---|---|---|
| 1 | Migration: `integrations`, `integration_secrets`, `webhook_inbox`, `sync_cursors`; FK `orders.integration_id` → `integrations`; partial unique `jobs(type, idempotency_key)`; grants for the runtime role; inbox append-only except status columns | migration applies on a copy of the M5 schema; DB-01 with integrations |
| 2 | Crypto (AES-256-GCM, key versions, `INTEGRATION_ENCRYPTION_KEY`) and SSRF guard (scheme, DNS resolution, private / loopback / link-local / metadata / IPv6 ranges, IP pinning, no redirects) | T-031 (incl. DNS rebinding and redirect), unit crypto round-trip and tamper |
| 3 | Connect, test, rotate, disable API; health read model; audit | T-032 (rotation grace, credential error), RBAC matrix rows, BOLA |
| 4 | Webhook receiver | T-021, T-022, T-026, T-027, ping `IGNORED` |
| 5 | Inbox processor and WooCommerce order normalizer (DR-016, D-4) | T-023, T-024, T-025, storefront conflict, unmapped status, non-EGP quarantine |
| 6 | WooCommerce REST client and backfill sync job | T-028, T-029 (fake store via injected transport) |
| 7 | Jobs console API (search, inspect, retry, discard) | T-030 (poison, crash after commit, repeated retries) |
| 8 | Web: integrations list, connect, health, inbox, jobs console (lazy) | web tests; E2E with axe; bundle budget |
| 9 | INT-WOO-V01 on the local store (D-2, D-3): real webhook delivery and backfill, Template E filled with observations, sanitized fixtures | `e2e/woocommerce-local` opt-in spec (not in CI: CI has no WooCommerce) |
| 10 | Docs: 06, 07, 08 (Template E), 09 delta, 10 results, 12 risks, 18 DR-016 / DR-053 / DR-054, traceability, OpenAPI, M6 report and screenshots | gates |

## 4. Verification

Unit, integration on real PostgreSQL 18, E2E with axe, OpenAPI drift, secret scan, dependency review, audit, build and bundle — as in M5. Every test case named T-021…T-032 maps to a test title. Mutation checks on the signature check, the stale/conflict rule and the SSRF guard. Evidence screenshots from the running app with fictional data. CI cannot run WooCommerce; INT-WOO-V01 evidence is local and labelled as such.
