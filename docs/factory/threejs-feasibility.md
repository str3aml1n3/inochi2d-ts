# Three.js integration feasibility

Question: can a browser viewer built on Three.js display and animate the
factory's INP2 puppets faithfully?

## Options

| Option | What it is | INP2 | Deformation / params / physics | Fidelity | Effort |
|---|---|---|---|---|---|
| A. Existing `inochi2d-ts` (this repo's `lib/`, = upstream 2023) | Three.js re-implementation of the 0.7/0.8 runtime | No (asserts `TRNSRTS\0`) | Parts, masks, PathDeform partial; no parameter evaluation, no physics | Low | Rewrite needed |
| B. Official SDK compiled to WebAssembly + Three.js renderer of its DrawList | SDK `wasm` dub configuration plus official TS binding (`web/inochi2d-ts` in the SDK repo, 2026-07) wrapping the `in_*` C API | Yes (same reader) | Everything the SDK does | Same as native | Medium |
| C. New TS runtime (port of 0.9) | Re-implement node update, deformers, params, physics in TS | Would need a TS reader (start: `factory/src/inp2/decode.ts`) | Must re-implement and keep in sync | Drifts from upstream | High |

## Recommendation: B

The SDK is renderer-agnostic by design: `Puppet.update` + `Puppet.draw` fill a
`DrawList` with interleaved vertex data (`in_vtxdata_t`: position + UV), an
index buffer, mesh allocations and draw commands (texture slots, blend mode,
mask mode, offsets, element counts). A Three.js adapter would:

1. load the WASM SDK and call `in_puppet_load_from_memory`;
2. upload `TextureCache` pixels as `THREE.DataTexture`s;
3. each frame, `in_puppet_update` + `in_puppet_draw`, copy the vertex/index
   buffers into one `THREE.BufferGeometry` (dynamic draw), and map each draw
   command to a geometry group + material (blend mode → Three.js blending;
   masks → stencil state);
4. drive parameters with `in_parameter_set_value`.

This keeps a single implementation of deformation, physics and the format,
which the plan's "prefer official SDK" rule asks for. The official TS binding
already exposes the drawlist functions (`in_drawlist_get_vertex_data`,
`…_index_data`, `…_commands`, `…_allocations`).

## Status of B today

- Not built yet. A first attempt with LDC 1.43.0
  (`dub build --config=wasm --arch=wasm32-unknown-unknown-wasm`) builds the
  SDK library, then LDC aborts while compiling `nurt` for wasm: "LLVM ERROR:
  -exception-model=wasm only allowed with at least one of -wasm-enable-eh or
  -wasm-enable-sjlj". Upstream CI builds wasm with a separately installed SDK
  (`fetch v0.9.0-testing sdk` composite action). Reproducing that toolchain is
  the first step of the viewer milestone.
- The same three bug-fix patches are needed in the WASM build, or the browser
  loads an empty puppet (ADR-0006).
- Playwright can screenshot the viewer for visual QA once it renders.

## Fallback

If WASM proves impractical, option A can be revived as a *preview-only*
renderer for rigid layers (no deformation). That is enough for layout QA, not
for deformation tests.
