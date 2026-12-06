# Inochi Factory: repository assessment and roadmap

Status: 2026-12-06, at commit `4d8a052` on `factory/step-1-inp2-container`
(factory 0.6.0). This replaces earlier informal plans. It is checked against
the code, not against conversation history; every "done" claim below points to
a test that exercises it in the official runtime.

**Final goal.** Input: a saved anime character description plus visual
references. Output: a professionally rigged, animated INP2 puppet, produced
entirely by code and CLI tools, validated in the official Inochi2D runtime,
inspectable in a Three.js viewer, and covered by Playwright visual and
functional tests.

---

## 1. Repository assessment

### 1.1 What exists (verified in code and tests)

| Area | Implementation | Evidence |
|---|---|---|
| INP2 writing | The official SDK writes every file (`Puppet.serialize` + `writeINP`) through a headless D bridge (`factory/native/source/compiler.d`). No custom serializer. | ADR-0005, `test/native/official-sdk.test.ts` |
| INP2 reading/validation | Strict TS decoder (`src/inp2/decode.ts`, CRC-checked) plus official `Puppet.fromStream` load, re-serialize and canonical diff (lossless; the allowed-loss list is empty). | `verify-stream`, `runtime-load` stages; `inp2-decode.test.ts` |
| SDK pin | Inochi2D/inochi2d@38977d2 (2026-06-23), LDC 1.43.0, deps pinned by commit + sha256, 12 SDK patches + 1 nulib patch. | ADR-0007, `native/pins.env`, `native/patches/` |
| Character IR 0.1.0 | Pre-layered PNGs with a coarse role per layer (`body, head, face, eye, eyebrow, mouth, nose, hair, clothing, accessory, other`) and a placement. | `schemas/character-ir/0.1.0.schema.json` |
| Puppet plan 0.3.0 | Node tree (Node, Part, SimplePhysics, MeshDeformer), meshes, textures, parameters, value + deform bindings. Validated in TS before the SDK sees it. | `schemas/puppet-plan/0.3.0.schema.json`, `src/plan/validate.ts` |
| Meshes | Regular grid per layer bounding box (`src/rig/mesh.ts`, 32 px cells, ≤8×8). | `plan.test.ts` |
| Generated rig | Body group (hips pivot), head group (neck pivot), Head Angle 2D (head translation, feature parallax, face bulge), Body Angle (rotation), Breath (deform), Hair Sway (deform). | ADR-0008, `generated-rig.test.ts` |
| Physics | SimplePhysics pendulum per hair layer driving Hair Sway; `physics-check` stage proves swing and settle in the runtime. | ADR-0009 |
| Deformers | MeshDeformer in the plan; warps its child Part by barycentric weights in the runtime. Not yet used by the generated rig. | ADR-0010, `deformers.test.ts` |
| Pipeline/CLI | `factory compile <ir>`: read-ir, validate-ir, load-artwork, build-plan, native-build, verify-stream, runtime-load, pose-check, physics-check, upstream-check, with a JSON build report. Exit 3 = loads only in the patched pinned SDK. | `src/pipeline/compile.ts`, `src/cli.ts` |
| Tests/CI | 115 tests (unit + native); GitHub Actions builds the SDK and compiles both fixture characters. | `.github/workflows/factory.yml` |
| Fixtures | `minimal` (2 layers) and `chibi` (10 programmatic layers). These are placeholders for testing infrastructure only. | `scripts/make-fixtures.ts` |

### 1.2 Partial

| Area | What is missing |
|---|---|
| Rig quality | Head turn is translation + parallax + one bulge deform; no perspective warp, no deformer hierarchy, no facial features. This is a test rig, not a professional one. |
| Meshes | Grid quads cover transparent pixels and ignore contours; no density control near features that deform. |
| Physics | One pendulum per hair layer; no chains, no clothing/accessory physics, no tuning by size. |
| Deformers | MeshDeformer works; LatticeDeformer untested (writes `subdivisions`, reader also expects `size`). |
| Viewer | `lib/` is a 2023 Three.js runtime for the old INX format (asserts `TRNSRTS\0`); it cannot read INP2. A WASM build of the SDK fails (see threejs-feasibility.md). |

### 1.3 Missing

Character image generation; visual analysis; decomposition into drawable
parts and inpainting of hidden areas; anatomy-level IR (left/right eyes, eye
white/iris/lashes/lids, mouth interior, landmarks); facial rig (blink, gaze,
brows, mouth open/form, expressions); masks; animations (none generated, and
the pinned SDK cannot load them, see 1.5); Three.js viewer for INP2;
Playwright tests; an end-to-end `make` command from a description; a
regression corpus of real characters.

