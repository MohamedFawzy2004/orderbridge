# ADR-0007: Carrier adapter contract, CSV first; Bosta adapter simulated

Status: Accepted (owner, 2026-11-08, with the M0 baseline)
Date: 2026-11-08
Decision owner: Product owner (approval pending)
Scope and related requirements: FR-019, FR-020, FR-037, FR-050; DR-010

## Context
Bosta's documentation could not be read on 2026-11-08 (JS-rendered; RL-04/RL-05). No authorized merchant credentials or sandbox exist. CLAUDE.md §3: Bosta is an adapter target, not a guaranteed integration.

## Alternatives
1. **Provider-independent adapter interface; CSV/manual import as the first implementation; Bosta adapter SIMULATED with invented fixtures** until authorized access and Template E validation.
2. **Build a live Bosta integration from guessed/unofficial docs**: violates "no invented endpoints"; high rework risk.
3. **Scrape courier portals**: terms-of-service and security risk; brittle.
4. **Do nothing (manual status entry only)**: too slow for operators.

## Decision
Option 1 ([08 §5](../08_INTEGRATIONS.md#5-carrier-adapter-contract-adr-0007)). `carrier_accounts.adapter_mode` allows only `CSV` and `SIMULATED` in MVP (DB check).

## Consequences
- Operators upload status/statement files; value depends on couriers allowing export (H-06).
- Simulated adapter exists to prove the interface and test exception flows, never as evidence of Bosta compatibility.

## Verification
Becomes `LIVE` only after: authorized merchant credentials, provider docs read and cited, Template E completed, sandbox tests passing, owner approval. Falsified if interviews show couriers do not provide exports (then reprioritize live adapters with partners).

## Sources
https://docs.bosta.co/ (checked 2026-11-08, content not readable); CLAUDE.md §3; reference/09 §D.
