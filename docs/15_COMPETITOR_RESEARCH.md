# 15 — Competitor Research and Research Log

| Field | Value |
|---|---|
| Status | APPROVED BASELINE (M0, owner 2026-11-08) — desk research only, no merchant interviews |
| Date checked | 2026-11-08 (Africa/Cairo) |
| Method | Public web pages fetched read-only; text extracted by an automated reader; no logins, no trials, no pricing calls |
| Related | [01_PRODUCT_PRD.md](01_PRODUCT_PRD.md), [08_INTEGRATIONS.md](08_INTEGRATIONS.md), [16_VALIDATION_INTERVIEW_GUIDE.md](16_VALIDATION_INTERVIEW_GUIDE.md) |

> **Validity rule.** Every row below reflects only what a public page showed on the check date. Vendor claims are reported as *vendor claims*, never as facts about the market. No market share, adoption or merchant-satisfaction figure is stated anywhere in M0 because none was verified.

## 1. Research log

| # | Source | URL | Checked | Available? | What was usable | Evidence tag |
|---|---|---|---|---|---|---|
| RL-01 | WooCommerce REST API docs | https://woocommerce.github.io/woocommerce-rest-api-docs/ | 2026-11-08 | Partial (very long page; first 100k chars read) | HTTPS Basic auth with consumer key/secret; query-string fallback; OAuth 1.0a one-legged over HTTP; `X-WP-Total`, `X-WP-TotalPages`, `Link` pagination headers; default `per_page`=10. Webhook section, order-status enum and rate limits **not read** | RESEARCH-VALIDATED (for items listed) |
| RL-02 | WooCommerce developer docs — Webhooks | https://developer.woocommerce.com/docs/best-practices/urls-and-routing/webhooks/ | 2026-11-08 | Yes | Webhook statuses Active / Paused / Disabled; disabled "after 5 retries by default" on non-success; 2xx/301/302 treated as success; secret defaults to API user consumer secret; `woocommerce_max_webhook_delivery_failures` filter. Header names and algorithm **not stated** on this page | RESEARCH-VALIDATED |
| RL-03 | WooCommerce source `class-wc-webhook.php` (trunk) | https://raw.githubusercontent.com/woocommerce/woocommerce/trunk/plugins/woocommerce/includes/class-wc-webhook.php | 2026-11-08 | Yes | `generate_signature`: `base64_encode(hash_hmac('sha256', body, secret, true))` (algorithm filterable via `woocommerce_webhook_hash_algorithm`); headers `X-WC-Webhook-Source`, `-Topic`, `-Resource`, `-Event`, `-Signature`, `-ID`, `-Delivery-ID`; delivery ID = `wp_hash(webhook_id . unix_seconds)` (not guaranteed unique); 60 s timeout, redirects disabled; failure counter, default max 5, disable path. **Trunk ≠ the version a pilot store runs** — must be re-verified against the store's installed version (INT-WOO-V01) | RESEARCH-VALIDATED (source code, trunk, date-bound) |
| RL-04 | Bosta documentation landing | https://docs.bosta.co/ | 2026-11-08 | Shell only (JS-rendered) | Title "Bosta Documentation", links to "API Reference". Auth, webhooks, states, COD/settlement endpoints, sandbox and rate limits **not visible** | UNVERIFIED |
| RL-05 | Bosta API reference | https://docs.bosta.co/api/ | 2026-11-08 | Shell only (JS-rendered) | Navigation only | UNVERIFIED |
| RL-06 | Bosta marketing / FAQ | https://bosta.co/en-eg , https://bosta.co/en-eg/faq | 2026-11-08 | Title only (JS-rendered) | "Fastest Courier & Shipping Services \| Bosta Egypt" — capabilities not readable | UNVERIFIED |
| RL-07 | ShipBlu | https://shipblu.com/ | 2026-11-08 | Yes | Giza, Egypt. Dashboard with invoices/statements and performance analytics; "Instant Payout" of cash collections (vendor claim); real-time tracking; WooCommerce/Shopify/Magento integrations; API. Pricing amounts not shown. Returns not described | RESEARCH-VALIDATED (as vendor claims) |
| RL-08 | EasyOrders | https://www.easyorders.eg/ | 2026-11-08 | Yes | Arabic-market store builder with order management, "fake-order blocker", COD among payment methods, integrations with ">100" shipping companies (unnamed). Public pricing shown: Standard free + USD 0.04/order; Professional USD 100/month. Returns not described | RESEARCH-VALIDATED (vendor page, date-bound) |
| RL-09 | Zoho Inventory | https://www.zoho.com/inventory/ | 2026-11-08 | Yes | Sales orders, sales returns (no RMA detail), shipment tracking, carrier integrations (UPS, DHL, Aramex, FedEx, …), Shopify/WooCommerce/Etsy. COD not mentioned. Public tiers shown (Free → Enterprise, USD/org/month, billed annually) | RESEARCH-VALIDATED (vendor page, date-bound) |
| RL-10 | AfterShip Returns | https://www.aftership.com/returns | 2026-11-08 | **No (HTTP 403)** | Nothing | UNVERIFIED |
| RL-11 | OWASP ASVS | https://asvs.owasp.org/ | 2026-11-08 | Yes | ASVS **5.0.0**, published 30 May 2025. Chapter list not shown on landing page | RESEARCH-VALIDATED |
| RL-12 | OWASP API Security Top 10 2023 | https://api-security.owasp.org/editions/2023/en/0x11-t10 | 2026-11-08 | Yes | API1–API10:2023 names (used in [09](09_SECURITY_THREAT_MODEL.md)) | RESEARCH-VALIDATED |
| RL-13 | RFC 9457 Problem Details | https://www.rfc-editor.org/rfc/rfc9457 | 2026-11-08 | Yes | `application/problem+json`; members `type`, `title`, `status`, `detail`, `instance`; obsoletes RFC 7807 | RESEARCH-VALIDATED |
| RL-14 | DLA Piper — Egypt data protection summary | https://www.dlapiperdataprotection.com/index.html?t=law&c=EG | 2026-11-08 | Yes (secondary source) | Law No. 151 of 2020; Personal Data Protection Centre; licence/permit regime; DPO; 72 h breach notice to Centre; cross-border restrictions; Executive Regulations "recently issued" (no date given) | SECONDARY SOURCE — **requires Egyptian counsel**; not legal advice |
| RL-15 | DataGuidance Egypt note | https://www.dataguidance.com/notes/egypt-data-protection-overview | 2026-11-08 | No (title only) | Nothing | UNVERIFIED |

