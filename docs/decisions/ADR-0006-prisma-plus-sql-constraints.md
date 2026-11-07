# ADR-0006: Prisma for data access plus raw-SQL constraints, triggers and privileges

Status: Accepted (owner, 2026-11-08, with the M0 baseline)
Date: 2026-11-08
Decision owner: Product owner (approval pending)
Scope and related requirements: DB-01…DB-13 in [06 §5](../06_DATABASE_ERD.md); NFR-014, NFR-015

## Context
CLAUDE.md §4 names PostgreSQL + Prisma. Several invariants (partial unique indexes, exclusion constraints, append-only tables, cross-row quantity caps, separation-of-duties checks) cannot be expressed or guaranteed through ORM-level validation alone.

## Alternatives
1. **Prisma schema + Prisma migrations, with hand-written SQL migration steps** for triggers, partial/exclusion indexes, check constraints and role privileges; `$queryRaw`/typed SQL for locking queries (`FOR UPDATE SKIP LOCKED`).
2. **Prisma only**: insufficient for listed invariants.
3. **Query builder (e.g. Kysely) + plain SQL migrations**: full SQL control; deviates from approved stack default; requires change request.
4. **Do nothing (app-level checks)**: race conditions under concurrency.

## Decision
Option 1. Every invariant in [06 §5](../06_DATABASE_ERD.md) has a DB mechanism and an integration test on real PostgreSQL. Prisma version pinned in M1 from currently supported releases; compatibility of partial indexes/raw SQL with Prisma migrate verified in M1 spike (if Prisma cannot represent an index, it lives in raw SQL and drift detection is configured to accept it).

## Consequences
- Two places define schema facts (Prisma schema + SQL files) — documented per migration.
- Need tests that assert constraint presence (schema smoke test).

## Verification
M1 spike: create the partial unique index and an append-only trigger through the migration flow; confirm `prisma migrate` does not try to drop them. Falsified if drift handling is unworkable → raise change request for Option 3.

## Sources
CLAUDE.md §4; reference/09 §G.
