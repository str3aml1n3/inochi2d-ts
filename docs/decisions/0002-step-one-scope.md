# 0002. Step one scope and repository layout

Status: Superseded by 0005 (the custom INP2 writer and field registry were removed) (2026-12-06). Accepted 2026-12-05.

## Context

The plan asks for small, independently testable milestones. The definition of
done (artwork generation, hidden-region reconstruction, meshes, rigging, physics,
QA) is far away. Every later stage ends by writing an INP2 puppet, so the
serialization layer must be correct first, and must be checked against the
official implementation before anything is built on it.

## Decision

Step one is the **serialization spine**:

1. `factory/` TypeScript package (Node 22, strict TS, vitest), next to the
   existing `lib/` three.js loader, which is left unchanged.
2. **Versioned character IR** `schemas/character-ir/0.1.0.schema.json`
   (JSON Schema 2020-12). It describes layered artwork only: character id/name,
   canvas, layers with semantic role, PNG path + sha256, and placement. No
   geometry, rigging or serialization data, so those stages stay independent
   (requirement 6). Unknown IR versions are refused, never coerced.
3. **INP2 codec** (`src/inp2`): encoder verified byte for byte against the
   official writer, strict decoder with byte-offset diagnostics.
4. **Field registry** (`src/puppet/fields.ts`): every key we emit must cite the
   official source that defines it. A test fails on any unregistered key
   (requirement 4).
5. **Compile stage** `IR → .inp2` with stages `read-ir → validate-ir →
   load-artwork → serialize-inp2 → self-verify → runtime-load`. Each run
   writes a build report; each failure writes `<id>.diagnostics.json`.
   Reports carry no timestamps or absolute paths, so the same inputs give
   byte-identical outputs (requirement 7).
6. **Official oracle + runtime tests** (`factory/oracle`, `test/runtime`).

The emitted puppet holds `INP_SECT.properties.name` and one `TEX_SECT` entry
per layer. It has **no nodes, meshes or parameters yet**: the 0.9 node schema
is mid-refactor upstream (e.g. `Puppet.onSerialize` writes `animations` while
`onDeserialize` reads `animation`), and nothing can be emitted that we can't
load-test (requirement 10).

Deferred to later milestones, each with its own ADR: Python orchestration and
CV, artwork generation, Part/mesh/UV emission, rigging, physics, the three.js
viewer on INP2, Playwright visual QA.

## Consequences

- Step one produces a valid INP2 container, not a usable character. It must
  not be described as a rigged puppet.
- The next milestone (Part nodes with quad meshes from IR layers) needs the
  0.9 node schema to settle, or a pin to a commit where the full SDK builds.
