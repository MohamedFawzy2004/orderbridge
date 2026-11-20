# M7 performance measurements (slice 8, T-073)

Status: **measured locally, not a benchmark.** Fictional data only. Numbers are request times
measured in-process through the real Express app (Supertest, no network hop), on one laptop, one
run of the fixture. They show the order of magnitude and whether each documented target holds on
this data; they say nothing about CI hardware, concurrent users or a hosted database.

## Environment

| Item | Value |
|---|---|
| Machine | i7-13650HX, 20 threads, 15.7 GB RAM, Windows 11 Home |
| Runtime | Node.js 24.19.0 |
| Database | PostgreSQL 18.6 in Docker Desktop (`orderbridge-db-1`), test database `orderbridge_test` |
| Round trip | 1.1–1.6 ms per statement, about 3.5 ms for a transaction with one statement (probe, slice 8) |
| Code | slice 8 tree on `feature/m7-hardening` (the commit that adds this file) |
| Command | `M3_SCALE=1 M3_SCALE_REPORT=<file> npx vitest run --project integration test/integration/scale-m3.int.test.ts` from `apps/api`, alone on the machine |
| Duration | 796 s (building the fixture through the real write paths takes most of it) |

## Fixture

Built through the real write paths (order CSV import, shipment API, carrier-status CSV import,
outbox → worker, signed storefront webhooks, return API, COD statement import):

- measured workspace: 5,000 CSV orders, 3,000 shipments, 12,000 carrier events, 600 issues, 500 storefront orders by webhook, 300 returns, one COD statement of 2,000 lines;
- a neighbouring workspace of another owner in the same tables: 1,000 orders, 300 shipments, 1,200 events, 60 issues.

Each read was requested 20 times after one warm-up request (walks: consecutive pages). Times in ms.

## Results against the documented targets

| Target | Measured | Verdict |
|---|---|---|
| NFR-001 list endpoints p95 ≤ 500 ms (orders, shipments, returns) | worst p95 67 ms | met |
| NFR-002 Action Center first page p95 ≤ 1 s | p95 138 ms over 113 requests (server side) | met |
| NFR-003 CSV preview of 5,000 rows ≤ 30 s | max 3474 ms (upload + preview, 664,084 bytes) | met |

NFR-002 asks for end-to-end time in desktop Chrome; only the server side was measured at this
volume. The browser end-to-end time at volume is **NOT RUN** (the E2E suite runs on small data).

## Reads

| Screen | Request | n | p50 | p95 | max | Target |
|---|---|---|---|---|---|---|
| Orders list | `orders` | 20 | 28 | 36 | 115 | NFR-001 |
| Orders, status filter | `orders:status` | 20 | 31 | 67 | 84 | NFR-001 |
| Orders, search | `orders:search` | 20 | 42 | 46 | 49 | NFR-001 |
| Orders, oldest first | `orders:oldest` | 20 | 28 | 40 | 45 | NFR-001 |
| Orders, 20-page walk | `orders:walk` | 20 | 27 | 61 | 129 | NFR-001 |
| Shipments list | `shipments` | 20 | 19 | 50 | 65 | NFR-001 |
| Shipments, delivered | `shipments:delivered` | 20 | 17 | 43 | 58 | NFR-001 |
| Shipments, tracking search | `shipments:search` | 20 | 18 | 23 | 39 | NFR-001 |
| Shipments, 20-page walk | `shipments:walk` | 20 | 20 | 46 | 60 | NFR-001 |
| Returns, all | `returns` | 20 | 23 | 41 | 43 | NFR-001 (M4 F-13) |
| Returns, needs review | `returns:needs_review` | 20 | 24 | 44 | 77 | NFR-001 |
| Returns, closed | `returns:closed` | 20 | 20 | 35 | 99 | NFR-001 |
| Returns, walk | `returns:walk` | 6 | 23 | 66 | 66 | NFR-001 |
| Order detail | `order:detail` | 20 | 22 | 48 | 125 | — |
| Order timeline | `order:timeline` | 20 | 51 | 76 | 90 | — (R-015) |
| Overview: issues sample (100) | `overview:issues100` | 20 | 178 | 229 | 280 | — (R-034) |
| Overview: shipments sample (100) | `overview:shipments100` | 20 | 24 | 45 | 121 | — (R-034) |
| Overview KPIs (KPI-01…08) | `kpis` | 20 | 60 | 87 | 119 | — |
| Audit log | `audit` | 20 | 16 | 31 | 45 | — |
| Jobs | `jobs` | 20 | 14 | 45 | 109 | — |
| COD statements | `cod:statements` | 10 | 24 | 121 | 121 | — |
| COD statement | `cod:statement` | 10 | 25 | 110 | 110 | — |
| COD lines, 100 per page walk | `cod:lines:walk` | 20 | 33 | 47 | 47 | — |

