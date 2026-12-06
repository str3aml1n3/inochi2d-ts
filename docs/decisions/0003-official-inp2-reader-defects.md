# 0003. How runtime loading is tested while the official INP2 reader has defects

Status: Superseded by 0006 (2026-12-06). Accepted 2026-12-05.

## Context

Requirement 10: every generated model must pass runtime loading tests. Building
the official `inochi2d:inp` reader at the pinned commit (0001) and feeding it
streams produced by the **official writer** shows two reader defects in
`modules/inp/source/inp/format/inp2/reader.d`:

1. **End sentinels are never consumed.** After reading an array's or
   object's elements the reader returns without reading the `0x11`/`0x13` end
   tag. The parent then reads that tag as its next key or element and loses
   one entry for every nested container. Example: `{a: [1], b: 2}` reads back
   as `{a: [1]}`.
2. **Booleans are not decoded.** There is no `case INP2_TAG_BOOL`; the tag
   hits `default: return null` and the value word is then read as the next tag.
   `{t: true, f: false}` reads back as `{t: null}`.

Defect 1 means the pinned reader drops `TEX_SECT` from **every** INP2 puppet,
since `INP_SECT` is an object that comes first. This happens with the official
writer's own output too (test: "official writer's own nested output is mangled
the same way").

## Decision

- The oracle is built twice: **pristine** (the pinned commit, unchanged) and
  **patched** (`factory/oracle/patches/0001-…patch`, 10 lines: consume the end
  sentinel after arrays/objects, decode booleans).
- The runtime-load stage reports one of:
  - `pass`: the pristine reader returns exactly the tree we wrote.
  - `blocked-by-upstream-defect`: only the patched reader does.
  - `fail`: neither does. The build fails and writes diagnostics.
- The CLI exits with **3** for `blocked-by-upstream-defect`, so it can't be
  mistaken for full success.
- Runtime tests assert the current outcomes exactly, including that the
  pristine reader still mangles nested/bool cases. When a pin bump picks up an
  upstream fix, those assertions fail and this ADR must be superseded.
- Runtime tests fail, never skip, when the oracle isn't built.

## Consequences

- No generated model can currently "pass" against the unmodified pinned reader.
  This is reported, not hidden.
- The patch is a local test aid only. It is not vendored into any output and
  not submitted upstream by this project.
