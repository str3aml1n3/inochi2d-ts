# 0015. Three.js viewer on the official draw list, tested with Playwright

Status: Accepted (2026-12-06).

## Context

The plan asks for a Three.js browser viewer and automated Playwright visual
and functional tests. The engineering rules forbid faking compatibility: what
the viewer shows must be what the official runtime produces. The SDK does not
build for WebAssembly with our toolchain yet (threejs-feasibility.md), and
the repository's older `lib/` Three.js runtime reads only the old INX format.

## Decision

1. **The viewer only rasterizes.** `factory/viewer/viewer.js` draws the
   DrawList that the patched official runtime returns for each frame through
   the bridge session (ADR-0014). It never deforms, animates or simulates
   anything itself. Each draw command becomes one Three.js mesh, drawn in
   command order:
   - Puppet space is y-down, so y is negated for Three.js.
   - Textures are the file's own TEX_SECT PNGs, read with the strict TS
     decoder. `flipY` is off, because Inochi2D UV (0,0) is the image's
     top-left.
   - Tint and opacity come from the command's PartVars.
2. **Masks use the stencil buffer, with Inochi2D 0.8 semantics.**
   - A mask group starts by clearing the stencil to 0 if any source is in
     `mask` mode, else to 1.
   - Each `defineMask` writes 1 (`mask`) or 0 (`dodge`) where its source is
     opaque (alpha test 0.5).
   - The masked part is then drawn where the stencil is 1.
3. **The local server** (`src/viewer/server.ts`, `factory view <file.inp2>`)
   serves the page and Three.js 0.187.0 from `node_modules`. It answers
   `/api/frame` from a resident bridge session, binds to 127.0.0.1 only, and
   handles one request at a time.
4. **Test hook:** `window.__viewer` exposes `ready`, `step(request)`,
   `setAuto` and the last frame's summary, so Playwright can drive exact
   frames. `?canvas=WxH&scale=S` pins the camera to the character's artwork
   canvas for pixel comparisons.
5. **Playwright tests** (`test/viewer/viewer.test.ts`, `npm run test:viewer`,
   Playwright 1.63.0 in headless Chromium):
   - **Composite check:** the rest pose matches the IR's layers, flattened
     back to front over white, pixel for pixel. The largest difference
     measured is 4/255. This verifies placement, y direction, draw order,
     UVs and textures at once (roadmap B4, for the fixtures).
   - Head Angle changes the head rows and leaves the body rows untouched.
   - The Idle animation changes the image, and the hair moves through
     physics.
   - The slider and Play controls drive the runtime.
   - Masks clip, and dodge masks cut, at the expected pixels; each is
     compared with the same puppet drawn without masks.
   - There are no page errors.

## Limitations

- Blend modes other than normal, screen tint and emission are not drawn yet.
  The generated rig does not use them.
- The browser needs the local server and the native bridge. A WASM build
  (roadmap B5) would remove that without changing the page.
- There are no golden screenshots yet. The composite check and targeted
  pixel checks are stricter for the fixtures, but posed frames have no
  golden-image regression guard.
