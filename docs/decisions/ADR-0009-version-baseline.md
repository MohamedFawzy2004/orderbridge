# ADR-0009: Version baseline for M1

Status: Proposed (implemented in M1; owner approval pending with the M1 report)
Date: 2026-11-08
Decision owner: Product owner
Scope and related requirements: CLAUDE.md §4 ("versions are selected from currently supported releases … and pinned in lockfiles in M1"); docs/17 §5 task 2; SEC-025; R-012

## Context
CLAUDE.md §4 fixes the stack (React + TypeScript + Vite, Tailwind, Radix, TanStack Query, Node + Express 5, Zod, PostgreSQL + Prisma, Vitest, Playwright) but not versions. M1 must pin currently supported releases and record why. Constraints: Windows development machine, Linux CI and container; native modules (`argon2`) need prebuilt binaries for both; Prisma 7 uses driver adapters; install scripts are restricted with npm `allowScripts`.

## Alternatives
1. **Node.js 24 LTS ("Krypton") + PostgreSQL 18**: both supported releases; Node 24 has the widest native-module and tooling support of the supported LTS lines. Cost: an older LTS line than Node 26.
2. **Node.js 26 LTS ("Lithium", LTS since late October 2026 per the Node.js releases page) + PostgreSQL 18**: longest support window. Risk: native modules and tools may not yet publish prebuilt binaries for Node 26; not tested in this repository.
3. **Do nothing (unpinned ranges)**: builds drift between machines and CI; supply-chain exposure grows (SEC-025); not acceptable under CLAUDE.md §4.

## Decision
Option 1. Exact versions in every `package.json` (`save-exact=true` in `.npmrc`), one committed `package-lock.json`, `engine-strict=true`, `engines.node` `>=24.11.0 <25`, and `allowScripts` limited to `argon2`, `prisma`, `@prisma/engines` and `esbuild`. Moving to Node 26 is reversible: change `engines`, the Dockerfile `NODE_IMAGE`, the CI `NODE_VERSION`, then run the full gate set.

| Area | Pinned version |
|---|---|
| Runtime | Node.js 24.19.0 (local, CI, `node:24.19.0-bookworm-slim` image); npm 11 |
| Database | PostgreSQL 18.6 (`postgres:18.6-alpine`) |
| Language | TypeScript 6.0.3 (strict) |
| API | Express 5.3.0, Zod 4.6.7, Prisma 7.10.1 (`prisma-client` generator, `@prisma/adapter-pg` 7.10.1, `pg` 8.23.1), argon2 0.45.1, helmet 8.3.0, express-rate-limit 8.7.1, pino 10.4.0, cookie 2.0.1 |
| Web | React 19.3.1, react-router 8.5.0, TanStack Query 5.104.5, Tailwind CSS 4.3.3, Vite 8.3.5, Radix Dialog 1.3.1 / Dropdown Menu 2.2.1, lucide-react 1.61.0, Fontsource Fira Sans / Fira Code / Noto Sans Arabic 5.3.0 |
| Tests | Vitest 5.0.5, Testing Library (React 16.3.3, user-event 14.6.8, jest-dom 7.0.1), Supertest 7.3.1, Playwright 1.64.1, @axe-core/playwright 4.14.0 |
| Tooling | ESLint 10.13.0, typescript-eslint 8.72.0, Prettier 3.9.10 |

The full list with licences is in [docs/dependencies/DEPENDENCY_REVIEW.md](../dependencies/DEPENDENCY_REVIEW.md); `npm run security:deps-reviewed` fails if a direct dependency is added or changed without a row there. (The lockfile also resolves a hoisted `vite` 8.3.6 for Vitest; the web app builds with its own pinned 8.3.5.)

## Consequences
- Every dependency change is a reviewed diff in `package.json`, the lockfile and the review table.
- Prisma 7 needs `prisma.config.ts` and a generated client (`apps/api/src/generated`, git-ignored, built by `npm run prisma:generate`).
- npm audit (2026-11-08): 0 vulnerabilities in production dependencies; 10 moderate entries in the development tree, all from one advisory (minimatch GHSA-g3hv-75wg-m249) through ESLint. npm's suggested fix is a major ESLint downgrade, so it is not applied. CI fails on high or critical only.
- Playwright 1.64.1 expects its own Chromium build (1248). It was not installed on the development machine (downloading needs owner approval), so local E2E ran on installed Microsoft Edge through `E2E_CHANNEL=msedge`. CI installs the bundled Chromium.

## Verification
- Falsified if: a supported-version check shows Node 24 or PostgreSQL 18 out of support before the pilot; `npm ci` fails on a clean checkout; or a high/critical advisory appears in production dependencies.
- Measured by: CI `npm ci` on every push, `npm run security:audit`, and a version review at each milestone report.

## Sources (checked 2026-11-08)
- Node.js releases: https://nodejs.org/en/about/previous-releases (v24 "Krypton" and v26 "Lithium" listed as LTS; exact end-of-life dates are not given on that page)
- PostgreSQL versioning policy: https://www.postgresql.org/support/versioning/ (18: current minor 18.6, supported, final release November 14, 2030)
- Package versions: the npm registry at install time, recorded in `package-lock.json`
