# Remaining technical risks

Ordered by impact on the plan. Updated 2026-12-06.

| # | Risk | Impact | Likelihood | Mitigation / next step |
|---|---|---|---|---|
| 1 | **INP2 is unreleased.** The format and 0.9 object model live on upstream `main` and are mid-refactor (parameter serde unfinished, key mismatches). | Puppets made now may not load in a future 0.9 release without regeneration. | High | Pin (ADR-0005). Inputs are saved, so outputs can be regenerated. Golden-byte and round-trip tests flag format drift on each pin bump. |
| 2 | **No unmodified SDK build loads our files** (reader, serializer and runtime defects, ADR-0007). | The unpatched pinned SDK crashes on them; other builds may load them empty. | Certain today | 13 local SDK patches and 1 nulib patch. Upstream reports are the operator's decision (upstream asks AI agents not to contribute). |
| 3 | **Pin is behind upstream on purpose** (38977d2, June 2026): newer commits have no working parameter bindings, and `main` doesn't compile. | Newer SDK work (dynamic properties) is not usable; moving forward means porting 13 patches and losing parameters until upstream finishes bindings. | Certain | Re-check on each pin bump; the test suite shows what a bump breaks. |
| 4 | **Parameters rely on our patches** (resolved for value and deform bindings, ADR-0007). Value/deform bindings, SimplePhysics drivers (ADR-0009) and MeshDeformer (ADR-0010) and animations (ADR-0011) are tested; masks and LatticeDeformer are not yet. | More defects may surface as the rig grows. | Medium | Each new SDK feature gets a pose/round-trip test before the pipeline uses it. |
| 5 | **Round-trip losses** (resolved: lossless since ADR-0007). | A future pin could lose fields again. | Low | The allow-list is empty; any loss fails the build. |
| 6 | **Coordinate conventions unverified visually** (y-down, origin at canvas centre, zsort order). | Layers could appear flipped or misordered. | Medium | Confirmed from SDK source (`sortNodes`), not by rendering. Verify once a renderer exists (viewer milestone). |
| 7 | **WebAssembly build not reproduced** (nurt + LDC 1.43 exception-model error). | No faithful browser viewer → no Playwright visual QA. | Medium | Reproduce upstream's wasm toolchain; fallback in threejs-feasibility.md. |
| 8 | **Toolchain sensitivity**: LDC 1.41 crashes on the SDK; numem's `nu_alignup` behaviour defines INP2 padding. | A toolchain or dependency bump can break builds or silently change bytes. | Medium | LDC and every dependency pinned by version/commit + sha256; golden-byte tests. |
| 9 | **Hand-built TEX_SECT** (no official texture serializer). | If upstream changes the texture entry shape, our files lose textures. | Low–medium | `verify-stream` checks TEX_SECT bytes; runtime-load checks texture dimensions; replace with official code once `toStream` exists. |
| 10 | **Determinism relies on the SDK's seeded GUID generator** and construction order. | A change upstream could make outputs differ run to run. | Low | Reproducibility test across directories. |
| 11 | **Only Linux x86_64 tested** for the native build. | Contributors on macOS/Windows must install LDC 1.43 manually. | Medium | Documented in native-build.md. CI runs on Linux. |
| 12 | **Creator code is not reusable as is** (0.8 API, GUI-coupled). | Auto-mesh, deformation and parameter authoring have to be (re)written for headless use. | Certain | Port algorithms individually (inp2-investigation.md §4). |
