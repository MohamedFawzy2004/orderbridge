# 03 — User Stories and Acceptance Scenarios

| Field | Value |
|---|---|
| Status | **APPROVED BASELINE** (M0, owner 2026-11-08) — all stories PLANNED |
| Date | 2026-11-08 |
| Inputs | [02_REQUIREMENTS.md](02_REQUIREMENTS.md) (FR/NFR IDs, permission matrix, state machines) |
| Downstream | [10_TEST_STRATEGY.md](10_TEST_STRATEGY.md), [REQUIREMENTS_TRACEABILITY.csv](REQUIREMENTS_TRACEABILITY.csv) |

Format: *As a ‹role›, I want ‹capability›, so that ‹outcome›.* Scenarios use Given/When/Then. All data in scenarios is fictional. Amounts are EGP; `EGP 950.00` = `95000` minor units.

Every story implicitly includes these scenarios (not repeated below):
- **Tenant isolation:** Given a resource in workspace B, when a member of workspace A requests it by ID, then the API returns 404 and nothing is written (T-034).
- **Pending/result states:** the UI shows pending state while the request is in flight, success only after server confirmation, and an actionable error with retry when it fails (CLAUDE.md §9).
- **Audit:** every successful mutation writes an audit event (FR-008).

---

## Epic A — Identity, workspace, access (M1)

### US-001 Sign in — FR-001
As any staff member, I want to sign in with email and password, so that I can reach my workspace securely.
- **Given** an active user with correct credentials, **when** they submit the login form, **then** a session cookie (`HttpOnly`, `Secure`, `SameSite=Lax`) is set and they land on the Action Center of their last workspace.
- **Given** a wrong password or unknown email, **when** they submit, **then** the same generic message "Email or password is incorrect" is shown and the response shape is identical (T-036).
- **Given** 10 failed attempts within 15 minutes for one account, **when** another attempt is made, **then** it is delayed/blocked per SEC-003 and an audit event `auth.lockout` is written.

### US-002 Sign out and manage sessions — FR-002
As a user, I want to sign out and end sessions on other devices, so that a lost device cannot access data.
- **Given** a signed-in user, **when** they sign out, **then** the server session is deleted and the old cookie returns 401.
- **Given** a user with 3 sessions, **when** they choose "Sign out all devices", **then** all 3 sessions are revoked.

### US-003 Reset password — FR-003
As a user who forgot a password, I want a reset link, so that I can regain access.
- **Given** any email, **when** reset is requested, **then** the UI shows the same confirmation regardless of account existence.
- **Given** a valid token used once, **when** it is used again, **then** it is rejected and all prior sessions remain revoked.

### US-004 Create workspace — FR-004
As a merchant owner, I want to create a workspace, so that my team's data is separated from others.
- **Given** a newly registered user, **when** they enter a workspace name and keep the default timezone `Africa/Cairo`, **then** the workspace is created with currency EGP and they are its OWNER.

### US-005 Invite a member — FR-005
As an OWNER, I want to invite staff with a specific role, so that each person gets only the access they need.
- **Given** an OWNER, **when** they invite `mariam@example.test` as `SUPPORT_AGENT`, **then** a single-use invitation valid for 7 days is created.
- **Given** a revoked or expired invitation, **when** it is opened, **then** the user sees "This invitation is no longer valid" and no membership is created (T-037).
- **Given** a valid invitation for `mariam@example.test`, **when** someone signed in with a different email opens it, **then** they see "This invitation is no longer valid" and no membership is created (DR-024, T-037).

### US-006 Change role or remove member — FR-006
As an OWNER, I want to change roles and remove members, so that access reflects current responsibilities.
- **Given** a SUPPORT_AGENT holding 4 open exceptions, **when** the OWNER removes them, **then** their memberships end, the 4 exceptions return to `OPEN` unassigned, and their next request to the workspace returns 404 (T-035).
- **Given** a workspace with one OWNER, **when** that OWNER tries to demote themselves, **then** the action is refused with "A workspace needs at least one owner".

### US-007 Access is limited to my role and workspace — FR-007
As an OWNER, I want the system to enforce roles everywhere, so that a mistake in the UI cannot expose data.
- **Given** a VIEWER, **when** they call any mutating endpoint, **then** the API returns 403 and no state changes (T-033).
- **Given** a FINANCE user, **when** they request a non-COD exception, **then** the API returns 404.

### US-008 Review audit log — FR-008
As an OWNER, I want to filter the audit log, so that I can see who did what and when.
- **Given** audit events from several users, **when** the OWNER filters by actor and date range, **then** only matching events show, times in the workspace timezone.
- **Given** the application database role, **when** it attempts `UPDATE` or `DELETE` on `audit_events`, **then** the database refuses (T-041).

