# Inochi Factory: handoff

Written 2026-12-06 (UTC) at commit `b4ee495`. Branch:
`factory/step-1-inp2-container`, open as
[PR 1](https://github.com/str3aml1n3/inochi2d-ts/pull/1) on str3aml1n3/inochi2d-ts.
Factory version 0.11.0. CI is green on every push, including Playwright.

Read this first, then `docs/factory/roadmap.md` (the milestones, with what is
done marked inline) and `docs/decisions/` (ADRs 0001–0016).

## Goal

The input is a saved anime character description plus visual references.
The output is a professionally rigged, animated INP2 puppet, generated
entirely by code, validated in the official Inochi2D runtime, viewable in a
Three.js viewer and covered by Playwright tests.

The person's working rules:
- Small milestones. Each one is tested, reported, then continued without
  waiting.
- No editor interaction at any stage.
- Reuse official SDK code. There is no custom INP2 serializer.
- Never fake compatibility.
- Record every design decision in an ADR.

## Architecture (one line per piece)

- `factory/src/ir`: Character IR **0.2.0**, with anatomy roles, sides, depth
  and landmarks. 0.1.0 is validated and migrated on read (ADR-0016).
- `factory/src/rig/generate.ts`: IR → puppet plan **0.5.0**. It builds the
  body and head groups, grid meshes, the parameters (Head Angle 2D, Body
  Angle, Breath, Hair Sway), a hair pendulum per hair layer, depth-driven
  parallax, and an Idle loop animation.
- `factory/native/`: the D bridge on the **official SDK**, pinned at
  Inochi2D/inochi2d@38977d2 with LDC 1.43.0.
  - It carries **16 SDK patches plus 1 nulib patch** (`native/patches/`).
  - Commands:
    - `build`, `inspect`, `dump`;
    - `pose`, `simulate`, `animate`, `draw`;
    - `serve`, a resident puppet that returns the full DrawList as JSON
      lines.
- `factory/src/pipeline/compile.ts`: the pipeline stages, in order:
  1. read-ir
  2. validate-ir
  3. load-artwork
  4. build-plan
  5. native-build
  6. verify-stream
  7. runtime-load
  8. draw-check
  9. pose-check
  10. physics-check
  11. animation-check
  12. upstream-check

  CLI exit code 3 means the file loads only in the patched SDK. That is
  expected.
- `factory/src/native/session.ts`: a client for `serve` (ADR-0014).
- `factory/src/viewer/server.ts` and `factory/viewer/`: a Three.js viewer
  that only rasterizes the official DrawList, with stencil masks
  (ADR-0015). Run it with `npx tsx src/cli.ts view out/chibi.inp2`.

## Build and test (Linux x86_64)

```sh
cd factory && npm ci
npm run native:build        # = bash native/build.sh --install-ldc (plain build.sh fails: "ldc2 not found")
npm test                    # unit (80)
npm run test:native         # official SDK (83)
npm run test:viewer         # Playwright, headless Chromium (8); Playwright 1.63.0, three 0.187.0
npx tsx src/cli.ts compile test/fixtures/characters/face/character.json --out out   # exit 3
npx tsx scripts/make-fixtures.ts   # regenerates fixtures (a unit test checks they match)
```

These were all passing at handoff: 171 tests in total.

Cloud sessions:
- code.dlang.org is blocked. `build.sh` fetches the deps from GitHub by
  commit into a private DUB_HOME.
- Don't run `playwright install` locally. The browsers are already in
  `/opt/pw-browsers`.

## Fixtures (placeholder art, infrastructure only)

- `minimal`: 2 layers, IR 0.1.0.
- `chibi`: 10 layers, IR 0.1.0.
- `face`: 20 layers, IR 0.2.0, with sides and landmarks.

## SDK facts learned (important, not obvious)

- **Bones** are abstract and their weights are never serialized. Rigs must
  use MeshDeformer and parameters.
- **LatticeDeformer** is an unfinished stub (ADR-0013).
- **MeshDeformer** serializes with the TypeId `MeshGroup`.
- **Animations** have no name in the file, so they are identified by index.
  The SDK's AnimationPlayer is dead code, so the bridge mirrors
  `AnimationPlayback.render`. Merge modes have no effect. A keyframe placed
  at `length` is the loop seam.
- **Masks and animations** have no code API. The bridge serializes them
  with the SDK's own struct serializers and injects them where
  `Puppet.onSerialize` and `Part.onSerialize` write them.
- **Node zsort** defaults to NaN, so the bridge writes 0. Patch 0016 makes
  higher zsort draw first.
- **Draw slots** went stale on the first frame; patch 0015 fixes it.
- **Upstream** Inochi2D asks AI agents not to contribute. We only read and
  build locally. Reporting the defects upstream is the person's call.

## Open decisions for the person

1. **Image-generation backend** for phase H. A decision card is posted in
   the thread. The recommendation is AI Horde with a content-addressed cache.
   Not answered yet.
2. **Exporting INX (0.8) as well**, so the released Inochi Session can open
   the characters. Not asked on a card yet.

## Next steps, in order (from the roadmap)

1. **C2 deterministic layer analysis:** alpha bounding boxes, contours,
   centroids, and landmark estimation when the IR has none
   (`src/analysis/`).
2. **D1 contour meshes:** alpha contour, simplification, constrained
   Delaunay, replacing the grid meshes. Test with the coverage and
   triangle-quality metrics, plus the viewer composite check.
3. **E1–E6 rig:**
   - E1: split `generate.ts` into body, head, face and physics modules,
     with no change in behaviour.
   - E2: a MeshDeformer warp hierarchy.
   - E3: a perspective head turn.
   - E4: eyes (blink, gaze with the iris masked by the eye white, and
     hidden-at-rest `eye-closed`).
   - E5: brows and mouth (`mouth-interior`).
   - E6: body angle.
4. **F physics chains, then G animations:** blink, expressions, body
   movement.
5. **H generation and decomposition, then I end-to-end `factory make`:**
   the regression corpus and quality report.
6. **Small gaps:**
   - golden screenshots for posed frames (B3);
   - a `render-check` pipeline stage (B4);
   - the viewer does not yet draw non-normal blend modes or screen tint;
   - npm audit flags vitest 4.0.18 (dev only).

## Conventions

- Commit trailers: `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`
  plus a `Claude-Session:` URL.
- Push with `git -c push.negotiate=true push`.
- GitHub access is `gh api` REST only.
- Keep the PR description current, including test counts and the patch
  count.
- New SDK patches go in `factory/native/patches/00NN-*.patch`, made with
  `git diff --no-index` against the pinned tree with paths `a/source/...`.
  Note them in an ADR and in risks.md.
- Do not work on the dating game repository in this project.
