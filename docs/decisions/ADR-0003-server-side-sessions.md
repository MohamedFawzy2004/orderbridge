# ADR-0003: Server-side sessions in PostgreSQL instead of JWT

Status: Accepted (owner, 2026-11-08, with the M0 baseline)
Date: 2026-11-08
Decision owner: Product owner (approval pending)
Scope and related requirements: FR-001, FR-002, FR-006, FR-010; SEC-002, SEC-005, SEC-006

## Context
CLAUDE.md §4 requires secure server-side sessions. Role changes and removals must take effect immediately; sessions must be revocable on password reset and sensitive changes.

## Alternatives
1. **Opaque random session token in `HttpOnly` cookie; SHA-256 hash stored in `sessions` table**: instant revocation, simple, no token parsing vulnerabilities. Cost: one indexed lookup per request.
2. **Stateless JWT access + refresh tokens**: no lookup, but revocation requires deny-lists (state again), algorithm-confusion and key-management risks, larger cookie, tempting to put roles inside the token (stale authorization).
3. **Session store in Redis**: fast; adds a datastore (see ADR-0002).
4. **Do nothing**: not possible.

## Decision
Option 1. 256-bit random token; cookie `ob_session`, `HttpOnly; Secure; SameSite=Lax; Path=/`; idle timeout 12 h, absolute lifetime 7 days (DR-017); rotate token on login, privilege change and MFA verification; CSRF token bound to session + Origin check. Authorization (membership/role) is re-read per request, never cached in the cookie.

## Consequences
- DB lookup per request (indexed, small table) — acceptable.
- Session cleanup job.
- Works for same-site SPA + API; cross-site embedding not supported (intended).

## Verification
Falsified if session lookup becomes a measurable share of p95 latency (>20 ms) in M7 profiling, or a requirement for third-party API clients appears (would add separate API tokens, not replace sessions).

## Sources
CLAUDE.md §4, §10. OWASP ASVS 5.0.0 session management chapter (exact chapter numbering to be verified — RL-11).