### US-009 Configure workspace operations — FR-009, FR-027
As an OWNER, I want to set business hours, holidays and SLA hours, so that due times match how my team works.
- **Given** business hours Sat–Thu 10:00–18:00 and S2 = 8 business hours, **when** an S2 exception opens Thursday 16:00 Cairo time, **then** `sla_due_at` is Saturday 16:00 Cairo time.

### US-010 Use MFA for privileged access — FR-010
As an OWNER or FINANCE user, I want to protect my account with a second factor, so that a stolen password cannot approve money decisions.
- **Given** the MFA policy is enabled and a FINANCE user without MFA, **when** they try to approve a batch, **then** they are asked to enrol/verify first and the approval is not performed (T-044).

## Epic B — Orders and customers (M2)

### US-011 Create a manual order — FR-011
As an OPERATIONS_MANAGER, I want to enter an order manually, so that phone/social orders are tracked like others.
- **Given** valid items and a COD amount due of EGP 1,000.00, **when** I save, **then** the order is `DRAFT` with `cod_amount_due_minor = 100000`.
- **Given** a double-click on Save, **when** two requests with the same Idempotency-Key arrive, **then** exactly one order exists (T-039).

### US-012 Import orders from CSV — FR-012
As an OPERATIONS_MANAGER, I want to import a CSV of orders with a preview, so that I can load existing work without retyping.
- **Given** a 200-row file with 3 invalid rows and 2 duplicates, **when** I upload, **then** the preview shows 195 valid rows, row-level reasons for the other 5, and nothing is saved yet.
- **Given** the preview, **when** I choose "Import valid rows only", **then** 195 orders are created in one batch with an import batch ID, and the 5 rows are downloadable as an error report.
- **Given** a cell `=HYPERLINK(...)`, **when** imported and later exported, **then** it is stored as text and the export cell is neutralized (T-063).

### US-013 Find orders — FR-013
As any staff member, I want to filter and search orders, so that I can find the one I need fast.
- **Given** 5,000 orders, **when** I filter "has open exception" and sort by newest, **then** the first page appears and "next page" never repeats or skips orders while data is unchanged.

### US-014 See the whole story of an order — FR-014
As a SUPPORT_AGENT, I want one timeline of order, shipment, exception, return and COD events, so that I can act without asking colleagues.
- **Given** an order with 2 shipments, an exception and a return, **when** I open it, **then** I see all entries ordered by time with their source (STOREFRONT / CARRIER / ORDERBRIDGE / USER).

### US-015 Change order status — FR-015
As an OPERATIONS_MANAGER, I want to hold, resume or cancel orders under the rules, so that commercial status stays truthful.
- **Given** an order in `PROCESSING` with a shipment `PICKED_UP`, **when** I request cancellation, **then** the order becomes `CANCEL_REQUESTED` and a `CANCEL_AFTER_HANDOVER` exception opens (T-067).
- **Given** a colleague changed the order after I opened it, **when** I submit, **then** I see "This order changed since you opened it" and can reload (409 `VERSION_CONFLICT`).

### US-016 Protect customer contact data — FR-016
As an OWNER, I want phone numbers and addresses masked by default, so that staff see personal data only when needed.
- **Given** a SUPPORT_AGENT viewing an order linked to an exception assigned to them, **when** they press "Reveal phone", **then** the full number shows and an audit event is written.
- **Given** a VIEWER or FINANCE user, **when** they view the same order, **then** there is no reveal control and the API never returns the full value (T-038).

### US-017 Add internal notes — FR-017
As a staff member, I want to add notes, so that the next person knows what happened.
- **Given** a note containing `<script>`, **when** displayed, **then** it renders as plain text.

## Epic C — Shipments and exceptions (M3)

### US-018 Create or link a shipment — FR-018
As an OPERATIONS_MANAGER, I want to link a tracking number to an order, so that carrier events attach to the right order.
- **Given** tracking `ABC123` exists for carrier account X in my workspace, **when** I add `ABC123` for carrier account Y, **then** it is allowed; for carrier account X it is refused as duplicate (T-065).

### US-019 Import carrier status updates — FR-019, FR-021, FR-050
As an OPERATIONS_MANAGER, I want to upload a carrier status CSV, so that shipment states update without manual copying.
- **Given** a file re-uploaded by mistake, **when** committed, **then** no duplicate events and no state changes occur.
- **Given** an `IN_TRANSIT` row dated before the shipment's applied `DELIVERED` event, **when** processed, **then** it is stored as not applied (`OUT_OF_ORDER`) (T-023).

### US-020 Map carrier statuses — FR-020
As an OPERATIONS_MANAGER, I want to map unknown carrier status codes, so that future events are understood.
- **Given** 12 events with unknown code `RTS-7`, **when** I map it to `RETURN_INITIATED`, **then** a new mapping version is saved, past events keep their original normalized value, and re-evaluation is offered explicitly (T-066).