### 1.4 Architecture weaknesses

1. **"Official runtime" means a patched dev snapshot.** INP2 is unreleased.
   The released Inochi Session/Creator (0.8) read INX, not INP2, and no
   unmodified SDK build loads our files. Our compatibility target is the
   pinned SDK plus 12 documented patches, and each pin bump must be re-proven.
2. **The IR is too coarse for facial rigging.** One `eye` role cannot express
   left/right, iris vs white, lids, or the closed-eye shape needed for blink.
3. **Rig generator is a single module** (`src/rig/generate.ts`) mixing
   grouping, parameters, physics and constants. It needs to split into
   independent rig modules (body, head, face, physics) before it grows.
4. **No renderer in the loop.** All checks read vertices; nothing verifies
   pixels, draw order, masks or blend modes. Visual errors are invisible.
5. **Bridge CLI per call.** Each pose/simulate spawns a process and reloads
   the puppet. Fine for tests, too slow for a live viewer.
6. **Grid meshes** waste vertices and deform transparent areas.

### 1.5 Dependencies, API limits, undocumented assumptions, blockers

| Item | Kind | Detail |
|---|---|---|
| Animations do not load at the pin | SDK defect (found by reading `puppet.d`) | `onDeserialize` tests `"animation" in object` but the writer uses `"animations"`, so saved animations are dropped silently. Needs a patch; covered by milestone A1. |
| Animations have no names | Format limit | `Animation` serializes no `name` at 38977d2 (the field comment says "named animations"). Names must live elsewhere (puppet properties or a sidecar) or be lost. Decided in A1. |
| Bones unusable | SDK limit | `Bone` is abstract and its targets/weights are not serialized. Body rigs must use deformers + parameters (the standard Inochi2D/Live2D approach), not bones. |
| LatticeDeformer | Unfinished at the pin | No weights, no child deformation, size not saved (ADR-0013). MeshDeformer is used instead. |
| WASM build | Toolchain | LDC 1.43 + nurt + wasm exception model fails. The viewer starts with a native-runtime-backed path (B1/B2), WASM later (B5). |
| Hand-built TEX_SECT | Undocumented | No official texture serializer at the pin; verified by our decoder and runtime load. |
| Coordinates | Inferred from source | y-down, canvas centre origin, zsort order: confirmed only when the renderer exists (B3). |
| Image generation | External service | Needs a backend (AI Horde is reachable from this environment; others need keys or a GPU). Outputs are not bit-reproducible across workers, so determinism comes from caching generated images with provenance (H1). |
| Segmentation / vision | Models | Part decomposition needs segmentation and inpainting models (ONNX or a service). Choice and licences recorded in H-milestone ADRs. |
| Upstream policy | Process | Inochi2D's CLAUDE.md/AGENTS.md ask AI agents not to contribute; we only read and build locally. Reporting defects upstream is the operator's decision. |

---

## 2. Principles for every milestone

- Each milestone is merged only with automated tests that run the **official
  runtime** (bridge) and, from phase B on, the **renderer** (Playwright).
- Every SDK feature gets a round-trip + runtime-behaviour test before the
  generator uses it.
- Generation stages are deterministic given their inputs; anything
  nondeterministic (image models) is cached with provenance and replayed.
- Each stage has its own versioned schema; modules talk only through them
  (description → references → layered IR → plan → INP2).
- Quality limitations are written in the milestone's ADR, never hidden.
- Placeholder fixtures test infrastructure; the regression corpus (I2) holds
  real generated characters.

---

## 3. Roadmap

Order: runtime capabilities the rig needs (A), then eyes on the output (B),
then the anatomy that a real rig needs (C), meshes (D), rig (E), physics (F),
animation (G), generation and decomposition (H), end to end (I). Phases B and
H can run in parallel with C–G once A is done.

### Phase A. Runtime capabilities at the pin

**A1. Animations: save, load, play** *(done, ADR-0011; the player itself is dead code at the pin, so the bridge mirrors `AnimationPlayback.render`)*
- Deliverables: plan `animations` (lanes per parameter axis, keyframes,
  interpolation, timestep, length, lead-in/out, additive/weight); bridge builds
  them; SDK patch 0013 (load key); `animate` bridge command that plays an
  animation with the SDK's player and reports parameter values and part
  centroids per frame; `animation-check` stage.
