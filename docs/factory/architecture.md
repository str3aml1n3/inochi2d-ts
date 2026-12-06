# Architecture

Status: Task 001 foundation (2026-12-06). Decisions: [ADR-0005](../decisions/0005-reuse-official-sdk-headless.md), [ADR-0006](../decisions/0006-pinned-sdk-defects-and-patches.md).

## Principle

TypeScript decides **what** to build; the official Inochi2D SDK builds,
serializes and loads it. No component outside the SDK writes INP2 payload
fields, and no step needs a graphical editor.

## Data flow

```
character.json (IR 0.2.0; 0.1.0 migrated) + layer PNGs
        │  read-ir, validate-ir, load-artwork            [TypeScript]
        ▼
<id>.plan.json (puppet plan 0.5.0) + <id>.textures/*.png
        │  build-plan: rig from layer roles               [TypeScript, pure function]
        ▼
inochi-bridge-patched build                               [D, official SDK @38977d2]
  Puppet / Node / Part / MeshData / Texture  (official classes)
  Parameter / Value- & DeformationParameterBinding / SimplePhysics
  Puppet.serialize                           (official payload serializer)
  + TEX_SECT {encoding, data}                (matches Puppet.loadTextures)
  writeINP(…, inp2)                          (official INP2 writer)
        ▼
<id>.inp2
        │  verify-stream: strict TS decoder, TEX_SECT == input PNGs
        │  runtime-load: Puppet.fromStream (patched SDK), structure + round trip
        │  draw-check: official Puppet.draw draws every part once, back to front, with its masks
        │  pose-check: each parameter at its extremes moves exactly its bound parts
        │  physics-check: each physics driver swings when its anchor moves, and settles
        │  animation-check: each animation plays, hits its keyframes, moves the puppet, loops cleanly
        │  upstream-check: Puppet.fromStream (unpatched SDK), recorded
        ▼
<id>.build-report.json, <id>.runtime-load.json, or <id>.diagnostics.json
```

## Components

| Path | Language | Role |
|---|---|---|
| `factory/schemas/character-ir/0.2.0` | JSON Schema | Character description: canvas, landmarks, layered artwork with anatomy roles, sides, depth hints and sha256 (0.1.0 still read, ADR-0016) |
| `factory/schemas/puppet-plan/0.5.0` | JSON Schema | Which SDK objects to construct: nodes, parts, meshes, masks, textures, transforms, parameters, bindings, physics drivers, deformers and animations |
| `factory/src/ir`, `src/plan`, `src/rig` | TS | IR validation, IR → plan with a generated rig (grid meshes, role groups, parameters) |
| `factory/src/pipeline/compile.ts` | TS | Stage runner, reports, diagnostics |
| `factory/src/native/bridge.ts` | TS | Runs the native bridge (one-shot commands) |
| `factory/src/viewer/server.ts`, `factory/viewer/` | TS/JS | Three.js viewer drawing the official DrawList; Playwright tests in `test/viewer` (ADR-0015) |
| `factory/src/native/session.ts` | TS | Client for `inochi-bridge serve`: resident puppet, per-frame official DrawList (ADR-0014) |
| `factory/src/inp2` | TS | Strict INP2 **decoder** and canonical view (verification, future browser reader). No encoder. |
| `factory/native` | D | `inochi-bridge`: `build`, `inspect`, `pose`, `simulate`, `dump`, `golden` on the pinned official SDK |
| `factory/native/patches` | diff | 16 SDK bug-fix patches (ADR-0007, 0009-0012) and dependency patches in `deps/` (ADR-0008) |
| `lib/` | TS | Original 2023 three.js INP1 loader, unchanged |

## Independence of concerns (requirement 6)

- **Artwork**: IR layers reference PNGs by path and sha256. Nothing downstream
  edits pixels. Any image-generation provider only needs to produce PNGs and an IR.
- **Geometry**: produced in `plan/from-ir.ts` (quads for now). Future mesh
  generation replaces that function and leaves the format alone.
- **Rigging**: `src/rig/generate.ts` derives groups, pivots and parameters
  from layer roles (ADR-0008); the plan carries them as SDK objects to build.
  Deformers and physics come in later plan versions.
- **Serialization**: entirely in the SDK, plus TEX_SECT in `compiler.d`.

## Determinism

Same IR and PNGs give byte-identical `.inp2`, plan, report and runtime summary
(tested across output directories). Reports carry no timestamps or absolute
paths. Node GUIDs come from the SDK's seeded generator in construction order.

## Exit codes

`0` loads in the unmodified pinned SDK, `3` loads only in the patched pinned
SDK (currently always), `1` a stage failed, `64` usage.