### US-021 Automatic exceptions — FR-022
As an OPERATIONS_MANAGER, I want problems detected automatically, so that nothing depends on someone noticing.
- **Given** a shipment enters `DELIVERY_FAILED` twice, **when** the rule runs twice, **then** only one active `DELIVERY_FAILED` exception exists.
- **Given** a `DELIVERED` shipment receives a newer `RETURN_INITIATED` event, **then** a `DELIVERY_REVERSED` S1 exception opens and its COD allocations are flagged (T-068).

### US-022 Raise a manual exception — FR-023
As a SUPPORT_AGENT, I want to raise an issue a rule cannot detect (e.g. customer complaint), so that it enters the same queue.
- **Given** an order, **when** I create a `MANUAL` exception with severity S3, **then** it appears in the Action Center with SLA due time.

### US-023 Work the Action Center — FR-024
As an OPERATIONS_MANAGER, I want a ranked queue, so that my team works on the most urgent problem first.
- **Given** a breached S3 and an on-time S1, **when** the queue loads, **then** the breached S3 is listed first (ordering §6.3.3).
- **Given** a keyboard-only user, **when** they press `j`/`k` and `Enter`, **then** they move between rows and open the detail panel with focus moved to its heading (T-054).

### US-024 Assign and claim — FR-025
As a SUPPORT_AGENT, I want to claim unassigned exceptions, so that ownership is explicit.
- **Given** two agents click "Claim" on the same exception at the same moment, **then** exactly one becomes assignee and the other sees "Already claimed by ‹name›" (T-070).

### US-025 Resolve and reopen — FR-026
As an assignee, I want to resolve with a code and note, so that we know how it ended.
- **Given** no resolution code, **when** I press Resolve, **then** the form shows an inline error and nothing is sent.
- **Given** an exception closed 40 days ago, **when** a manager reopens, **then** they are offered "Create linked exception" instead.

### US-026 See SLA risk — FR-027
As an OPERATIONS_MANAGER, I want due-soon and breached indicators, so that I can intervene before customers complain.
- **Given** an exception with 90 business minutes left, **then** it shows "Due soon" with text and icon, not color alone (T-060).

### US-027 Bulk assign — FR-028
As an OPERATIONS_MANAGER, I want to assign many exceptions at once, so that morning triage is fast.
- **Given** 20 selected exceptions where 2 were closed by someone else meanwhile, **when** I bulk-assign, **then** 18 succeed and 2 are listed with the reason; the result is announced to screen readers.

## Epic D — Returns and exchanges (M4)

### US-028 Create a return — FR-029, FR-030
As a SUPPORT_AGENT, I want to record which items a customer is returning, so that quantities and history stay correct.
- **Given** an order item with 3 delivered units and an open return for 1 unit, **when** I request 3 more units, **then** the request is refused: "Only 2 units can still be returned" (T-045).
- **Given** two agents request the last 2 units concurrently, **then** one succeeds and the other is refused (T-046).

### US-029 Approve or reject — FR-031
As an OPERATIONS_MANAGER, I want to approve or reject returns with reasons, so that decisions are consistent.
- **Given** a request outside the merchant's policy window, **then** it is flagged "Outside your return window (14 days)" but the manager still decides; no legal statement is shown.

### US-030 Receive and inspect — FR-032, FR-033
As a SUPPORT_AGENT, I want to record what actually arrived and its condition, so that the resolution is based on facts.
- **Given** 2 approved units, **when** I record 3 received, **then** the form refuses with "Received quantity cannot exceed approved (2)" (T-047).

### US-031 Record the resolution — FR-034
As an OPERATIONS_MANAGER, I want to record a refund decision or exchange instruction, so that finance and fulfilment know what to do.
- **Given** a refund decision of EGP 600.00 where the cap is EGP 500.00, **then** it is refused (T-048).
- **Given** a refund decision on an order that already has a non-reversed COD allocation, **then** a proposed COD adjustment linked to the original line is created for FINANCE review (T-010).
- **Given** any refund decision, **then** the confirmation reads "Decision recorded — no money has been transferred" (T-052).

### US-032 Cancel or reopen a return — FR-035
As an OPERATIONS_MANAGER, I want to cancel mistaken requests and reopen rejected ones, so that the record reflects reality.
- **Given** a return in `RECEIVED`, **when** cancel is attempted, **then** it is refused (T-050).