Action Center (NFR-002): p50 82, p95 138, max 260 ms over 113 requests
(five views and a full cursor walk of "All open"). The planner uses `exceptions_action_center_idx`: no (sequential scan at this size, as in M3).

## Writes and background work

| Step | Time |
|---|---|
| 5,000 orders by CSV import (two files) | 10.9 s |
| 3,000 shipments through the API (8 at a time) | 36.1 s |
| 12,000 carrier events by status import (three files) | 126.2 s |
| 300 returns through the API (8 at a time) | 14.6 s |
| COD statement of 2,000 lines: upload + preview | 0.7 s |
| COD statement commit | 9.1 s |
| COD matching result | MATCHED 2,000 |

| Export (FR-052) | n | p50 | p95 | max |
|---|---|---|---|---|
| Orders, 5,000 rows (the CSV orders, at the cap) | 3 | 730 | 782 | 782 |
| Issues, all (600 rows) | 3 | 1036 | 1166 | 1166 |
| Returns (300 rows) | 3 | 59 | 66 | 66 |

### Worker under storefront load (R-029)

One worker drained the backlog of both workspaces (13,200 carrier events, two
delivery jobs each: the rules consumer and the returns consumer) while 500 signed order webhooks
arrived four at a time: **537 s**, about 50 jobs/s. Every webhook was acknowledged
(p50 49, p95 93, max 210 ms) and became an order; no job died.

Where the time goes (first slice 8 run, from job finish times): about 17 ms per rules job and 14 ms
per returns job, 42 ms per storefront inbox item. A job is one transaction of about four statements
plus a completion update, and a statement costs 1.1–1.6 ms round trip on this machine, so the drain
is bound by round trips, one job at a time. The returns consumer receives every shipment event and
returns at once for outbound shipments; it doubles the job count since M4. The earlier figure of
98.7 s (R-029, 2026-11-11) predates that consumer and implies about 7.5 ms per job; jobs now take
about 20 ms on average, so the doubled job count explains only part of the change. The rest is not
isolated: this machine's round trip at the time of the 2026-11-11 run was not recorded, and
consumers gained statements in M5–M7. A run with a web build alongside took 541 s, the same as the
uncontended 537 s, so other load on the machine was not the cause.

No target exists for this; the code was not changed. Options if it matters: skip returns jobs for
outbound shipments at relay time, or run more than one worker (claiming uses `SKIP LOCKED`; not
measured).

## Bundle (R-031)

| | Raw | Gzip | Budget |
|---|---|---|---|
| Before slice 8 (slice 7 commit) | 556.9 KiB | 173.1 KiB | 560 KiB raw |
| After slice 8 | 527.1 KiB | 164.6 KiB | 560 KiB raw (unchanged) |

The shipments, exceptions and returns strings (`en-m3`, `en-m4`) now load with their screens
(`i18n/operations.ts`); the 24 audit labels stay eager for the audit log. A static test fails when a
file uses one of those strings without registering the bundle. Measured with `npm run check:bundle`.

## Observations, not fixed (no target missed)

- The issue list costs about 1.5 ms per row on the server (100 rows: p50 178 ms); the cause was not profiled.
- Writes are request-bound: 3,000 shipments through the API took 36 s at 8 in flight.

## Not run

Concurrent users, CI hardware, a hosted database, throttled networks, Lighthouse, browser
end-to-end time at volume, more than one worker.

## Query plan of the Action Center "all" view on this data

```
Limit  (cost=57.04..57.09 rows=20 width=37) (actual time=0.584..0.594 rows=51.00 loops=1)
  Buffers: shared hit=35
  ->  Sort  (cost=57.04..57.09 rows=20 width=37) (actual time=0.582..0.586 rows=51.00 loops=1)
        Sort Key: ((breached_at IS NULL)), severity, sla_due_at, created_at, id
        Sort Method: top-N heapsort  Memory: 28kB
        Buffers: shared hit=35
        ->  Seq Scan on exceptions e  (cost=0.00..56.61 rows=20 width=37) (actual time=0.028..0.399 rows=600.00 loops=1)
              Filter: ((status <> ALL ('{RESOLVED,CLOSED}'::exception_status[])) AND (workspace_id = '01a1ee5b-ad0b-731e-a0c3-2c5f2f7aec58'::uuid) AND ((snoozed_until IS NULL) OR (snoozed_until <= now())) AND ((category)::text = ANY ('{LOGISTICS,DATA,COMMERCIAL,RETURNS,COD,INTEGRATION}'::text[])))
              Rows Removed by Filter: 60
              Buffers: shared hit=35
Planning Time: 0.289 ms
Execution Time: 0.661 ms
```
