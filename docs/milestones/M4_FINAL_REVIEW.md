# M4 final review

| | |
|---|---|
| Date | 2026-11-11 |
| Scope | Branch `feature/m4-returns` (`213facf..HEAD`) against the M4 authorization, CLAUDE.md, [M4_PLAN.md](M4_PLAN.md) and the approved decisions DR-007, DR-008, DR-049, DR-050 |
| Author | Claude Code, the implementer. **One self-review pass**, not an independent audit. No score or rating is given |
| Companions | [M4_REPORT.md](M4_REPORT.md) (acceptance criteria and evidence), [M4_RELEASE_READINESS.md](M4_RELEASE_READINESS.md), [M4_PROGRESS.md](M4_PROGRESS.md) |

## 1. Findings and what was done

Found by running every gate, the M3 scale fixture, the migration upgrade check, a pg query trace, and by reading the M4 diff against the ten review areas in §2. Every fix has a test that fails without it.

| ID | Finding | Severity | Action | Status |
|---|---|---|---|---|
| F-1 | Settings had four tabs after M4 (Workspace, Business hours and SLA, Returns, My account). The tab row could not wrap, so the page scrolled sideways at 320 px; the M1 E2E test "responsive shell at 320–1920 px" failed. The M4 E2E checks covered the returns screens only | High (M1 regression; WCAG 1.4.10 reflow) | Tab row wraps (`flex-wrap`), labels never break inside | Fixed (`690aa4e`); M1 test passes unchanged |
| F-2 | `GET …/orders/{id}/returnable` reported `deliveredQty: 0` for a delivered order until its first return wrote the stored count (DR-050), while `returnableQty` said 3 | Medium (contradictory API data) | Before the first return, a delivered order reports every ordered unit as delivered | Fixed (`690aa4e`); T-045 test asserts the state before any return |
| F-3 | The returns service ran reads with `Promise.all` on a transaction client in three places (`deliveryFacts`, the detail loader after a command, `LINK_SHIPMENT`): overlapping queries on one connection, which pg 8 warns about and pg 9 refuses (same defect class as M3 F-2) | Medium (future breakage) | Reads made sequential where the client can be a transaction; the pool-only read keeps `Promise.all` | Fixed (`690aa4e`) |
| F-4 | The pg overlap warning still appears once per integration file that writes shipments (M3 `shipments`, `exceptions`, and M4 `returns`). A query trace shows it comes from Prisma itself: one `findFirst` with several `include` relations inside an interactive transaction loads the relations in parallel on the same connection. The shipments module, its tests and the dependency versions are unchanged since M3, so this predates M4 | Low now (works on pg 8.23.1, pinned exactly); High if pg is upgraded to 9 | Recorded as R-032; check Prisma's relation loading before any pg 9 bump (M7) | Open (pre-existing) |
| F-5 | The pure return rules (`state.ts`: role × status commands, delivery basis, window, discount split, refund cap) had no unit tests; only integration tests reached them | Medium (test gap on money and permission rules) | `m4-domain.test.ts`, 17 tests | Fixed (`690aa4e`) |
| F-6 | docs/06 claimed DB-08 (append-only history) for the return tables, but no test tried to edit or delete them without the API | Medium (unsupported claim) | Test as the runtime role and as the migration role: UPDATE/DELETE refused on `return_events`, `return_resolutions`, `return_items`, `returns`; identity triggers fire; the superseded stamp can be set once only | Fixed (`690aa4e`) |
| F-7 | No M4 API test sent a stale `expectedVersion`, and none checked that return responses mask contact details (the E2E stale-screen test and the shared M2 masking tests covered them only indirectly) | Medium (unproven controls) | Integration test: stale version → 409 `VERSION_CONFLICT`, nothing changed; list and detail bodies contain the masked phone, never the raw phone or street line | Fixed (`033fc1f`) |
| F-8 | The first scale-fixture run failed with a request `ETIMEDOUT` after 31 s while unit suites ran in parallel on the same laptop; run alone it passed in 377 s | Low (test environment sensitivity, not a product defect) | Run the fixture alone; noted in M4_REPORT §5.2 | Noted |
| F-9 | API refund-cap messages state the cap in piasters ("at most 42750 piasters"). The web shows these fields as money ("At most EGP 427.50."), but other API clients get the raw unit | Low (API wording) | None in M4; format with the shared money helper in M7 | Open |
| F-10 | Order timeline `RETURN` entries are text ("RT-1001: Closed") without a link to the return; the order's Returns panel has the link | Low | None in M4 (M7 UX pass) | Open |
| F-11 | The order screen's Returns panel adds one list request per order view | Low (fine at pilot volumes) | None; measure with NFR-001 in M7 | Open |
| F-12 | Returns list filter row: the search field's help text pushes its label slightly out of line with the other labels at 1440 px | Nit | None (M7 UX pass) | Open |
| F-13 | Returns list p95 at volume not measured (NFR-001); the scale fixture has no returns | Low | M7 performance pass | Open |
| F-14 | Before approval, the return's decision section shows "Refund limits · Items EGP 0.00" with no hint that the limit is set by approval; the empty Received and Condition cells sit side by side and read as "— —" (screenshot `return-needs-review-1440`) | Nit | None in M4 (M7 UX pass) | Open |

