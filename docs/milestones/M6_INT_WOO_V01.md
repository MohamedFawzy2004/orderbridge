# INT-WOO-V01 — local WooCommerce check (M6 slice 9)

| | |
|---|---|
| Status | **DONE (local)** — run on this machine only; CI has no WooCommerce, so CI evidence for this check does not exist |
| Recorded | 2026-11-16 03:48 UTC, final run (earlier runs that found the two defects below are not counted) |
| Branch / base commit | `feature/m6-woocommerce`, working tree on top of `017ff4a` (fixes below are in the same commit as this file) |
| Store | WordPress 7.1.4, WooCommerce 11.3.0, PHP 8.4.27, currency EGP, country EG |
| Images | `wordpress:php8.4-apache` (63dbbdf2c9ea), `wordpress:cli-php8.4` (37b7e3ed9b53), `mariadb:11.8` (d36f18d65a04), Docker Engine 29.9.2 |
| Plugin | `woocommerce.11.3.0.zip` from downloads.wordpress.org, SHA-256 `d9eb1e46df8309eb37b6f7f3fba51480f2a9a00e7feb10b1487592fde39accc6` |
| OrderBridge | built API + web, `APP_ENV=test`, test database, `INTEGRATION_DEV_ALLOWED_ORIGINS=http://localhost:8090` (D-3), Node 24.19.0, Playwright 1.64.1, Chromium |
| How to repeat | `node tools/woocommerce-local/woo.mjs setup`, then `WOO_LOCAL=1 INTEGRATION_DEV_ALLOWED_ORIGINS=http://localhost:8090 npx playwright test e2e/woocommerce-local.e2e.ts` |
| Data | Fictional only: store "Fictional Nile Goods", products FIC-LANTERN / FIC-SCARF, customer "Nour Fictional" |

## Differences from a real store (test environment only)

The store runs in Docker and delivers to the API on the host. Three settings in `tools/woocommerce-local/mu-plugins/orderbridge-local.php` make that possible; none of them is something OrderBridge asks merchants to do.

1. **Synchronous delivery** (`woocommerce_webhook_deliver_async` → false) and WP-Cron disabled. Real stores queue deliveries in Action Scheduler. Timing, batching and retry-by-queue were **not** observed.
2. **`host.docker.internal` allowed** as an external host, ports 3000/3100 allowed. A real store refuses private addresses (correctly).
3. **Plain HTTP** to `http://localhost:8090`, allowed only by the development exception D-3. OrderBridge therefore used OAuth 1.0a one-legged signing (WooCommerce ignores Basic auth over HTTP). Production uses HTTPS with Basic auth; **that path was not exercised against a real store** (unit-tested with injected transports only).

## Observations

| # | What | Observed | Matches docs/08 and the M6 decisions? |
|---|---|---|---|
| O-1 | Order status list | `pending, processing, on-hold, completed, cancelled, refunded, failed, checkout-draft` | Yes — exactly the D-1 list; no custom statuses on a fresh install |
| O-2 | Ping on webhook creation | Sent once per webhook, **unsigned**: form body `webhook_id=N`, User-Agent only, no `X-WC-Webhook-*` headers. OrderBridge answers 200 and stores nothing; the store keeps each webhook `active` with 0 failures | Yes (unsigned-ping branch). docs/08 listed the ping shape as unknown; now recorded |
| O-3 | Delivery headers (from WooCommerce's own delivery log; bodies are not logged without `WP_DEBUG`) | `User-Agent: WooCommerce/11.3.0 Hookshot (WordPress/7.1.4)`, `Content-Type: application/json`, `X-WC-Webhook-Source: http://localhost:8090/`, `-Topic: order.created`, `-Resource: order`, `-Event: created`, `-Signature` (base64), `-ID` (webhook number), `-Delivery-ID` (32 hex characters) | Yes. Delivery-ID is opaque, which supports not deduplicating on it (docs/08 §4) |
| O-4 | Signature | Every signed delivery verified with HMAC-SHA256 over the raw body, base64 (all deliveries processed) | Yes |
| O-5 | Creating one order | Two deliveries: `order.updated` (stored, `IGNORED` as the same revision) and `order.created` (`PROCESSED`) | Yes — dedup by revision held |
| O-6 | COD order, 2 × EGP 450.00 | `CONFIRMED`, `COD`, items 90000, total 90000, COD due 90000 piasters, EGP, totals consistent | Yes |
| O-7 | `on-hold` → `completed` → `cancelled` on that order | `ON_HOLD` → `CONFIRMED` (hold released, not fulfilled) → `CANCELLED` | Yes **after fix F-1** |
| O-8 | Order created as `pending` | Inbox `IGNORED`, reason `STATUS_NOT_INGESTED`, no order | Yes (D-1) |
| O-9 | Backfill with webhooks paused, "Sync now" | The missed order arrived through `BACKFILL` and was `PROCESSED`, over OAuth 1.0a | Yes |
| O-10 | Store-side wrong secret, repeated deliveries | OrderBridge refused each one (401) and stored nothing. WooCommerce's failure count rose 1…6 with the webhook still active; on the 7th delivery it was `disabled` | Yes. docs/08 said "after repeated non-success (default 5)": precisely, disabled once the count exceeds 5 |
| O-11 | Governorate | WooCommerce stores Egyptian governorates as codes (`EGC` for Cairo) | **No — fixed in F-2** |

## Defects found and fixed

| # | Defect | Fix | Test |
|---|---|---|---|
| F-1 | A storefront `completed` on an order OrderBridge had on hold left it `ON_HOLD`, although the store no longer had a hold. D-1 says `completed` without shipment evidence means `CONFIRMED` | `planStatus` releases the hold to the previous status with a recorded reason; still never `FULFILLED` without a picked-up shipment (`apps/api/src/modules/orders/storefront.ts`) | `m6-processor.int.test.ts` "INT-WOO-V01: completed on a held order releases the hold" (fails with the fix removed) |
| F-2 | Orders showed the governorate as `EGC` | The 27 codes from `WC()->countries->get_states('EG')` on 11.3.0 map to names when the address country is EG; anything else passes through (`woo-order.ts`) | `m6-integrations.test.ts` "Egyptian governorate codes"; INT-WOO-V01 O-6 now shows `Cairo` |

Both go into DR-054 (as-built deviations) and are reported before the merge.

## Not covered here

- HTTPS with Basic auth against a real store, Action Scheduler timing, and a store on another version or with custom statuses or plugins: **NOT RUN**. A pilot store needs its own check before live use (docs/13).
- Refunds, multi-currency and order deletion: not exercised locally. `order.deleted` is ignored by design (DR-054).

Raw observation file: `tools/woocommerce-local/.evidence/int-woo-v01.json` (git-ignored; regenerated by each run).
