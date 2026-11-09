# 18 — Decision Register

| Field | Value |
|---|---|
| Status | **Mixed** — see the Status column. 9 decisions approved and 1 partly approved by the owner on 2026-11-08, and DR-028…DR-035 decided on 2026-11-09 (decision log below); all others remain **PROPOSED**. |
| Date | 2026-11-08 |
| Rule | Never infer approval from a previous prompt (CLAUDE.md §3). Record decision, approver and date here when decided. |

| ID | Topic | Options | Proposed default | Impact if undecided | Blocks | Status |
|---|---|---|---|---|---|---|
| DR-001 | Product name | Keep "OrderBridge" as working codename / choose another / run trademark clearance | Keep as **working codename only**; no public domain, logo or demo branding until clearance | Public demo branding risk (R-016) | M8 public demo | PROPOSED |
| DR-002 | Design-system file name | Keep `DESIGN_SYSTEM_PROPOSAL.md` / promote to `DESIGN_SYSTEM.md` | Promote to `docs/design/DESIGN_SYSTEM.md` on approval (CLAUDE.md §9 name) | M1 tokens lack an approved source | M1 | **APPROVED** 2026-11-08 — promoted to `docs/design/DESIGN_SYSTEM.md` |
| DR-003 | Fonts | (a) Fira Sans + Noto Sans Arabic + Fira Code for IDs; (b) IBM Plex Sans + IBM Plex Sans Arabic + IBM Plex Mono | (a) — tool-recommended family, with Fira Code limited to IDs/amount columns | Typography rework later | M1 | **APPROVED** 2026-11-08 — option (a) Fira Sans + Noto Sans Arabic + Fira Code (IDs/amounts) |
| DR-004 | Currency scope | EGP only / multi-currency | **EGP only** in MVP; non-EGP lines → `CURRENCY_MISMATCH` | Schema checks differ | M2, M5 | PROPOSED |
| DR-005 | Default timezone | Africa/Cairo / UTC | **Africa/Cairo** default per workspace, editable | KPI/SLA windows | M1 | **APPROVED** 2026-11-08 — Africa/Cairo |
| DR-006 | Separation of duties for COD | Importer may approve / must differ / configurable | **Approver ≠ importer** (OWNER or FINANCE); single-person workspaces need a second member to approve | Single-person merchants cannot finalize alone | M5 | PROPOSED |
| DR-007 | Returns resolution scope | Refund decision + manual exchange instruction / auto follow-on orders / payments | **Decision only**; exchange = manual instruction text; no money movement | — | M4 | PROPOSED |
| DR-008 | Return attachments (photos) | Omit in MVP / include with scanning | **Omit in MVP**; V1.1 with malware scanning and retention | Evidence for damaged items is text-only | M4 | PROPOSED |
| DR-009 | MFA | Optional / required for OWNER+FINANCE before real pilot / required for all | **Required for OWNER and FINANCE before any real-data pilot**; implemented M7 | Approval-security risk | Pilot | PROPOSED |
| DR-010 | Carrier integration | CSV-first + simulated Bosta / attempt live Bosta now | **CSV-first; Bosta adapter SIMULATED** until authorized access and Template E sign-off | — | M3, M6 | PROPOSED |
| DR-011 | Shopify | MVP / V2 | **V2** | — | — | PROPOSED |
| DR-012 | Effort estimates | Accept ranges as hypotheses / request re-estimation | Accept [17](17_MILESTONE_ROADMAP.md) ranges as **hypotheses**, re-estimate at each gate | Planning uncertainty | — | PROPOSED |
| DR-013 | UI UX Pro Max plugin scope | Keep user-scope (loads in every project) / move to project scope | Owner choice; it currently loads in all projects since the install earlier in this session | Possible design advice in unrelated projects | — | PROPOSED |
| DR-014 | Legal/privacy review | Engage Egyptian counsel before real data / proceed fictional-only | **Fictional-only until counsel review** of Law 151/2020 obligations (licensing, transfers, DPO, breach notice, retention) | Real pilot impossible | Pilot | PROPOSED |
| DR-015 | Validation gate | Interviews before M4 / build everything first | **5 interviews before M4**; continue if ≥ 3 of 5 report recurring exception or COD incidents | Risk of building unwanted features (R-001) | M4 | PROPOSED |
| DR-016 | WooCommerce status → Order state mapping | Proposed mapping (below) / other | Proposed: `pending`→not ingested until `processing` or `on-hold`; `processing`→CONFIRMED (then PROCESSING by merchant action); `on-hold`→ON_HOLD; `completed`→FULFILLED **only with shipment evidence**, else CONFIRMED + note; `cancelled`/`refunded`/`failed`→CANCELLED if no shipment beyond CREATED, else `STOREFRONT_CONFLICT`. **Status list must be verified on the pilot store version (INT-WOO-V01)** | Incorrect commercial status | M6 | PROPOSED |
| DR-017 | Session lifetimes | Idle 12 h / absolute 7 d; or shorter for FINANCE | **Idle 12 h, absolute 7 d**; FINANCE/OWNER re-auth for approvals via MFA when enabled | Security vs convenience | M1 | **APPROVED** 2026-11-08 — idle 12 h, absolute 7 d |
| DR-018 | Hosting, email provider, Git hosting | Vendors not selected | Defer to M7 (hosting) and M1 (Git hosting, email for invites/resets in dev = log sink); choose after cost estimate and counsel input; **no purchase without approval** | Staging/demo timing | M1, M7 | **PARTLY APPROVED** 2026-11-08 — Git hosting: GitHub, private repository (no push or paid plan without separate approval); hosting and email provider remain PROPOSED |
| DR-019 | Permission matrix defaults; invitation expiry | Matrix in [02 §5](02_REQUIREMENTS.md#5-permission-matrix-proposed-default--dr-019) / adjust | Approve matrix as written; invitations expire in 7 days | Authorization rework | M1 | **APPROVED** 2026-11-08 — matrix as written incl. M0 final-review fixes F-09, F-10; invitations expire in 7 days |
| DR-020 | Business hours and SLA defaults | Sat–Thu 10:00–18:00, S1 4 h / S2 8 h / S3 16 h / S4 40 h | As listed; editable per workspace | SLA semantics | M3 | PROPOSED |
| DR-021 | Retention periods | Audit 24 m, webhook payloads 30 d, import files 90 d, sessions 30 d after expiry | As listed, **subject to counsel** | Storage/privacy | M7 | PROPOSED |
| DR-022 | Commit M0 documents | Owner commits / asks Claude to commit / revise first | **Owner reviews then decides**; nothing committed in M0 | Docs untracked | M1 | **APPROVED** 2026-11-08 — one local commit on `main`, no push |
| DR-023 | Reporting week | Sat–Fri / Sun–Sat / Mon–Sun | **Saturday–Friday** (configurable) | KPI windows | M3 | PROPOSED |
| DR-024 | Invitation acceptance (M0 final review F-12) | Require verified email = invited email / any account with the link | Require match; otherwise 410 `INVITATION_INVALID` | Leaked links grant access | M1 | **APPROVED** 2026-11-08 |
| DR-025 | State-machine fixes F-07, F-08 | Approve / reject | Approve: `ON_HOLD → CANCEL_REQUESTED` (O9); `RECEIVED → RESOLUTION_RECORDED` when inspection is not required (R13) | Workflow gaps | M2, M4 | **APPROVED** 2026-11-08 |
| DR-026 | Public self-registration (F-32) | Keep / invite-only | Keep rate-limited self-registration with email verification | Abuse surface | M1 | **APPROVED** 2026-11-08 — keep |
| DR-027 | Membership revocation scope (M1 O-1: SEC-005 vs FR-006) | Revoke all of the user's sessions on removal / end access to that workspace only | End access to **that workspace only**, immediately: the next protected request gets 404, and a mutation already in flight is re-checked inside its transaction (404 removed, 403 downgraded). Sessions and other memberships stay valid. Role changes apply the same way | Lingering access after removal; collateral sign-out of other workspaces | M1 | **APPROVED** 2026-11-08 (policy given in the M1 hardening request) |
| DR-028 | Import upload transport (M2-D1; docs/07 says multipart) | Multipart with a parser dependency / raw `text/csv` body with `?fileName=` | **Raw body**, 5 MB cap, magic-byte check; no new dependency; same limits and checks. Adds `GET WS/imports/{id}` for wizard resume | docs/07 and code disagree | M2 | **APPROVED** 2026-11-09 — raw `text/csv` body |
| DR-029 | Meaning of "totals consistent" (M2-D2, order O3 guard) | Undefined / `cod_due + prepaid = items + shipping − discount` | As written; PREPAID ⇒ COD due 0. Checked on DRAFT→CONFIRMED and on every imported row; a draft may be saved inconsistent | Confirm rule unclear | M2 | **APPROVED** 2026-11-09 — as written |
| DR-030 | Order edits (M2-D3; no edit endpoint in docs/07) | No edits / `PATCH` for manual drafts only / edit any order | **`PATCH` for `MANUAL` orders in `DRAFT`** with `expectedVersion`; imported orders never edited (BS-02); a revision row stores changed field names, no values | Typos need cancel + re-create | M2 | **APPROVED** 2026-11-09 — `PATCH` for manual drafts only |
| DR-031 | CSV layout for multi-item orders (M2-D4) | One row = one order / several rows per order grouped by ID | **One row = one order with one item**; a repeated order ID in a file is a duplicate. Multi-item orders: manual entry | Multi-item CSVs rejected | M2 | **APPROVED for M2** 2026-11-09 — with documented limits; grouped multi-row orders = V1.1 change request, frequency checked in DR-015 interviews |
| DR-032 | Phone-suffix search scope (M2-D5) | All readers / revealing roles only | **OWNER and OPERATIONS_MANAGER only** (`customer.pii.reveal`); others 403, so masked roles cannot learn a 4th digit by searching | FINANCE/VIEWER cannot search by phone | M2 | **APPROVED** 2026-11-09 — revealing roles only |
| DR-033 | Order number generation (M2-D6) | Global sequence / per-workspace counter | **Per-workspace counter from 1001**, shown `#1001` | — | M2 | **APPROVED** 2026-11-09 — per-workspace from #1001 |
| DR-034 | Saved mapping profiles (M2-D7) | Build in M2 / defer | **Defer to M3**; M2 stores the confirmed mapping on the batch | Merchants re-map each upload | M2, M3 | **Deferral REJECTED** 2026-11-09 — build versioned ORDERS mapping profiles in M2 (approved M0 scope, docs/17) |
| DR-035 | Reference fixture and timeline (M2) | (a) In-file duplicates: keep the first copy / reject every copy. (b) Timeline: paginate now / later | (a) **Reject every copy** of a repeated order ID ("keep one row per order"), so 200 rows = 195 ready + 3 errors + 2 duplicate rows, matching the brief. (b) **Unpaginated in M2**; cursor before M3 shipment events | (a) A merchant may expect the first copy to import | M2, M3 | (a) **APPROVED** 2026-11-09 — reject every copy. (b) **Deferral REJECTED** 2026-11-09 — cursor pagination in M2 |
| DR-036 | Contact details in import review (SR-1, R-028) | Accept raw values / mask the review list and treat the error report as an audited reveal / mask both | **Review list:** mapped columns only, phone masked, street hidden, unmapped columns dropped. **Error report:** original cells kept, needs `customer.pii.reveal` too, per-user reveal limit, audit `import.error_report.downloaded`. **Batch sample rows:** kept (needed for mapping), `no-store` | Merchants look up a full phone in the error report, not the list | M2 | **APPROVED** 2026-11-09 |

## Change requests
None submitted.

## Decision log (filled when the owner decides)

| ID | Decision | Approver | Date | Notes |
|---|---|---|---|---|
| DR-002, DR-003, DR-005, DR-017, DR-019, DR-022 | As in the Status column | Project owner | 2026-11-08 | Given in chat, one question at a time with recommended defaults; the recommended option was chosen each time |
| DR-018 (Git hosting) | GitHub, private | Project owner | 2026-11-08 | Hosting and email provider still open |
| DR-024, DR-025, DR-026 | New entries from [M0_FINAL_REVIEW](milestones/M0_FINAL_REVIEW.md) F-12, F-07/F-08, F-32 | Project owner | 2026-11-08 | |
| DR-027 | Removal ends access to that workspace only; sessions are not revoked; in-flight mutations re-checked | Project owner | 2026-11-08 | Closes M1 O-1; supersedes the "revoke sessions on removal" wording in SEC-005 |
| DR-028, DR-029, DR-030, DR-032, DR-033, DR-035(a) | Approved as built in M2 | Project owner | 2026-11-09 | Given in Claude Code, answering the M2 final-hardening decision table |
| DR-031 | One CSV row = one order with one item, approved for M2 only | Project owner | 2026-11-09 | Limits documented in docs/07 §3.3.1 and the wizard; grouped rows → V1.1 change request |
| DR-034 | Deferral rejected: build versioned ORDERS mapping profiles in M2 | Project owner | 2026-11-09 | Restores approved M0 scope (docs/17 M2 schema, docs/07 `WS/mapping-profiles`) |
| DR-035(b) | Deferral rejected: order timeline cursor pagination in M2 | Project owner | 2026-11-09 | Matches docs/07 "cursor by time"; closes R-027 when tested |
| DR-036 | SR-1: mask and minimize the import review list; error report = audited, rate-limited contact reveal; sample rows kept with `no-store` | Project owner | 2026-11-09 | Recommended option chosen for all three parts; resolves R-028 |
| M0 baseline | Document set approved as the M1 baseline; ADR-0001…0008 accepted | Project owner | 2026-11-08 | Open High findings F-04/F-05/F-06 stay open (due before M4/M5) |
| M1 start | **Not authorized yet**; the owner will give a separate go-ahead | Project owner | 2026-11-08 | |
