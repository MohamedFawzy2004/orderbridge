# Dependency review — M1 baseline

**Status:** PROPOSED (M1), awaiting owner review · **Date:** 2026-11-08 · **Related:** ADR-0009 (version baseline), SEC-027, T-077, CLAUDE.md §4

Every direct dependency must have a row here **with the exact pinned version**. `npm run security:deps-reviewed` fails CI if a `package.json` gains or changes a direct dependency without a matching row. Transitive dependencies are covered by `package-lock.json`, `npm audit` and (planned, M7) an SCA/image scan.

Licences are the values declared in each installed package's `package.json` (read on 2026-11-08), not a legal review. No licence here is copyleft for linked code; MPL-2.0 (`@axe-core/playwright`, test-only) is file-level copyleft and not shipped. OFL-1.1 fonts are bundled into the web build; attribution goes in the third-party notices before any public release.

**Install scripts:** only the four packages listed in root `package.json` → `allowScripts` may run install scripts (npm 11): `argon2@0.45.1` (native binding), `prisma@7.10.1` and `@prisma/engines@7.10.1` (engine download), `esbuild@0.28.2` (binary, via Vite/tsx).

**Open findings (`npm audit`, 2026-11-08):** moderate-severity advisories only, in `minimatch` reached through the ESLint / typescript-eslint dev toolchain. Not in the runtime bundle; `audit-level=high` passes. Re-check when typescript-eslint publishes an update.

**Overrides (root `package.json` → `overrides`), reviewed 2026-11-20:**

- `effect` → `3.22.1` (MIT). Fixes GHSA-7589-6fvf-x4pw (high: ReDoS in `Schema.TemplateLiteral`, `effect` ≤ 3.22.0, published 2026-11-19). Path: `@prisma/client@7.10.1` → optional peer `prisma@7.10.1` → `@prisma/config@7.10.1` → `effect@3.20.0` (exact pin). Because of the optional peer, npm counts it as production, and `npm ci --omit=dev` keeps it in the runtime image. No Prisma 7.x release pins a fixed `effect` (7.9.0–7.10.1 all pin 3.20.0; 8.0 is a release candidate). 3.22.1 is the first fixed release and declares the same dependencies as 3.20.0 (`fast-check`, `@standard-schema/spec`), so no new package enters the tree. Only the Prisma CLI loads it, to read `prisma.config.ts`. R-067.
- npm 11.17 does not apply an override that is added to an existing lockfile, and `npm update` does not either; a fresh resolution does. The lockfile change was therefore limited to the `node_modules/effect` entry, copied from an npm-generated fresh resolution, with the integrity hash checked against the registry. `npm ci` installs 3.22.1, and a later `npm install` leaves the lockfile unchanged. `npm ls effect` reports `invalid` because the declared spec is still 3.20.0; a fresh npm install with the same override reports the same thing.
- Remove the override when Prisma pins `effect` ≥ 3.22.1. `npm run security:audit` catches a regression in either direction.

