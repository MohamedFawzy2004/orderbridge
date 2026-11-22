# Usability study — plan and session records (Template F)

| | |
|---|---|
| Status | **NOT RUN.** No session has taken place. Every record below is empty on purpose. No participant, quote, timing or finding exists, and none may be added unless a real session produced it |
| Date | 2026-11-22, Africa/Cairo |
| Roadmap | [17 §2 M8](../17_MILESTONE_ROADMAP.md): "usability sessions with fictional data (Template F)" |
| Template | [reference/10 Template F](../reference/10_REPORT_AND_REVIEW_TEMPLATES.md#template-f--user-research-and-usability-session) |
| Related | [16 Validation interview guide](../16_VALIDATION_INTERVIEW_GUIDE.md) (also NOT CONDUCTED), [Demo guide](../demo/DEMO_GUIDE.md), NFR-005 (A-05: a manual screen-reader sample is a separate human check) |

## 1. Why this is not run

A usability session needs a real person who does e-commerce operations work, their consent, and someone to observe. The AI agent that built this release cannot be a participant or produce one. The owner decides whether and when to recruit (doc 16 §6 recruitment plan: 3–5 merchants). Until then, no result in any document may say that users found the product easy or hard to use.

## 2. Plan (ready to run)

- **Build:** the local fictional demo (`npm run build`, `npm run demo:reset`, `npm run demo:start`); see the [Demo guide](../demo/DEMO_GUIDE.md). Record the commit SHA, browser and screen size for each session.
- **Data:** fictional only. Participants must not type their own business data, customers or phone numbers.
- **Consent:** written consent for observation and notes before the session. Screen or voice recording needs its own yes. Quotes are optional and need consent (doc 16 §3).
- **Moderation:** think aloud. Give the goal, never the steps. Help only after 3 minutes stuck, and record it as WITH HELP.
- **Length:** about 40 minutes: 5 tasks, then 5 minutes of questions.
- **Per task, record:** completed (YES / WITH HELP / NO), time, misclicks and retries, what the participant expected, and severity (P1 blocks the task, P2 slows it down, P3 cosmetic).

| Task | Role account | Goal given to the participant (no steps) | Journey | Done when |
|---|---|---|---|---|
| U-1 | Operations manager | "Find the most urgent problem today and decide what happens next." | A | An S1 or breached issue is assigned or moved to In progress with a note |
| U-2 | Support agent | "A customer says their parcel was marked delivered but never arrived. Record it." | A | An issue exists, linked to the right order |
| U-3 | Support agent | "The customer of a delivered order (the moderator names one from the demo) wants to send one item back. Start it." | B | A return request exists for 1 unit of the right line |
| U-4 | Finance | "The courier paid less than expected on the latest statement. Find out how much and record a decision." | A (COD) | The short line is found and a decision is recorded with a reason |
| U-5 | Owner | "Invite a colleague who should only be able to look, not change anything." | D | An invitation is sent with the Viewer role |

## 3. Session records

Each record uses Template F. All are **NOT RUN**.

### P-01 — NOT RUN

```text
Session code (pseudonym, no personally identifying details): P-01 — NOT RUN
Role and participant consent recorded: NOT RUN
Environment, device and demo build: NOT RUN
Task and goal (without showing steps): U-1 … U-5 (section 2)
Completed unassisted? YES / WITH HELP / NO: NOT RUN
Time, number of misclicks/retries: NOT RUN
Observed issue, exact quote with consent (optional): NOT RUN
Severity and impact: NOT RUN
Participant's expectation: NOT RUN
Suggested design fix (hypothesis, not proof): NOT RUN
Owner / issue link / re-test result: NOT RUN
No real customer data included.
```

### P-02 — NOT RUN

Same fields as P-01, all NOT RUN.

### P-03 — NOT RUN

Same fields as P-01, all NOT RUN.

### P-04 — NOT RUN (optional, doc 16 §6 asks for 3–5)

### P-05 — NOT RUN (optional)

## 4. Synthesis

NOT RUN. When sessions exist, follow doc 16 §5. Count how many participants hit each issue, and keep observations apart from fix ideas. Five sessions show where people get stuck. They do not measure satisfaction or demand.

## 5. What exists instead, and what it does not prove

| Evidence | What it shows | What it does not show |
|---|---|---|
| Journeys A–E automated in Playwright on the built app ([M8 report](../milestones/M8_REPORT.md)) | The flows work end to end with the documented controls | That a person finds the controls, or understands the words |
| axe and keyboard checks on every screenshot case (SS-01…SS-12) | No automatically detectable WCAG 2.2 AA failure on those screens | Screen-reader usability (A-05, needs a human) |
| AI review of the captured screens ([SS README](../milestones/m8-screenshots/ss/README.md)) | Seven findings, five fixed | Real user behaviour. It is one reviewer's opinion, and that reviewer is an AI |
