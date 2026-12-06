# 0005. Build puppets headlessly with the official SDK; no custom INP2 serializer

> Note (2026-12-06): the pin moved to 38977d2 so parameters work. See 0007.

Status: Accepted (2026-12-06). Supersedes the pin in 0001 and the custom writer in 0002.

## Context

Task 001 requires: don't write an INP2 serializer from scratch if reusable
official code exists. Step one (PR 1) shipped a TypeScript INP2 encoder,
justified then by the full SDK not building at upstream `main` (08aa172).

A search of upstream history found that the full SDK **does build** at
`9cd0be6c5c520e937a2065fff39bed1e5979aabd` (2026-10-03), the parent of
`1cc79cf`, which deleted `core/vector2d.d` while `param/utils.d` still imports
it. It needs **LDC 1.43.0**: LDC 1.41 crashes with an LLVM "Broken module"
error (upstream CI uses `ldc-beta`). `modules/inp` and `tech-docs` are
byte-identical between 9cd0be6 and 08aa172, so the INP2 format is unchanged.

Official code available at 9cd0be6:

| Need | Official code | Reusable? |
|---|---|---|
| Object model | `Puppet`, `Node`, `Part`, `MeshData`, `Texture`, `TextureCache`, `Parameter1D/2D`, deformers, `SimplePhysics` | Yes, plain D classes, no GUI |
| Payload serialization | `Puppet.serialize` → each class's `onSerialize` | Yes, with patch 0002/0003 (ADR-0006) |
| Texture section | none (`Puppet.toStream` is a stub) | No, built by hand to match `Puppet.loadTextures` |
| Stream writer | `inp.format.writeINP` (INP2) | Yes, as is |
| Loader | `Puppet.fromStream` | Yes, with patch 0001 (ADR-0006) |
| Parameters | `Parameter.onSerialize` writes no `type` and `guid` vs `uuid` mismatch; bindings commented out | Not yet (ADR-0006) |

## Decision

1. **Pin** Inochi2D/inochi2d@`9cd0be6` and LDC 1.43.0 (sha256-checked). All
   D dependencies are pinned by commit and fetched from GitHub/GitLab into a
   private `DUB_HOME`; code.dlang.org is never used (`factory/native/pins.env`).
2. **Native bridge** `factory/native` (`inochi-bridge`, D, links the SDK):
   - `build plan.json out.inp2`: constructs the puppet with the official
     classes, serializes with `Puppet.serialize`, appends TEX_SECT, writes
     with `writeINP`.
   - `inspect file`: loads with `Puppet.fromStream`, runs `update`,
     reports what the runtime built, and re-serializes it for a round-trip check.
   - `dump file`, `golden dir`: raw official reader/writer access for tests.
3. **TypeScript plans, D builds.** TS validates the character IR and emits a
   versioned **puppet build plan** (`schemas/puppet-plan/0.1.0`), which lists
   the SDK objects to construct (nodes, meshes, textures, transforms). The plan
   has no serialization details. Rig logic stays in TS; the format stays in the SDK.
4. **The TypeScript INP2 encoder, container builder and field registry are
   removed.** Every byte of the payload now comes from official code, so a
   registry of hand-emitted fields is no longer needed. The only hand-built
   part, TEX_SECT, is checked by a stage that compares it with the input PNGs.
5. The **strict TypeScript decoder is kept** as an independent verifier
   (`verify-stream` stage). It is not a serializer, and it is the start of
   an INP2 reader for the browser.
6. Two bridge builds: **patched** (pinned SDK + `native/patches`, used to
   build and load) and **pristine** (unchanged, used to report what the
   upstream SDK does with our files).

## Consequences

- Output depends on a ~15 s native build (Linux x86_64 tested). Unit tests
  don't need it; native tests fail, never skip, without it.
- The production build uses a patched SDK. The patches are 3 small bug fixes
  (ADR-0006); each pin bump must re-check whether they are still needed.
- Upstream is mid-refactor between 9cd0be6 and `main`. Moving the pin forward
  needs `main` to build again.
- GUIDs come from the SDK's seeded generator, so output is deterministic for a
  given plan. This relies on construction order and is covered by a reproducibility test.