| Workspace | Kind | Package | Version | Licence | Why it is here |
|---|---|---|---|---|---|
| root | dev | @axe-core/playwright | 4.14.0 | MPL-2.0 | Automated accessibility checks in E2E (T-053) |
| root | dev | @eslint/js | 10.0.1 | MIT | ESLint core rules |
| root | dev | @playwright/test | 1.64.1 | Apache-2.0 | E2E browser tests |
| root | dev | @types/node | 26.6.5 | MIT | Node type definitions |
| root | dev | eslint | 10.13.0 | MIT | Lint, architecture rules (T-078) |
| root | dev | eslint-plugin-react-hooks | 7.1.1 | MIT | React hooks correctness |
| root | dev | globals | 17.13.0 | MIT | ESLint environment globals |
| root | dev | prettier | 3.9.10 | MIT | Formatting |
| root | dev | typescript | 6.0.3 | Apache-2.0 | Type checking (7.x blocked by typescript-eslint peer range, ADR-0009) |
| root | dev | typescript-eslint | 8.72.0 | MIT | TypeScript lint rules |
| contracts | runtime | zod | 4.6.7 | MIT | Shared request/response schemas |
| contracts | dev | vitest | 5.0.5 | MIT | Unit tests |
| contracts | dev | fast-check | 3.23.2 | MIT | Property-based tests (T-020, money conservation). Declared in M8: the tests imported it but it was only present through `effect`, so a Prisma change could have removed it. Same version as already in the lockfile; nothing new is downloaded |
| api | runtime | @prisma/adapter-pg | 7.10.1 | Apache-2.0 | Prisma driver adapter for `pg` |
| api | runtime | @prisma/client | 7.10.1 | Apache-2.0 | Database client (ADR-0006) |
| api | runtime | argon2 | 0.45.1 | MIT | Argon2id password hashing (SEC-001) |
| api | runtime | cookie | 2.0.1 | MIT | Cookie parsing |
| api | runtime | express | 5.3.0 | MIT | HTTP server |
| api | runtime | express-rate-limit | 8.7.1 | MIT | Rate limiting (SEC-004) |
| api | runtime | helmet | 8.3.0 | MIT | Security headers (SEC-013) |
| api | runtime | pg | 8.23.1 | MIT | PostgreSQL driver |
| api | runtime | pino | 10.4.0 | MIT | Structured logs with redaction (SEC-019) |
| api | runtime | zod | 4.6.7 | MIT | Input validation |
| api | dev | @types/express | 5.0.6 | MIT | Types |
| api | dev | @types/pg | 8.23.1 | MIT | Types |
| api | dev | @types/supertest | 7.2.1 | MIT | Types |
| api | dev | @vitest/coverage-v8 | 5.0.5 | MIT | Coverage reports |
| api | dev | prisma | 7.10.1 | Apache-2.0 | Migrations and client generation |
| api | dev | supertest | 7.3.1 | MIT | HTTP integration tests |
| api | dev | tsx | 4.23.15 | MIT | Run TypeScript in development, seed, OpenAPI |
| api | dev | vitest | 5.0.5 | MIT | Unit and integration tests |
| web | runtime | @fontsource/fira-code | 5.3.0 | OFL-1.1 | Self-hosted font for IDs and tracking numbers |
| web | runtime | @fontsource/fira-sans | 5.3.0 | OFL-1.1 | Self-hosted UI font |
| web | runtime | @fontsource/noto-sans-arabic | 5.3.0 | OFL-1.1 | Arabic font for RTL readiness |
| web | runtime | @radix-ui/react-dialog | 1.3.1 | MIT | Accessible dialogs (focus trap) |
| web | runtime | @radix-ui/react-dropdown-menu | 2.2.1 | MIT | Accessible menus |
| web | runtime | @tanstack/react-query | 5.104.5 | MIT | Server state, retries |
| web | runtime | lucide-react | 1.61.0 | ISC | Icons |
| web | runtime | react | 19.3.1 | MIT | UI |
| web | runtime | react-dom | 19.3.1 | MIT | UI |
| web | runtime | react-router | 8.5.0 | MIT | Routing |
| web | dev | @tailwindcss/vite | 4.3.3 | MIT | Tailwind build plugin |
| web | dev | @testing-library/jest-dom | 7.0.1 | MIT | DOM assertions |
| web | dev | @testing-library/react | 16.3.3 | MIT | Component tests |
| web | dev | @testing-library/user-event | 14.6.8 | MIT | Keyboard/user simulation in tests |
| web | dev | @types/react | 19.3.0 | MIT | Types |
| web | dev | @types/react-dom | 19.3.0 | MIT | Types |
| web | dev | @vitejs/plugin-react | 6.1.2 | MIT | Vite React plugin |
| web | dev | jsdom | 30.1.3 | MIT | DOM for unit tests |
| web | dev | tailwindcss | 4.3.3 | MIT | Utility CSS on top of semantic tokens |
| web | dev | vite | 8.3.5 | MIT | Dev server and build |
| web | dev | vitest | 5.0.5 | MIT | Unit tests |