### US-033 Configure return policy — FR-036
As an OWNER, I want to set my return window and inspection requirement, so that the team follows my policy.
- **Given** a window of 14 days, **when** a return is requested 20 days after delivery, **then** it is flagged "Outside your 14-day window" and still reaches review — no legal wording, no automatic rejection.
- **Given** inspection is required (default), **when** a return is `RECEIVED`, **then** resolution is unavailable until inspection is recorded (T-051); **given** inspection is not required, **then** resolution can be recorded directly from `RECEIVED` (R13).

## Epic E — COD reconciliation (M5)

### US-034 Import a courier statement — FR-037
As a FINANCE user, I want to upload a courier statement and preview it, so that only clean data enters reconciliation.
- **Given** the same file uploaded again, **then** the upload is blocked: "This statement was already imported on ‹date›" unless marked as a correction of it (T-006, T-012).
- **Given** a line `950.005`, **then** the row is rejected "More than 2 decimal places" — no rounding (T-019).

### US-035 Configure fee agreement — FR-038
As a FINANCE user, I want to enter my courier's fee terms, so that expected remittance can be computed.
- **Given** no agreement for the delivery date, **then** affected lines show `NEEDS_REVIEW — Fee terms unknown` (T-004).

### US-036 Review matching results — FR-039, FR-040
As a FINANCE user, I want each line classified with reasons, so that I only spend time on real discrepancies.
- **Given** COD EGP 1,000.00, fee EGP 50.00 per agreement and line EGP 950.00, **then** the line is `MATCHED` and the shipment `COMPLETE` (T-001).
- **Given** a line in USD, **then** `NEEDS_REVIEW — CURRENCY_MISMATCH`, no conversion (T-008).

### US-037 Manually match or reject — FR-041
As a FINANCE user, I want to match, unmatch or reject lines with a reason, so that ambiguous cases are decided by a person.
- **Given** an attempt to allocate more than the line amount, **then** it is refused (409).

### US-038 Record an adjustment — FR-042
As a FINANCE user, I want to record a compensating adjustment, so that corrections never rewrite history.
- **Given** a finalized batch, **when** an adjustment of −EGP 950.00 for a returned parcel is finalized, **then** the original batch shows `CORRECTED_BY_ADJUSTMENT` and both remain readable.

### US-039 Approve and finalize — FR-043
As an OWNER or FINANCE user who did not import the statement, I want to approve it, so that decisions have four-eyes control.
- **Given** I imported the batch, **when** I try to approve, **then** the action is unavailable with "Another approver is required" (T-017).
- **Given** two approvers submit at once, **then** one approval is recorded and the other gets a conflict (T-013).

### US-040 Export reconciliation — FR-044, FR-052
As a FINANCE user, I want to export the reconciliation, so that I can claim differences from the courier.
- **Given** an export, **then** amounts are decimal strings with a currency column and dangerous leading characters are neutralized.

## Epic F — Integrations and operations (M6)

### US-041 Connect WooCommerce — FR-045
As an OWNER, I want to connect my store, so that orders arrive automatically.
- **Given** a store URL resolving to `169.254.169.254` or `10.0.0.5`, **then** the connection is refused (T-031).
- **Given** saved keys, **when** the page is reloaded, **then** secrets are shown only as "•••• last updated ‹date›".

### US-042 Receive store events reliably — FR-046
As an OWNER, I want webhook events processed exactly once in effect, so that my data is not duplicated or lost.
- **Given** an invalid signature, **then** 401 is returned, nothing is stored except a security metric (T-022).
- **Given** a valid event, **then** 2xx is returned only after the inbox row is committed.

### US-043 Recover missed events — FR-047
As an OWNER, I want a sync that catches up after outages, so that missed webhooks do not mean missing orders (T-028).

### US-044 Handle failed jobs — FR-048
As an OPERATIONS_MANAGER, I want to see, retry or discard failed jobs, so that integration problems are fixed rather than hidden.
- **Given** a poison job, **then** it is quarantined after max attempts, other jobs continue, and the console shows a sanitized error (T-030).

### US-045 See integration health — FR-049
As an OWNER, I want to see when the store last talked to us, so that I notice silent failures.

### US-046 Overview dashboard — FR-051
As an OWNER, I want key operational and financial indicators, so that I know where to look.
- **Given** fewer than the minimum data points, **then** the tile shows "Not enough data yet" instead of a number.

## Epic G — Demo and data rights (M8 / M7)

### US-047 Explore a safe demo — FR-053
As a prospective merchant, I want to explore a demo with fictional data, so that I can evaluate without risk.
- **Given** demo mode, **then** a persistent banner states "Demo — fictional data", external integrations are disabled, and a reset restores the seed (T-072).

### US-048 Handle a deletion request — FR-054
As an OWNER, I want to anonymize a customer's personal data on request, so that I can respond to privacy requests.
- **Given** a customer with finalized COD lines, **when** anonymized, **then** names/phones/addresses are tombstoned, amounts and audit facts remain (T-042).
