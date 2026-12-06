# 0010. Deformer nodes: MeshDeformer in the plan, patch 0012

Status: Accepted (2026-12-06).

## Context

The plan asks for deformers. At the pin (38977d2, ADR-0007) the SDK has two
deformer nodes: `MeshDeformer` (serialized with TypeId `MeshGroup`), which
warps every descendant by the barycentric offset of the deformer triangle each
vertex falls in, and `LatticeDeformer`. A deformer lets one deform binding
bend several parts together, which per-part deforms cannot do without seams.

## Decision

1. **Plan 0.3.0** adds a `MeshDeformer` node type: a translation and a mesh
   (`vertices`, `indices`; no UVs or textures). Deform bindings may target a
   `Part` or a `MeshDeformer`; validation checks the vertex count against the
   target's mesh and that every index is in range.
2. The bridge constructs the node in code and sets its mesh with
   `Mesh.fromMeshData`. Its constructor is not `@nogc`, so it is built with
   placement `new` into `nu_mallocT` memory (the pristine build compiles the
   same bridge).
3. **Patch 0012**: the constructor used by code left the deformer's
   `base_`/`deformed_` meshes null (only the deserializer allocated them), so
   the first update crashed. The constructor now allocates them.
4. Structure checks compare the plan type with the serialized TypeId
   (`MeshDeformer` → `MeshGroup`).
5. `LatticeDeformer` is not used yet: it writes `subdivisions` but its reader
   also expects `size`, so it needs its own round-trip test first.

## Consequences

- `test/native/deformers.test.ts` proves a deformer with a deform binding
  round-trips losslessly and warps its child Part by the expected barycentric
  amounts at and between keypoints.
- The generated rig does not use a deformer yet; moving the head bulge onto a
  head-wide deformer is the next rig step.
- 12 SDK patches plus 1 nulib patch.
