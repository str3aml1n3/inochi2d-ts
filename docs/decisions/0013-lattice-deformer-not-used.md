# 0013. LatticeDeformer is not used at the pin; MeshDeformer is the deformer

Status: Accepted (2026-12-06).

## Context

Roadmap milestone A3 asked whether `LatticeDeformer` or `MeshDeformer`
(ADR-0010) should carry the body and face warps. Reading
`nodes/deformer/latticedeformer.d` at 38977d2 shows that `LatticeDeformer` is
unfinished:

- The weight computation in `rescan` is commented out, and nothing applies
  the lattice to children: there is no `onPostUpdate`, and `deform` only
  forwards to the base class. Moving control points does not warp any part.
- `onSerialize` writes `subdivisions` but not `size`, while `onDeserialize`
  reads both, so the size is lost on save. The size is zero after load, and
  every lattice point collapses to the origin.
- `regenLattice` computes the row as `i / subdivs` in floating point, without
  rounding down, so even the base grid is wrong.

## Decision

- The plan does not offer `LatticeDeformer`. All warps (body, neck, head,
  face) use `MeshDeformer`, which loads, round-trips and warps its children
  by barycentric weights in the runtime (ADR-0010). A regular grid
  MeshDeformer gives the same control a lattice would.
- No patch: finishing the node would mean writing new deformation code in
  the SDK, not fixing a defect.

## Consequences

- Rig milestone E2 builds its deformer hierarchy from grid MeshDeformers.
- If a later pin finishes `LatticeDeformer`, adopting it needs its own
  round-trip and warp tests, like `deformers.test.ts`.
