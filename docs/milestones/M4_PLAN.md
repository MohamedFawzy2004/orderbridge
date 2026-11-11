# M4 plan: returns, exchanges and refund decisions

| | |
|---|---|
| Date | 2026-11-11, Africa/Cairo |
| Authorization | "ORDERBRIDGE — M4 COMPLETE EXECUTION" (owner, 2026-11-11), after the M3 merge `213facf` (`main` CI run 42980344966 green) |
| Branch | `feature/m4-returns` from `213facf` |
| Scope | US-028…US-033, FR-029…FR-036, return state machine R1…R13 (docs/02 §6.4), tests T-045…T-052, plus the `RETURN_OVERDUE` rule from the docs/02 §6.3.1 catalogue (M3 left return-category rules for M4 because no return records existed) |
| Not in scope | COD reconciliation and COD adjustment records (M5), WooCommerce (M6), photo attachments (DR-008), any money movement (DR-007), automatic exchange orders, M7 hardening |

Fictional data only. Nothing here moves money, and nothing is deployed.

## 1. Decisions (owner, 2026-11-11)

| Decision | Choice |
|---|---|
| DR-015 / DR-049 entry gate | **B**: build M4 for the fictional-data portfolio; the 5 interviews are NOT CONDUCTED and are a hard gate before any real-customer pilot. R-001 stays open |
| DR-007 resolution scope | Decision only: refund decision, exchange instruction (free text), store-credit note, no action. No order, refund or payment is created |
| DR-008 attachments | No photos in MVP; inspection evidence is the condition plus text |
| DR-050 return basis | Order-level: returnable once an outbound shipment is `DELIVERED` and no other outbound shipment is still moving; OWNER/OPS override with reason. Discount allocated across items in whole piasters for the refund cap; shipping refund capped separately |

## 2. Design decisions taken while planning (within the approved docs)

| # | Decision | Why |
|---|---|---|
| P-1 | R2 runs in the same transaction as R1 (always: the data is local), so a new return lands in `ELIGIBILITY_REVIEW`; both events are written | docs/02 R2 "same tx as R1 when data is available" |
| P-2 | Approval approves the full requested quantity (`approved_qty = requested_qty`); no partial approval | FR-031 has approve/reject only |
| P-3 | Reserved quantity per order item = Σ `requested_qty` over returns not `REJECTED`/`CANCELLED`; units approved but not received stay reserved | FR-030 "non-released states" |
| P-4 | One receipt per return (APPROVED for drop-off, or RETURN_IN_TRANSIT → RECEIVED); per item 0 ≤ received ≤ approved | FR-033; a correction goes through reopen (R12) |
| P-5 | Inspection: one condition per item; `MISSING` only when fewer units arrived than approved; an item with 0 received must be `MISSING` | R7 "condition for every received item" |
| P-6 | Refund cap = Σ over items ⌊approved × (line total − allocated discount) / ordered qty⌋; a new resolution revision supersedes the previous one (not additive). Shipping refund cap = shipping actually paid − shipping refund decisions on other returns of the order (order row locked) | docs/02 §7.4 |
| P-7 | COD boundary: no COD allocation exists before M5, so R8 creates no adjustment proposal. `return.resolution_recorded` carries amounts, order and payment method in the outbox for the M5 consumer (T-010 is an M5 test) | R8 "if the order has a non-reversed COD allocation" |
| P-8 | Return shipment: link a non-cancelled shipment of the same order. If it already moved past `READY_FOR_PICKUP` the return goes to `RETURN_IN_TRANSIT` at once; otherwise a worker consumer moves it when the shipment reaches `PICKED_UP` or later (SYSTEM, FR-032). Shipment status is never changed by a return | FR-032; "do not change shipment status when a return is created" |
| P-9 | Return policy defaults when not saved: 14-day window, inspection required. Window age counts from the latest carrier `DELIVERED` time of the outbound shipments; with a manager override and no delivery, the flag is "no delivery date" | US-033 example; FR-036 |
| P-10 | O13 (manual order close) is refused while a return is not `CLOSED`, `REJECTED` or `CANCELLED` | docs/02 O13 "no non-terminal return" |
| P-11 | Returns get a workspace number (`RT-1001`) like issues, for search and speech | SCR-11 search |
| P-12 | `RETURN_OVERDUE` (S3): an `APPROVED` return with no transit or receipt for 10 days opens an issue; it auto-clears when the return moves on, is cancelled or rejected. Adds nullable `exceptions.return_id` (docs/06 lists it) | docs/02 §6.3.1 |
| P-13 | Return notes reuse the notes table (`target_type = RETURN`) | FR-017, docs/07 `returns/{id}/notes` |
| P-14 | SUPPORT_AGENT contact reveal is unchanged: returns have no assignee, so "assigned return" never applies in MVP | docs/02 §5 note; recorded, not widened |

## 3. Slices

| # | Slice | Done when |
|---|---|---|
| 1 | Schema: `return_policies`, `returns`, `return_items`, `return_resolutions`, `return_events`, `return_number_counters`, `exceptions.return_id`; cap trigger, append-only triggers, guards, grants | Migration applies on M3 data; constraints tested |
| 2 | Create return with caps (R1/R2), policy read/write | T-045, T-046 |
| 3 | Review: approve/reject/cancel/reopen (R3, R4, R10, R11) | T-049, T-050 |
| 4 | Transit and receipt (R5, R6), worker consumer | T-047 |
| 5 | Inspection and resolution (R7, R8, R13), close, reopen to amend (R9, R12) | T-048, T-051, T-052 |
| 6 | Order integration: returns panel, timeline, O13 guard; `RETURN_OVERDUE` | Integration tests |
| 7 | Web: Returns list, create flow, detail with actions, policy settings, order panel | Web unit tests, axe |
| 8 | E2E journey and invalid flows; full gates; review; docs | M4_REPORT, M4_FINAL_REVIEW, M4_RELEASE_READINESS |

## 4. Permissions (docs/02 §5, unchanged)

`return.create` OWNER/OPS/SUPPORT · `return.review` OWNER/OPS · `return.receive_inspect` OWNER/OPS/SUPPORT · `return.cancel` OWNER/OPS, SUPPORT own returns before receipt · `return.resolution.record` OWNER/OPS/FINANCE · `return.read` all · policy write `workspace.settings.manage` (OWNER). FINANCE never approves eligibility; VIEWER never mutates.

## 5. Exit

US-028…US-033 covered by API and E2E tests; all repository gates pass locally; one self-review; then one push/PR approval request.
