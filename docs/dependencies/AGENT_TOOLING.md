# Agent tooling (not vendored)

| | |
|---|---|
| Status | Owner decision 2026-11-08 (M1 hardening, [M1_RELEASE_READINESS](../milestones/M1_RELEASE_READINESS.md) §2, §9) |
| Decision | Third-party agent skills are **untracked** and installed per developer. Git history keeps the earlier copy in commit `168bd90`; history was **not** rewritten |
| Ignored paths | `.claude/skills/`, `.agents/skills/` (see `.gitignore`) |
| Still tracked | `AGENTS.md`, `.impeccable/config.json` (telemetry off, hook off) |

These tools help with design review. The app never loads them at runtime, and CI does not need them.

## Impeccable (design review skill)

Pinned versions (the copy reviewed in M1 hardening):

| Item | Value |
|---|---|
| Skill | `impeccable` **4.8.0**, from `SKILL.md` frontmatter |
| Engine | **0.1.18**, from `scripts/VERSION` |
| Upstream | `https://github.com/pbakaus/impeccable`, the release base URL in the launcher |
| Licence | Apache-2.0, as stated in the `SKILL.md` frontmatter. The reviewed copy had no LICENSE file. Read the licence upstream before installing |

**Install:** get skill version 4.8.0 from upstream and place it in your own local skill folder: `.claude/skills/impeccable/` (ignored by git) or your user-scope skills folder.

This document does not give an install command. The M1 review did not verify the upstream install procedure, so follow upstream's own instructions for that exact version.

**Engine checksums (SHA-256) for engine 0.1.18.** Before trusting an engine binary, check it against these values, copied from the reviewed `engine-checksums.txt`:

| Asset | SHA-256 |
|---|---|
| `impeccable-darwin-arm64` | `543ee2f72036ad185dc9991ac3ba86b74d91f988f3d497776a088b8b65c8a9e1` |
| `impeccable-darwin-x64` | `1f1eee78c142f7e40e16f481aeeeb1fad1d8515d8a1ef033d7c6d133e52232b3` |
| `impeccable-linux-x64` | `736ed785e74ae2344d3036127f614ddde5ab520a527d8bc82a891612ef71f648` |
| `impeccable-linux-arm64` | `317cb18d64b0f7715681dd6e574ad64b2adb5a6caf8e7a1b3b57965f805404be` |
| `impeccable-windows-x64.exe` | `8f61e96b0c97001546a824d79b44f46b423b560f3eb1a0cc44a8695a1b395d9f` |

**Safe use** (findings A-1 and A-5 in the readiness report):
- Do not set `IMPECCABLE_BIN`, and do not keep an `impeccable` binary on `PATH` or in `~/.impeccable/bin/`. The launcher runs those without checking the checksum. Only its own version-pinned download is verified.
- Do not set `IMPECCABLE_DOWNLOAD_BASE`.
- Keep the design-detector hook off (`.impeccable/config.json`). Turning it on writes hook entries into Claude Code settings files.
- `scripts/modern-screenshot.umd.js` in the skill has no licence header or version. Treat it as unverified third-party code.