- Files: `native/patches/0013-*.patch`, `native/source/compiler.d`,
  `schemas/puppet-plan/0.4.0.schema.json`, `src/plan/{types,validate}.ts`,
  `src/native/bridge.ts`, `src/pipeline/compile.ts`,
  `test/native/animations.test.ts`, ADR-0011.
- Approach: construct `Animation`/`AnimationLane` in code, link lanes by
  parameter; read `player.d` to drive playback headlessly.
- Depends on: none.
- Tests: lossless round trip with an animation; pristine SDK drops it (proves
  the patch is needed); played values equal keyframes at keyframes and the
  interpolation formula between them; loop wraps; bad lanes rejected.
- Done when: an animation survives write/load and moves parts in the runtime.

**A2. Masks** *(done, ADR-0012; also found and patched three draw-path defects and added the `draw-check` stage)* — plan `masks` on Part (source, mode mask/dodge); round trip;
draw list shows mask commands. Needed for iris-inside-eye-white. Tests:
round trip, DrawList contains define-mask/masked-draw for the masked part.
Done when a masked part loads and its draw commands are correct.

**A3. LatticeDeformer evaluation** *(done, ADR-0013: a stub at the pin, so MeshDeformer is used)* — round trip and warp tests like A-0010;
patch if lossy; ADR decides MeshDeformer vs Lattice for body/face warps.

**A4. Bridge server mode** *(done, ADR-0014; `frame` also returns the full DrawList, so B1 is done too)* — `inochi-bridge serve` reads JSON commands on
stdin (load, set params, update, drawlist, play) and keeps the puppet
resident. Files: `native/source/server.d`, `src/native/session.ts`. Tests:
same results as one-shot commands; 1000 updates under a time budget.
Needed by the viewer and by fast QA.

### Phase B. Viewer and visual tests

**B1. DrawList export** *(done: `draw` in A2, full vertices/UVs/indices/texture slots in the A4 session `frame`; texture pixels come from TEX_SECT via the TS decoder)* — bridge command returning the official DrawList for a
frame: vertices (pos+uv), indices, commands (texture, blend, mask state,
ranges) and texture pixels. Tests: counts match parts; UVs within [0,1];
command order = zsort order.

**B2. Three.js viewer** *(done, ADR-0015: `factory view <file.inp2>`; served by a local Node server, not WebSocket)* — `factory/viewer/` (Vite + Three.js): draws the
DrawList with one BufferGeometry, blend modes, stencil masks; parameter
sliders and animation playback driven through the A4 server over WebSocket.
The geometry always comes from the official runtime; the viewer only draws.

**B3. Playwright visual + functional tests** *(done for the fixtures, ADR-0015; golden screenshots of posed frames still to add)* — screenshot goldens per
character × (rest, parameter extremes, animation frames), pixel-diff
thresholds; functional checks (slider changes pixels in the expected region,
animation plays, physics settles). Also verifies the coordinate assumptions
(risk 6) by comparing a rest render with the source composite.
- Done when: CI runs Playwright headless Chromium against both fixtures and
  fails on a visual regression.

**B4. Composite check stage** *(composite check done as a viewer test, max difference 4/255; a pipeline stage that runs it on every build remains)* — `render-check`: rest-pose render must match
the IR's flattened artwork (per-pixel tolerance). Catches wrong zsort, flips,
UV errors.

**B5. WASM SDK (stretch)** — reproduce upstream's wasm toolchain so the viewer
runs without the native server. Same Playwright suite must pass on both.

### Phase C. Anatomy-level IR and analysis

**C1. IR 0.2.0** *(done, ADR-0016)* — fine roles with sides (`eye-white.l`, `iris.l`,
`upper-lash.l`, `eye-closed.l`, `mouth-interior`, `mouth-closed`,
`hair-front`, `hair-side.l`, `hair-back`, `neck`, `torso`, `arm-upper.l`…),
landmarks (eye centres/corners, mouth corners, nose tip, chin, neck base,
shoulders, hips), optional depth hint per layer. 0.1 → 0.2 migration.
Tests: schema, migration, landmark sanity (inside canvas, eyes above mouth…).

**C2. Deterministic layer analysis** — alpha bounding boxes, contours, area,
centroid, principal axis; landmark estimation from layers when absent.
Files: `src/analysis/`. Tests on synthetic shapes with known answers.