**Follow-up research tasks (not done in M0):** RS-01 read Bosta API reference in a real browser and record auth/webhook/state/COD sections; RS-02 confirm WooCommerce webhook behaviour on the pilot store's installed version; RS-03 AfterShip/Loop returns feature review via accessible page; RS-04 obtain primary text of Law 151/2020 and Executive Regulations through counsel; RS-05 identify 2–3 additional Egyptian couriers' merchant statement formats (only from authorized merchants).

## 2. Competitor / alternative matrix

Columns describe what the public page showed; "—" = not shown, not "absent".

| Alternative | Category | Egypt focus | Orders | Shipment tracking | Exception / action queue | Returns workflow | COD statement reconciliation | Multi-carrier | Source |
|---|---|---|---|---|---|---|---|---|---|
| Courier merchant dashboard (e.g. Bosta) | Carrier-owned | Yes | — | Likely (title only) | — | — | — | No (single carrier by nature) | RL-04..06 (UNVERIFIED) |
| ShipBlu | Carrier-owned | Yes (Giza) | Via integrations | Yes (claim) | — | — | Statements/invoices on dashboard; payout claim | No | RL-07 |
| EasyOrders | Store builder + OMS | Yes (Arabic markets) | Yes | "Order tracking" in app | — | — | — (COD as payment method only) | ">100" carriers (unnamed) | RL-08 |
| Zoho Inventory | Inventory/OMS | No (global) | Yes | Yes | — | "Sales returns" | — | Yes (international carriers) | RL-09 |
| AfterShip Returns | Returns SaaS | Unknown | — | — | — | Unknown (403) | — | — | RL-10 (UNVERIFIED) |
| Spreadsheets + WhatsApp + carrier portal | Status quo | Yes | Manual | Manual copy | Manual / memory | Manual | Manual comparison | Manual | DOCUMENTED HYPOTHESIS (to validate in interviews) |

## 3. Interpretation (hypotheses, not findings)

- **H-COMP-1 (DOCUMENTED HYPOTHESIS):** No public page reviewed showed a *carrier-neutral* queue that joins order, shipment, return and COD-statement discrepancies with ownership and SLA. This may mean a gap — or that merchants do not value it enough to pay. Interviews must test willingness, not existence.
- **H-COMP-2:** Carrier dashboards are free to the merchant and already hold the logistics truth; OrderBridge must add value *across* carriers and *after* the event (who acts, was money right), not duplicate tracking.
- **H-COMP-3:** Store builders (EasyOrders) bundle order management cheaply; OrderBridge must integrate with them (V1.1+) rather than replace them.
- **Strongest competitive risk:** a large courier or store builder ships "exceptions + COD reconciliation" inside its free dashboard. Mitigation in [12_RISK_REGISTER.md](12_RISK_REGISTER.md) R-003.

No screenshots of competitor products were taken or are reproduced. Do not copy competitor interfaces ([08 runbook](reference/08_UI_UX_SKILLS_RUNBOOK.md) §1).
