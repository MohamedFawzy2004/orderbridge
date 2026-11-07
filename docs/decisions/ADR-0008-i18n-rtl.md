# ADR-0008: English-first UI with localization keys and RTL-ready logical CSS

Status: Accepted (owner, 2026-11-08, with the M0 baseline)
Date: 2026-11-08
Decision owner: Product owner (approval pending)
Scope and related requirements: NFR-007; CLAUDE.md §9

## Context
Users are Egyptian merchants; Arabic UI is likely needed later. CLAUDE.md §9 requires English-first copy with localization keys and Arabic/RTL foundation — not hardcoded bilingual strings.

## Alternatives
1. **ICU MessageFormat keys from M1, English catalog only; CSS logical properties (`margin-inline-start`, `text-align: start`); `dir` attribute driven by locale; locale-aware `Intl` formatting for numbers, dates and currency**; Arabic catalog V1.1.
2. **Full bilingual from M1**: doubles copy work during volatile UX phase.
3. **English only, retrofit later**: expensive rewrite of layout and strings.
4. **Do nothing**: violates CLAUDE.md.

## Decision
Option 1. Rules: no string literals in JSX (lint); IDs/tracking numbers/phones rendered with `dir="ltr"` isolation inside RTL; icons with direction (arrows, chevrons) mirrored via logical utilities; numerals per locale setting (Latin by default, Arabic-Indic optional per user preference — DR-003 related); dates formatted with workspace timezone.

## Consequences
- Tailwind configured to prefer logical utilities (`ms-*`, `me-*`, `ps-*`, `pe-*`, `start-*`, `end-*`).
- RTL screenshot smoke tests in E2E (T-058).
- Arabic font pairing chosen in DR-003.

## Verification
Pseudo-locale (accented, +30% length) and `dir=rtl` runs on key screens in M1+ CI; falsified if layout breaks persist after M3 → schedule dedicated RTL work before V1.1.

## Sources
CLAUDE.md §9; UI UX Pro Max output (RTL search returned off-topic match — guidance here is general practice, labelled fallback).
