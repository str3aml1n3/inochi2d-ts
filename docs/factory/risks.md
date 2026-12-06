# Remaining technical risks

Ordered by impact on the plan. Updated 2026-12-06.

| # | Risk | Impact | Likelihood | Mitigation / next step |
|---|---|---|---|---|
| 1 | **INP2 is unreleased.** The format and 0.9 object model live on upstream `main` and are mid-refactor (parameter serde unfinished, key mismatches). | Puppets made now may not load in a future 0.9 release without regeneration. | High | Pin (ADR-0005). Inputs are saved, so outputs can be regenerated. Golden-byte and round-trip tests flag format drift on each pin bump. |
| 2 | **No unmodified SDK build loads our files fully** (reader + serializer defects, ADR-0006). | Third-party tools on the pinned commit, or on `main`, see an empty puppet. | Certain today | 3 local patches. Upstream reports are the operator's decision (upstream asks AI agents not to contribute). |
| 3 | **Upstream `main` doesn't compile**; pin is 9cd0be6, ~2 months behind. | Can't use newer SDK work until `main` builds. | High | Re-check on each pin bump; `build.sh` makes trying a new commit a one-line change. |
| 4 | **Parameters can't round-trip** at the pin (no `type`, guid/uuid mismatch, bindings commented out; load crashes). | Blocks facial rig, hair/body deformation and physics drivers: most of the definition of done. | Certain at this pin | Wait for upstream, or a decision to patch parameter serde (larger patch, new ADR). This is the main blocker for the next milestone. |
| 5 | **Physics settings and node GUIDs are lost on load** (defects 5–6). | Gravity/pixels-per-meter reset to 0; GUID-based references (bindings, masks) may break. | Certain at this pin | Tracked in the round-trip allow-list; any new loss fails the build. |
| 6 | **Coordinate conventions unverified visually** (y-down, origin at canvas centre, zsort order). | Layers could appear flipped or misordered. | Medium | Confirmed from SDK source (`sortNodes`), not by rendering. Verify once a renderer exists (viewer milestone). |
| 7 | **WebAssembly build not reproduced** (nurt + LDC 1.43 exception-model error). | No faithful browser viewer → no Playwright visual QA. | Medium | Reproduce upstream's wasm toolchain; fallback in threejs-feasibility.md. |
| 8 | **Toolchain sensitivity**: LDC 1.41 crashes on the SDK; numem's `nu_alignup` behaviour defines INP2 padding. | A toolchain or dependency bump can break builds or silently change bytes. | Medium | LDC and every dependency pinned by version/commit + sha256; golden-byte tests. |
| 9 | **Hand-built TEX_SECT** (no official texture serializer). | If upstream changes the texture entry shape, our files lose textures. | Low–medium | `verify-stream` checks TEX_SECT bytes; runtime-load checks texture dimensions; replace with official code once `toStream` exists. |
| 10 | **Determinism relies on the SDK's seeded GUID generator** and construction order. | A change upstream could make outputs differ run to run. | Low | Reproducibility test across directories. |
| 11 | **Only Linux x86_64 tested** for the native build. | Contributors on macOS/Windows must install LDC 1.43 manually. | Medium | Documented in native-build.md. CI runs on Linux. |
| 12 | **Creator code is not reusable as is** (0.8 API, GUI-coupled). | Auto-mesh, deformation and parameter authoring have to be (re)written for headless use. | Certain | Port algorithms individually (inp2-investigation.md §4). |
