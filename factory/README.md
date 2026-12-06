# Inochi Factory

A code-only pipeline that turns a character specification into a native
**Inochi2D INP2** puppet. No graphical editors are used at any stage.

**Current milestone: headless compiler foundation (Task 001).** A versioned
character IR (layered PNG artwork) becomes a puppet plan. The **official
Inochi2D SDK** then constructs the puppet, serializes it and writes it as INP2.
The official runtime loads it back, and the pipeline checks the result. The
rig is generated from layer roles (ADR-0008): grid meshes, a body group
pivoting at the hips and a head group at the neck, and parameters
(Head Angle, Body Angle, Breath, and a physics-driven Hair Sway), plus a
looping Idle animation (ADR-0011). Draw-check, pose-check, physics-check and
animation-check stages prove that the runtime draws every part once, back to
front, with its masks (ADR-0012), in the official runtime that each parameter
moves exactly the parts it should, that hair swings and settles, and that
each animation hits its keyframes and loops cleanly.

Docs: [architecture](../docs/factory/architecture.md) ·
[INP2 investigation](../docs/factory/inp2-investigation.md) ·
[native build](../docs/factory/native-build.md) ·
[Roadmap](../docs/factory/roadmap.md) ·
[Three.js feasibility](../docs/factory/threejs-feasibility.md) ·
[risks](../docs/factory/risks.md) ·
[decisions](../docs/decisions/README.md)

## Pinned

| | |
|---|---|
| Format | INP2 only (`TRNSRTS2`). INP1 input is refused by the TS decoder |
| SDK | Inochi2D/inochi2d@`38977d2` (0.9 dev; last commit with a complete parameter system) + 16 local bug-fix patches (and 1 in nulib) |
| Compiler | LDC 1.43.0 (sha256-pinned), all D dependencies pinned by commit |

## Use

```sh
cd factory
npm ci
npm test                  # unit tests, no native toolchain needed
npm run native:build      # builds the official SDK bridge (Linux x86_64, ~15 s after downloads)
npm run test:native       # serialization + loading tests on the official SDK
npm run test:viewer       # Three.js viewer in headless Chromium (Playwright)

npx tsx src/cli.ts compile test/fixtures/characters/chibi/character.json --out out
npx tsx src/cli.ts view out/chibi.inp2     # viewer on http://127.0.0.1:<port>/
```

The viewer draws what the official runtime computes for each frame (ADR-0015):
parameter sliders, animation playback and physics all run in the SDK.

Outputs in `out/`: `<id>.inp2`, `<id>.plan.json`, `<id>.textures/`,
`<id>.build-report.json`, `<id>.runtime-load.json`, or `<id>.diagnostics.json`
when a stage fails.

Exit codes: `0` loads in the unmodified pinned SDK; `3` loads only in the
patched pinned SDK (currently always, see
[ADR-0006](../docs/decisions/0006-pinned-sdk-defects-and-patches.md)); `1` a
stage failed; `64` usage.

## Stages

`read-ir → validate-ir → load-artwork → build-plan → native-build → verify-stream → runtime-load → draw-check → pose-check → physics-check → animation-check → upstream-check`

| Stage | Checks |
|---|---|
| validate-ir | JSON Schema 0.2.0 (0.1.0 validated and migrated, ADR-0016), unique layer ids, sides of paired roles, landmark order; unknown versions refused |
| load-artwork | file inside the IR folder, sha256 matches, valid PNG, fits the canvas |
| build-plan | plan matches schema 0.5.0, indices/parents/textures/masks/animation lanes in range |
| native-build | official SDK constructs, `Puppet.serialize`, `writeINP` |
| verify-stream | strict TS decoder accepts it; root is `INP_SECT`,`TEX_SECT`; TEX_SECT holds exactly the input PNGs |
| runtime-load | official `Puppet.fromStream` (patched): node tree, names, types, transforms, zsort, meshes, texture sizes match the plan; re-serialized payload equals the written one (lossless) |
| draw-check | official `Puppet.draw`: every part drawn once, back to front, with its masks (ADR-0012) |
| pose-check | each parameter at its extremes moves exactly the parts it is bound to (ADR-0008) |
| physics-check | each physics driver swings when its anchor moves, and settles (ADR-0009) |
| animation-check | each animation hits its keyframes, stays in range, moves the puppet and loops without a seam (ADR-0011) |
| upstream-check | what the unpatched SDK does (recorded, not fatal) |
