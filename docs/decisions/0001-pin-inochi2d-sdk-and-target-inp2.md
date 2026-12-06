# 0001. Pin the Inochi2D SDK to a commit and target INP2 only

Status: Superseded by 0005 (pin and SDK integration) (2026-12-06). Accepted 2026-12-05.

## Context

The plan requires native INP2 output, an explicitly pinned SDK version, and no
assumption that INP1 and INP2 are interchangeable.

What exists today:

- The newest tagged Inochi2D release is **v0.8.7**. It reads and writes **INP1**
  only (`TRNSRTS\0` magic, JSON payload, `TEX_SECT` binary section).
- **INP2** (`TRNSRTS2` magic, tagged binary DataNodes) exists only on the
  unreleased `main` branch, which reports itself as `v0.9.0`
  (`source/inochi2d/ver.d`). Its format code lives in the `inochi2d:inp`
  sub-package (`modules/inp`).
- `str3aml1n3/inochi2d` (your fork) is identical to upstream `main` at
  `08aa172c65b2f908aa8393301ce6fa85415da4d7` (2026-11-25).
- At that commit the full SDK does **not** build (`source/inochi2d/param/utils.d`
  imports `inochi2d.core.vector2d`, deleted in `1cc79cf`). The `inochi2d:inp`
  sub-package does build and is enough to read and write INP2 streams.
- `Puppet.toStream` at that commit is a stub that returns `false`, so the SDK
  cannot yet write a puppet itself. Reading goes through
  `Puppet.fromStream` → `readINP` → `readINP2`.
- `str3aml1n3/inochi2d-ts` (this repository) is a 2023 three.js **INP1** loader
  (`lib/inp.ts` asserts the `TRNSRTS\0` magic). It has no INP2 support and no tests.

## Decision

1. The only output format is **INP2**. INP1 input is refused with an explicit
   error (`src/inp2/decode.ts`); there is no INP1 writer and no fallback.
2. The format reference is pinned to
   **Inochi2D/inochi2d@08aa172c65b2f908aa8393301ce6fa85415da4d7** ("v0.9.0",
   unreleased). The pin lives in `factory/oracle/pins.env` and
   `factory/src/puppet/fields.ts` (`SDK_PIN`), and is written into every build report.
3. The official reader/writer are reused as a **test oracle**: `factory/oracle`
   builds `inochi2d:inp` from the pinned commit (and pinned dependency commits,
   fetched from GitHub; code.dlang.org is never used) with a pinned, sha256-checked
   LDC 1.41.0.
4. Bumping the pin is a deliberate change: new ADR, regenerate the golden
   fixtures with the official writer, re-run the runtime tests.

## Consequences

- We depend on an unreleased, moving format. The pin keeps builds reproducible;
  every bump must be reviewed.
- Full `Puppet.fromStream` loading can't be tested until upstream `main` builds
  again. Until then, "runtime loading" means the official INP2 stream reader
  (`readINP`) returns exactly the tree we wrote (see 0003).
- Note for the operator: the upstream repository's `CLAUDE.md`/`AGENTS.md` ask
  AI agents not to work on or contribute to the Inochi2D source. This project
  only reads the pinned source to stay compatible and builds it locally as a
  test oracle; it does not modify, vendor or submit anything upstream. Whether
  to report the defects in 0003 upstream is the operator's call.
