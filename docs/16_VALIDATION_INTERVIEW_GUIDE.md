# 16 — Validation Interview Guide

| Field | Value |
|---|---|
| Status | **NOT CONDUCTED** — protocol only. No interviews have taken place; no quotes or findings exist. |
| Date | 2026-11-08 |
| Related | [01_PRODUCT_PRD.md](01_PRODUCT_PRD.md) hypotheses H-01…H-06, KPI gate; [reference/10 Template F](reference/10_REPORT_AND_REVIEW_TEMPLATES.md) |

## 1. Purpose

Test whether the problems in the PRD exist, recur and cost enough to matter — **before** building past M3 (DR-015). Interviews test *past behaviour*, not opinions about a future product.

## 2. Participants and recruitment (plan)

| Item | Plan |
|---|---|
| Sample | 5 merchants for discovery; 3–5 of those (or others) as pilot candidates |
| Screener | Sells online in Egypt; ships with ≥ 1 courier; offers COD; 50–1,000 orders/month (self-reported); has ≥ 2 people handling orders |
| Mix | At least 2 WooCommerce stores; at least 1 non-WooCommerce (store builder / social commerce); at least 2 different couriers across the sample |
| Recruitment channels | Owner's professional network; merchant communities — **owner performs outreach**; Claude does not message anyone |
| Incentive | None promised in M0 (owner decision) |
| Roles to speak to | Owner + whoever reconciles courier cash (may be the same person) |

## 3. Consent and data handling

- Read aloud before starting: purpose, duration (~45 min), voluntary, can stop anytime, notes taken, no recording unless separately agreed, pseudonymized session code (e.g. `M-01`), no personal or customer data requested.
- **Ask participants not to show real customer names, phones, addresses or statements.** If they share a statement, request a header row / blanked template only.
- Notes stored in `docs/research/` (to be created when interviews happen) using Template F; no identifying details.
- Record consent as "consent given: YES, date" in session notes. If consent is not given, do not take notes.

## 4. Protocol (≈ 45 minutes)

Rules for interviewer: ask about **the last time**, not "usually"; do not describe OrderBridge until section E; do not suggest answers; prefer "walk me through…" and "what happened next?".

### A. Context (5 min)
- A1. Walk me through what happens between a customer placing an order and you having the money in your account.
- A2. Which tools do you use for each step? (storefront, courier portal, spreadsheet, chat apps)
- A3. Who in the team touches an order, and for what?

### B. Volume and payment mix (5 min)
- B1. Roughly how many orders did you ship last month?
- B2. Which couriers did you use last month?
- B3. Of last month's orders, roughly what share was cash on delivery?

### C. Delivery problems (10 min)
- C1. Tell me about the last delivery that went wrong. What happened, step by step?
- C2. How did you find out? How long after it happened?
- C3. Who handled it? How did you know it was finished?
- C4. In the last 30 days, how many times did something similar happen? How do you know?
- C5. What did it cost you (time, money, a lost customer)?

### D. Cash on delivery and courier statements (12 min)
- D1. Walk me through the last time you received money from a courier. What did you receive (file, message, transfer)?
- D2. How did you check whether the amount was right? How long did that take?
- D3. Tell me about the last time the amount was not what you expected. What did you do?
- D4. Have you ever found a parcel that was delivered but never paid for? How did you find it?
- D5. Who is allowed to decide a difference is "acceptable"? Is that written down anywhere?

### E. Returns (5 min)
- E1. Tell me about the last return or exchange. What did the customer send back, and what did you decide?
- E2. Where is that decision recorded today?

### F. Reaction and priorities (8 min) — only now describe the concept in two sentences
- F1. If one of these problems disappeared tomorrow, which would you choose? Why?
- F2. What would you need to see to trust a tool with checking courier money?
- F3. What would stop you from connecting your store or uploading courier statements to a tool like this? (data, cost, staff habits)
- F4. How do you pay for software today, if at all? (do **not** quote a price)

### Close
- Anything I should have asked? May we contact you for a 2-week pilot with fictional data first? (record YES/NO)

## 5. Synthesis rules

| Signal | Counts as evidence for | Threshold for DR-015 gate |
|---|---|---|
| Concrete incident in last 30 days (C1/C4) with consequence (C5) | H-02 exceptions | ≥ 3 of 5 merchants for exceptions **or** COD |
| Manual statement checking > 1 h/month or found discrepancy (D2/D3) | H-01, H-02 COD | (as above) |
| Chose a problem in F1 that maps to an MVP module | H-03, H-05 | Report distribution, no threshold |
| Data-sharing blockers (F3) | R-006, R-008 | Any repeated blocker becomes a risk entry |

Output: `docs/research/INTERVIEW_SYNTHESIS.md` with counts per signal, **no invented quotes**, and a recommendation to the owner (continue / pivot scope / stop).

## 6. Pilot recruitment plan (3–5 merchants, after M7)

1. Pilot phase 1 (fictional data): merchant staff use the demo workspace for task-based usability sessions (Template F).
2. Pilot phase 2 (real data) — **blocked** until: counsel review (DR-014), MFA for privileged roles (DR-009), M7 security gates green, written owner approval, signed merchant agreement. None of these exist in M0.