**C3. Realistic placeholder fixture** *(done: `face`, 20 layers with sides and landmarks; closed-eye and mouth-interior layers wait for E4/E5)* — a hand-made programmatic face with the
C1 parts (for infrastructure tests only).

### Phase D. Meshes

**D1. Contour meshes** — trace alpha contour, simplify (Douglas–Peucker),
constrained Delaunay with interior Steiner points, UVs from placement.
Tests: covers ≥99.5% of opaque pixels, ≤N% transparent area, min angle,
vertex budget, determinism. Rendering unchanged at rest (B4).

**D2. Deformation-aware density** — extra vertices along lids, mouth line,
hair tips; mesh quality metrics in the build report.

### Phase E. Rig

**E1. Rig module split** — `src/rig/{body,head,face,physics,params}.ts`
behind one `RigContext`; no behaviour change (goldens identical).

**E2. Deformer hierarchy** — body warp → neck → head warp → face warp, using
the A3 decision; parameters bind to warps, not parts.

**E3. Head angle with perspective** — Head X/Y warp the face deformer as a
rotating surface (compress the far side, shift features by depth hint).
Tests: monotonic feature shift, no fold-overs (triangle orientation preserved
across the parameter range), symmetric response for ± values.

**E4. Eyes** — blink (lid deform to closed shape or swap to `eye-closed`
layer with opacity), gaze (iris translation clipped by eye-white mask), eye
smile. Tests: at blink=1 the iris is hidden (render), lids meet, no
fold-overs.

**E5. Brows and mouth** — brow height/angle; mouth open (interior revealed),
mouth form (smile/frown) by deform. Tests per parameter extreme.

**E6. Body** — body angle X/Y/Z via torso warp, shoulders, breath; arms if
separated. Tests: no tearing between neck and torso (shared edge distance).

**E7. Parameter naming and tracking compatibility** — standard names and
ranges compatible with Inochi Session tracking bindings; documented mapping.

### Phase F. Physics

**F1. Hair chains** — pendulum per hair strand group (front/side/back), length
and damping from size, deform with falloff along the strand.
**F2. Secondary motion** — clothing hems, accessories, chest/breath coupling.
Tests: swing-and-settle per driver, no NaN, bounded amplitude, no
self-intersection beyond threshold in rendered frames.

### Phase G. Animation generation

**G1. Idle** — breathing loop, subtle body sway, seamless loop (first = last
frame values, continuous derivative). **G2. Blink** — seeded random
intervals, additive. **G3. Expressions** — happy, sad, angry, surprised as
parameter poses and short clips. **G4. Body movement** — nod, tilt, wave if
arms exist. Tests: runtime playback through A1, loop continuity, parameter
ranges respected, Playwright frames match goldens.

### Phase H. Generation and decomposition

**H1. Description + references schema and generator adapter** — input schema
(description text, style, palette, reference images); `ImageGenerator`
interface; first backend AI Horde; content-addressed cache with prompt,
seed, model and worker provenance so reruns are deterministic.
**H2. Rig-ready character sheet** — front view, neutral expression, arms
away from body, plus closed-eye and open-mouth variants via img2img/inpaint
with the same seed. QA: variant alignment (only the target region differs).
**H3. Segmentation** — part masks from the sheet (anime face/body parsing
model or vision model + mask refinement); output IR 0.2 layers and landmarks.
QA: masks partition the character, recomposite equals the sheet.
**H4. Hidden-area completion** — inpaint occluded regions (face under bangs,
hair behind head, neck under chin, mouth interior). QA: completed layers
recomposite exactly at rest; extensions only outside visible pixels.
**H5. Vision QA** — automated checks that each part is what its role says
(classifier or vision model), with a report.

### Phase I. End to end

**I1. `factory make <description>`** — description → sheet → layers → IR →
rig → physics → animations → INP2 → runtime checks → Playwright report.
**I2. Regression corpus** — saved inputs and cached generations for several
characters; CI replays from cache and compares plans, runtime metrics and
screenshots. **I3. Quality report** — per character HTML report (renders,
parameter sweeps, animation strips, metrics, known limitations).

---

## 4. Decision points for the operator

1. Image generation backend for H (AI Horde is free and reachable but slow
   and not bit-reproducible; a paid API or a local GPU model is faster and
   steadier). Not needed until phase H.
2. Whether to also emit an INX (0.8) file so the released Inochi Session can
   open the characters, since INP2 is unreleased.