## 2. Review by area

1. **Requirements coverage.** US-028…US-033 and FR-029…FR-036 each have an API test against real PostgreSQL; the E2E journey covers order → delivered → request → approve → receive → inspect → decision → close, plus invalid and conflicting flows (M4_REPORT §1). Not built, by decision: photos (DR-008), automatic exchange orders and any money movement (DR-007), COD adjustments (M5).
2. **Architecture.** One new module (`returns`) with pure rules in `state.ts` and I/O in `service.ts`; one worker consumer; no change to shipment code. Return status, order status and shipment status stay separate machines; a return never writes a shipment, and orders only read returns (timeline, O13 guard).
3. **Database.** One additive migration; composite tenant FKs; checks tie each status to its facts; DB-04 trigger with row locks; append-only history and decisions; upgrade check on 209,698 fictional rows: 446 ms, every M1–M3 row count unchanged (M4_REPORT §5.3).
4. **Money.** Integer piasters end to end (`bigint` in the API, `BIGINT` in PostgreSQL, strings in JSON); discount split by largest remainder so parts add up exactly; cap floored per return so separate returns never exceed a line; shipping capped across the order's returns under the order row lock. No float near money (grep of the module). `moneyMoved: false` everywhere; the UI never says "refunded".
5. **Concurrency.** Order-item rows locked in id order before counting; the DB trigger re-checks; `expectedVersion` on every write; Idempotency-Key replay. T-046: three concurrent requests for the last units → exactly one 201.
6. **Security.** Route inventory 71/81 with one permission each; FINANCE cannot approve, VIEWER cannot mutate, SUPPORT cancels only its own returns before receipt; cross-workspace ids answer 404; contact details masked; free text length-limited and rendered as text (docs/09 §12).
7. **Accessibility.** Every M4 screen scanned with axe in the E2E journeys; dialogs focus their first field and return focus; the return detail's `<h1>` takes focus on load; status uses text plus badge, never colour alone; errors use the shared error summary linked to fields. Not tested: a manual screen-reader pass.
8. **Responsive behaviour.** No horizontal overflow at 360/390/768 for the list and detail (E2E); 320–1920 px shell test passes again after F-1; tables become cards below 768 px.
9. **UI/UX consistency.** Built only from the existing `ui.tsx` components and tokens; no new colours or fonts; copy follows the M1–M3 voice. The decision dialog states its caps before the user types; the success notice says "Decision recorded — no money has been transferred."; the policy screen says it is the merchant's policy, not the customer's legal rights.
10. **M1–M3 regressions.** Full unit, integration and E2E suites rerun on the final code (M4_REPORT §5.1). One regression found and fixed (F-1). The M3 scale fixture passes on M4 code.

## 3. UI review from screenshots

Captured from the running app by `e2e/screenshots-m4.e2e.ts` on a clean tree at `009258b` (fictional data; viewport, commit and time in [metadata.json](m4-screenshots/metadata.json)). Reviewed by looking at each image. Impeccable was **not run** (tooling decision A-1); no 0–20 score is given.

| Screenshot | What it shows | Observation |
|---|---|---|
| `returns-list-1440`, `returns-list-390` | Tabs with counts, filters, rows / cards with status badge and "Outside window" flag | Tabs wrap at 390 px; cards readable. F-12 (label alignment) |
| `create-return-1440`, `create-return-390` | Per-line quantity, "Can return" count, reason and details | Limits stated before input; submit stays reachable |
| `return-needs-review-1440` | Next actions Approve / Reject / Cancel; masked phone | F-14 |
| `receipt-dialog-1440` | Receipt per item, capped at approved | None |
| `decision-dialog-1440` | Caps stated under each field; "OrderBridge records what was decided" notice | None |
| `return-decision-recorded-1440`, `-390` | "Decision recorded — no money has been transferred."; revision 1; history | None |
| `order-detail-returns-1440` | Order Returns panel and `RETURN` timeline entries | F-10 (timeline entries are not links) |
| `settings-return-policy-1440` | Four tabs; merchant-policy wording, not legal rights | None |

Capture artifacts, not defects: in full-page captures the sticky sidebar background ends at the viewport height (900 px), and at 390 px the fixed bottom navigation appears part-way down the image.

## 4. Items carried from M1–M3

E-1 (reduced, not load-tested), E-2, E-3, E-4, R-026 and R-012 are unchanged. A-1 is still open. Hand-written FKs outside the Prisma model: now 9 (6 from M1–M3, 3 actor FKs from M4); a future `prisma migrate dev` will propose dropping them and must be edited by hand (ADR-0006).

## 5. Verdict

M4 scope is implemented and tested locally, with the evidence in M4_REPORT. Every confirmed High or Medium finding from this pass is fixed, except F-4, which predates M4 and is recorded as R-032. No open finding is a security, tenancy, money or data-loss defect. GO / NO-GO: see [M4_RELEASE_READINESS.md](M4_RELEASE_READINESS.md).
