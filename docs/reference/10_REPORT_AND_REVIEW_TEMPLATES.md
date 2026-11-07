# OrderBridge — Evidence templates for Claude Code, code review and owner approvals

Use these in `docs/milestones/`, `docs/decisions/`, `docs/qa/`, and PR descriptions. Replace placeholders with **actual values**, never inferred evidence.

## Template A — Milestone report: `docs/milestones/M{N}_REPORT.md`

```markdown
# Milestone M[N] — [title]

- Date/time and timezone:
- Owner / implementer:
- Git branch / exact commit SHA:
- Machine / OS / Node / npm / database / browser versions:
- Approved scope/PRD revision:
- Status: IMPLEMENTED | TESTED | PARTIAL | BLOCKED | FAILED | DONE

## Implemented requirements
| Requirement ID | Acceptance criteria | Paths | Test evidence | Status |
|---|---|---|---|---|

## UI/screenshots
| Screen | Viewport | Browser | Real running build? | Screenshot path | A11y finding |
|---|---:|---|---|---|---|

## Database, migrations and security changes
- Migrations added and backward compatibility:
- Workspaces/roles affected:
- Threat-model delta and tests:
- Secret/PII handling:
- Rollback plan / restore evidence:

## Actual quality-gate executions
| Command | Environment/DB | Passed | Failed | Skipped | Date/log link | Outcome |
|---|---|---:|---:|---:|---|---|
| lint | | | | | | NOT RUN |
| typecheck | | | | | | NOT RUN |
| web tests | | | | | | NOT RUN |
| API integration | real PostgreSQL? | | | | | NOT RUN |
| E2E browser tests | browser/version | | | | | NOT RUN |
| security scans | | | | | | NOT RUN |
| build | | | | | | NOT RUN |
| performance | benchmark fixture | | | | | NOT RUN |
| backup/restore | isolated target | | | | | NOT RUN |

## Deviations, failures and blockers
| ID | Severity | Reproduction | Impact | Proposed fix | Owner |
|---|---|---|---|---|---|

## Open risk and traceability updates
- `docs/12_RISK_REGISTER.md` updated? YES/NO
- `docs/REQUIREMENTS_TRACEABILITY.csv` updated? YES/NO
- Deferred work and source of approval:

## Readiness recommendation
- Milestone accepted? RECOMMEND YES/NO (owner decides)
- Portfolio/demo/production impacts:
- Approvals required for next step:
- Git status at end:
- No claim of passing NOT RUN checks.
```

## Template B — Architecture Decision Record `docs/decisions/ADR-NNNN.md`

```markdown
# ADR-NNNN: [decision]
Status: Proposed | Accepted | Superseded | Rejected
Date:
Decision owner:
Scope and related requirements:

## Context
Problem, constraints, assumptions, known unknowns.
## Alternatives
1. Option A: advantages, disadvantages, security/cost, failure cases.
2. Option B: advantages, disadvantages, security/cost, failure cases.
3. Do nothing: explicit consequence.
## Decision
Chosen option and why, including reversible vs irreversible aspects.
## Consequences
Data model, API, UX, security, tests, ops and migration impact.
## Verification
What would falsify the choice and how to measure it.
## Sources
Official URLs and checked date.
```

## Template C — Pull request

```markdown
## Goal and scope
Requirement IDs; milestone; PRD version.
## Changes
Meaningful files/modules, no hidden unrelated refactor.
## Behavior and backward compatibility
States, error handling, pagination, role checks, migration plan.
## Security/privacy
Trust boundary, secrets, tenant risk, logging, rate limits, test proof.
## Tests actually run
Exact command, numbers, environment, SHA; NOT RUN explicit.
## UI evidence
Screenshots 360/768/1440 + errors/loading/empty; a11y checks.
## Risks / rollback
How to revert safely; data migration and backup caveat.
## Reviewer checklist
- [ ] Tests and docs match PR
- [ ] No cross-tenant/auth or financial gap
- [ ] No secrets or personal data
- [ ] No unverifiable completion claims
- [ ] CI green on merge candidate
```

## Template D — Bug report

```markdown
ID:
Severity P0/P1/P2/P3:
Affected requirement/journey:
Environment and SHA:
Preconditions:
Steps to reproduce:
Expected:
Actual:
Evidence (sanitized):
Security/financial/privacy impact:
Root cause (unknown until investigated):
Minimal proposed correction:
Regression test:
Re-test outcome:
Owner/status:
```

## Template E — Integration contract validation

```markdown
Provider/service and docs checked date:
Authorized test account/environment:
Exact API version/endpoint/source:
Permissions/scopes:
Credentials storage and rotation:
Webhook authentication/signature and raw-body handling:
Expected/unknown status mapping:
Rate limits and pagination source:
Idempotency and ordering guarantees (source or unknown):
Reconciliation/backfill strategy:
Data residency/privacy considerations:
Fixtures pass? YES/NO / commands:
Live sandbox test pass? YES/NO/NOT RUN:
Negative test results:
Known limitations:
Review decision:
```

## Template F — User research and usability session

```markdown
Session code (pseudonym, no personally identifying details):
Role and participant consent recorded:
Environment, device and demo build:
Task and goal (without showing steps):
Completed unassisted? YES / WITH HELP / NO
Time, number of misclicks/retries:
Observed issue, exact quote with consent (optional):
Severity and impact:
Participant's expectation:
Suggested design fix (hypothesis, not proof):
Owner / issue link / re-test result:
No real customer data included.
```

## Template G — Release passport summary

```markdown
# Release Quality Passport — [candidate]
Tag/commit SHA:
Date and environment:
Assessor and independence:
MVP scope built and scope deferred:
Automated test evidence (counts/skips):
Manual UI/accessibility checks:
Performance fixture + repeated scores:
Dependency/image/secret/security scan results:
Provider live vs mock integration status:
Local vs hosted deployment validation:
Backup/isolated restore and rollback drill:
Known bugs, security risks and data handling gaps:
Quality score /100 (rubric with evidence):
PORTFOLIO_READY:
DEMO_READY:
PRODUCTION_READY:
Hard blockers and resolution owner:
Owner sign-off / pending approvals:
```

## Template H — Change request / scope control

```markdown
Request ID and proposer:
Business reason and expected customer value:
Current approved MVP scope:
Proposed behavior and user journeys:
Requirements / states / APIs / schema impacted:
Security/privacy and financial risk delta:
Dependencies, migration and operations impact:
Estimate with uncertainty:
Alternative: defer / manual process / smaller vertical slice:
Acceptance criteria and tests:
Decision: APPROVED / REJECTED / DEFERRED
Decision owner/date:
Update PRD/traceability/roadmap only after approval.
```

## Template I — Agent session completion and continuity

```text
TASK:
APPROVED MILESTONE:
CURRENT BRANCH/SHA:
FILES CHANGED:
IMPLEMENTED VS TESTED:
TEST COMMANDS + PASSED/FAILED/SKIPPED:
BLOCKERS/UNVERIFIED:
CURRENT RISK:
NEXT SMALLEST TASK:
REQUIRES OWNER APPROVAL?:
NO SECRETS / NO LIVE CUSTOMER DATA:
```

The session summary is not a replacement for committed source-of-truth docs, especially if memory/plugins are disabled.
