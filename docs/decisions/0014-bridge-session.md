# 0014. A resident bridge session for the viewer and frame-heavy QA

Status: Accepted (2026-12-06).

## Context

The one-shot bridge commands (`pose`, `simulate`, `animate`, `draw`) load
the puppet on every call. That is fine for build checks, but a viewer needs
a new frame every 16 ms while parameters change, physics runs and
animations play. The official SDK does not build for WebAssembly with our
toolchain yet (threejs-feasibility.md, roadmap B5).

## Decision

- **`inochi-bridge serve`** keeps one puppet loaded in the patched official
  runtime and answers JSON-lines requests: `load`, `set`, `animate`,
  `update`, `reset`, `frame` and `quit`. Requests are parsed with the SDK's
  own JSON reader.
- **`frame` returns the official DrawList**, ready to upload to a GPU:
  - interleaved puppet-space vertices (x, y, u, v) and indices;
  - commands in draw order, each with its Part, draw state, mask mode,
    blend mode, base vertex, index range and texture slots.

  Indices are relative to the base vertex, because the SDK sets
  `useBaseVertex`.
- `animate` pushes lanes exactly as `AnimationPlayback.render` does
  (ADR-0011). The client owns the clock and the looping.
- `src/native/session.ts` (`BridgeSession`) is the TypeScript client.
- The viewer will draw this draw list with Three.js: geometry, deformation,
  physics and animation always come from the official runtime, and the
  viewer only rasterizes. A WASM build would replace the process, not the
  protocol.

## Consequences

- `test/native/session.test.ts` proves the session matches the one-shot
  commands: geometry against `pose`, draw lists against `draw`, and 45
  frames of animation with physics against `animate`. It also checks that
  errors leave the session usable and that 600 frames with physics take
  under 3 s (about 0.6 s measured).
- A browser viewer needs a small local server (Node) between the page and
  the bridge. It is built in roadmap B2.
