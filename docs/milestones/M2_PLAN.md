# M2 — Scoped execution plan (orders, manual entry, CSV import, orders workspace)

| Field | Value |
|---|---|
| Status | Working plan, written before coding (owner authorization "M2 IMPLEMENTATION AUTHORIZATION", 2026-11-08) |
| Branch | `feature/m2-orders-ingestion` from `main` @ `dafd4fc` (main CI run 42491089917 green) |
| Stories | US-011 … US-017 ([03](../03_USER_STORIES.md)); FR-011 … FR-017 ([02 §3.2](../02_REQUIREMENTS.md)) |
| Out of scope | M3+ (shipments, exceptions, returns, COD, WooCommerce). No shipment, exception, return or settlement record is created or shown as if it existed. |

## 1. Pre-flight (Phase 0)

- `main` = `origin/main` = `dafd4fc` (merge of PR #1); tree clean; branches `m1-foundation`, `m1-release`, `main` kept.
- GitHub Actions on `main`: run 42491089917, completed, success.
- Open items carried from M1: R-7 `TRUST_PROXY` parsing, R-8 unused `isAppError`, R-9 duplicate UUID regex, stale M1 readiness wording, E-6 P2-2 audit phone table, 609 kB bundle; E-1, E-2, E-4 stay open (not part of M2).
- No open P0. No P1 blocks M2.

## 2. Interpretations that need owner confirmation

These fill gaps in the approved docs. Each is listed again in the M2 report under "Decisions requiring owner approval". None changes an approved rule.

| ID | Gap | M2 choice |
|---|---|---|
| M2-D1 | docs/07 says imports are `multipart/form-data` | The file is sent as the raw request body (`Content-Type: text/csv`, 5 MB cap, `?fileName=`). No multipart parser dependency is added. Same limits, same checks. |
| M2-D2 | "Totals consistent" (O3) is not defined | `cod_amount_due + prepaid_amount = items_subtotal + shipping_charged_to_customer − discount`. PREPAID orders need `cod_amount_due = 0`. Checked when a draft is confirmed and for every imported row. A draft may be saved inconsistent (it is a draft). |
| M2-D3 | No order-edit endpoint in docs/07 | `PATCH WS/orders/{id}` with `expectedVersion`. Only `MANUAL` orders in `DRAFT`. Editable: customer, items, amounts, payment method, placed-at. Imported orders are never edited (BS-02). Each edit writes an `order_revisions` row (changed field names; no PII values). |
| M2-D4 | CSV layout for multi-item orders | One row = one order with one item line. `external_id` must be unique in the file (BS-01). Multi-item orders: manual entry for now. |
| M2-D5 | Phone-suffix search (SCR-07) can reveal a 4th digit to roles that only see the masked phone (last 3) | `phoneLast4` search allowed only for roles that can reveal (`customer.pii.reveal` Y or S); FINANCE and VIEWER get 403. |
| M2-D6 | `order_number` generation | Per-workspace integer from a counter table (`order_number_counters`), starting at 1001; displayed `#1001`. |
| M2-D7 | Saved mapping profiles (`mapping_profiles`) | Deferred to M3 (needed for carrier events). In M2 the confirmed mapping is stored on the import batch (`mapping_json`). |

## 3. Constrained by the state machine in M2 (no shipments yet)

- Implemented: O1 (manual → DRAFT), O2 (CSV → CONFIRMED), O3, O4, O5, O6, O7, O8, O12 (PROCESSING → FULFILLED with a required evidence note).
- Not reachable in M2, so returned as `409 ILLEGAL_TRANSITION`: O9 needs an active shipment; O10 and O11 need `CANCEL_REQUESTED`. O13 (FULFILLED → CLOSED) needs delivery data and is deferred to M3.
- US-015 scenario 1 (`CANCEL_AFTER_HANDOVER`, T-067) is M3. US-014 shipment/exception/return/COD timeline entries are M3–M5.
- `hasOpenException` and `carrier` filters (FR-013) wait for M3. The query schema rejects them (422).
- SUPPORT_AGENT reveal needs an assigned exception or return (none exist), so it is denied in M2.

## 4. Work breakdown

1. **Schema + migration** (`m2_orders`): `customers`, `orders`, `order_items`, `order_status_history` (append-only), `order_revisions` (append-only), `order_number_counters`, `notes` (append-only), `import_batches`, `import_rows`, `outbox_events`. Tenant-scoped uniques, composite FKs, checks (amounts ≥ 0, `currency = 'EGP'`, quantities), list indexes, grants (`ob_app` INSERT/SELECT only on append-only tables), triggers.
2. **Domain units**: money parsing (exact, no floats), Egyptian phone normalization and masking, order state machine with guards, CSV parser (RFC 4180, quoting, BOM, delimiters, ragged rows), encoding detection (UTF-8, UTF-8-BOM, Windows-1256), row validation, CSV export cell neutralization.
3. **Orders API**: create (IK), list (filters, keyset cursor bound to filters, `includeCount`), detail (role-masked PII, `allowedTransitions`), edit (draft only, version), transitions (IK, version), notes (IK, plain text ≤ 4,000, revisions), timeline, reveal (audited, `no-store`, rate limited).
4. **Import API**: upload (IK, caps, magic-byte rejection), preview (encoding/delimiter/date format/mapping confirmation → diagnostics, nothing but staging rows written), rows (paginated diagnostics), commit (IK; `ALL_OR_NOTHING` | `VALID_ROWS_ONLY`; batch row lock; re-check duplicates at commit; file-hash guard), discard, error report (formula-safe CSV).
5. **Web**: orders list (filters, cursor "Load more", count announcement, column visibility, mobile cards + table toggle), order detail, create/edit order, import wizard, nav item enabled.
6. **Tests and gates**: see §5; 5,000-order two-workspace scale test; Playwright journeys; axe.
7. **Debt**: R-7, R-8, R-9, stale readiness doc, E-6 P2-2 (shared responsive table/card pattern used by orders and audit), bundle split by route.
8. **Docs**: M2 report, final review, traceability, docs/06/07 deltas, decisions.

## 5. Requirement → test map

| Req / story | Acceptance | Tests (planned) |
|---|---|---|
| FR-011 / US-011 | DRAFT with `cod_amount_due_minor = 100000` for EGP 1,000.00; double submit → one order | unit money; int `orders.create`; T-039 replay + key reuse; concurrent same-key create; E2E create |
| FR-012 / US-012 | 200 rows (3 invalid, 2 in-file duplicates) → preview 195 valid, nothing created; valid-only commit → 195 orders + batch + error report; all-or-nothing refuses; re-import → no duplicates | unit CSV parse/validate; int import preview/commit/discard/error-report; T-061, T-062, T-063, T-064; concurrent commit; retry after lost response; E2E import + re-import |
| FR-013 / US-013 | filters, search, stable keyset pages, no skip/repeat, page size 50 | unit filter parsing; int list filters, cursor/filter mismatch, 5k two-workspace walk (no gaps, no dupes, no leakage); perf measurement |
| FR-014 / US-014 (M2 part) | timeline of order history, edits, notes with source and actor | int timeline order; E2E view history |
| FR-015 / US-015 (M2 part) | legal transitions only; stale version → 409 `VERSION_CONFLICT`; illegal → 409 `ILLEGAL_TRANSITION` | unit exhaustive state machine; int transitions, conflict, concurrent transitions, role denial |
| FR-016 / US-016 | masked by default; VIEWER/FINANCE never receive full phone/address; reveal audited | T-038 per-role API payload check; reveal audit; reveal rate limit; log redaction (T-040) |
| FR-017 / US-017 | append-only notes, ≤ 4,000 chars, plain text | int notes; DB rejects UPDATE/DELETE; web renders `<script>` as text |
| FR-007 / T-034 | cross-tenant IDs → 404 for every new route | int cross-tenant matrix over all M2 routes |
| T-033 | every route has an access rule; negative role matrix | route inventory + role matrix |
| NFR-001 | list p95 measured on 5k fixture | perf script, machine spec reported |
| NFR-003 | 5,000-row preview ≤ 30 s; caps | int large-file preview timing; caps |

## 6. Stop conditions

Stop and report if: a migration would need to touch existing data destructively; an approved rule conflicts with an M2 requirement in a way §2 cannot record; a red gate cannot be fixed without weakening a test. No push, PR, merge, deploy or M3 work without owner approval.
