# 0007. Re-pin to the last complete parameter system and patch it locally

Status: Accepted (2026-12-06). Supersedes the pin in 0005 and the patch list in 0006.

## Context

Parameters could not round-trip at 9cd0be6 (0006, defect 7). Every binding
class there and on `main` has been commented out since f5ef389 (2026-07-05,
"Add new dynamic properties subsystem"). Upstream's replacement is unfinished:
uncommenting it gives 14+ compile errors (missing `getInterpolatedKeypoint`,
abstract `ParameterPropertyBinding`, mismatched property APIs).

The operator chose to patch parameters ourselves rather than wait, keeping the
patches local to the pinned build. Three ways were offered; the operator picked
re-pinning to the last complete system.

## Decision

1. **Pin Inochi2D/inochi2d@`38977d213749`** (2026-06-23). It is the last commit
   with a complete parameter and binding system: `Parameter` (1D and 2D, axis
   points, merge mode), `ValueParameterBinding` (any `Node.setProperty` key:
   `transform.t/r/s.*`, `zSort`, Part `opacity`/`tint.*`/...) and
   `DeformationParameterBinding` (per-vertex mesh offsets), all serialized.
   Same dependency commits and LDC 1.43.0 as before. The INP2 format is the
   same: the patched writer reproduces the golden streams from 9cd0be6 byte
   for byte.
2. **Ten local patches** (`factory/native/patches`, 85 changed lines), applied
   only to our build. They fix defects; they add no fields and rename none.
   Every key we read is the key the same SDK writes.
3. The bridge disables nurt (the SDK's replacement D runtime, on by default at
   this commit) from its own `dub.sdl`. The SDK itself is not changed for this.
4. The official sample models were deleted from the SDK repository after this
   commit; `build.sh` fetches them from 9cd0be6 for the load tests.
5. Plan schema **0.2.0** adds `parameters` with bindings. The bridge builds them
   with `Parameter`, `createBinding`, `setValue` and
   `DeformationParameterBinding.update`. The axis points are set directly,
   because `Parameter.insertAxisPoint` overwrites instead of inserting.
6. The round trip is now **lossless**: `KNOWN_ROUNDTRIP_LOSSES` is empty.
   Physics properties, puppet name and node GUIDs survive, and bindings resolve
   their nodes.
7. New bridge command `pose`: load, set parameter values, `update`, and print
   each Part's deformed world-space vertices. The tests assert on those, so they
   prove a parameter moves the puppet, not only that its fields load.

## Defects at 38977d2 and the patches

| # | Where | Effect | Patch |
|---|---|---|---|
| 1, 2 | `inp2/reader.d` | End tags not consumed; bools not decoded (as 0006) | 0001 |
| 3 | `json/reader.d` | `-` is skipped as whitespace, so the plan's negative numbers become positive | 0002 |
| 4 | `format/node.d` | Static arrays map to `undefined` (as 0006) | 0003 |
| 5 | `format/node.d` `tryCoerce` | No boolean case: every bool reads as `false`, and the writer writes `true` as `false` | 0003 |
| 6 | `serde/package.d` | Objects serialized into a nil `DataNode` (as 0006) | 0004 |
| 7 | `serde/deserializers.d` | Undefined `isArray` and wrong member names break the vector deserializer; every vector (translation, scale, tint, mesh points, min/max) loads as zero | 0004 |
| 8 | `puppet.d` `PuppetProperties` | Reads only physics, under other keys than it writes: name, author and physics reset on load | 0005 |
| 9 | `core/guid.d` | `tryGet!string(key)` picks the default-value overload and returns the key itself, so every GUID loads as nil; binding targets are read from the wrong key | 0005 |
| 10 | `param/package.d` | `merge_mode` written as a number, read as a string | 0005 |
| 11 | `param/binding.d` | `clear()` treats freshly grown memory as live slices (crash); `reInterpolate` allocates X/Y swapped (out of bounds when the axes differ in length) | 0006 |
| 12 | `math/deform.d` | Copy constructor copies itself instead of its source, so every copied deformation is empty; serializes into a non-array; deserializes to index `i/2` | 0007 |
| 13 | `core/mesh.d` | `MeshData` copy constructor copies vertices into uvs and indices | 0008 |
| 14 | `math/simd/*.d` | Below 100 vertices the SIMD helpers return without doing anything: small meshes are never transformed or deformed | 0009 |
| 15 | `render/texture.d` | Decodes PNGs without the layout flags the pixel accessor asserts on | 0010 |

Without patches, the pinned SDK crashes loading our puppets (SIGSEGV in
`Node.finalize`: the reader loses the node tree), and the `upstream-check`
stage records that. The CLI still exits `3`.

## Consequences

- Rigging work can start: the plan can carry parameters, value bindings and
  deformation bindings, and tests show they move vertices after loading.
- The pin is now older than 9cd0be6 (June vs October). Nothing between them
  changed the INP2 format, but newer object-model work (the dynamic-properties
  subsystem) is not in our build. Moving forward again means porting these
  patches, and parameters will break until upstream finishes its bindings.
- Some of these defects are still on upstream `main` (the deformation copy
  constructor, the physics key mismatch); others are in code `main` has
  rewritten. Reporting them upstream is the operator's call: the upstream
  repository asks AI agents not to contribute.
- Physics drivers (`SimplePhysics`), animations and other node types are not
  exercised yet and may hide more defects.
