# ADR-0004: Money as integer minor units with explicit currency

Status: Accepted (owner, 2026-11-08, with the M0 baseline)
Date: 2026-11-08
Decision owner: Product owner (approval pending)
Scope and related requirements: FR-011, FR-034, FR-037…FR-044; NFR-019; CLAUDE.md §7

## Context
COD reconciliation compares collected amounts, fees, adjustments and remittances. Floating-point errors or silent rounding would produce false discrepancies or hide real ones.

## Alternatives
1. **`bigint` minor units (piasters) + `currency char(3)`**, exact decimal parsing at boundaries, string serialization in JSON: exact, fast, simple constraints. Requires care at parse/format boundaries.
2. **PostgreSQL `numeric(14,2)`** + decimal library in JS: exact too; but JS layer must never use `number`; easier to make mistakes in TypeScript arithmetic; percentages may produce >2 decimals silently.
3. **JS `number` / `float`**: forbidden (CLAUDE.md §7).
4. **Do nothing (store strings)**: no arithmetic safety, no constraints.

## Decision
Option 1. Separate fields for each money concept ([02 §7.1](../02_REQUIREMENTS.md#71-representation)); `null` means "not provided", never zero; no FX; integer basis-point fee arithmetic with one documented rounding rule; API serializes `amountMinor` as string.

## Consequences
- Contracts package provides `Money` schema and formatting helpers using `BigInt`.
- Lint ban on `parseFloat`/`Number()` in money modules (NFR-019).
- Multi-currency (V2) needs a currency-exponent table; MVP check `currency = 'EGP'`.

## Verification
Property-based tests: conservation (Σ allocations ≤ line), no double allocation, round-trip parse/format (T-019, T-020). Falsified if a supported carrier statement requires sub-piaster precision (then add explicit precision per currency).

## Sources
CLAUDE.md §7; reference/09 §C.
