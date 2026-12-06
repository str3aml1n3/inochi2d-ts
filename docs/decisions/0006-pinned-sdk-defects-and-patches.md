# 0006. Defects in the pinned SDK, the local patches, and what "loads" means

> Note (2026-12-06): superseded for the pin, the patch list and the round-trip loss list by 0007, which re-pins to 38977d2 and makes the round trip lossless.

Status: Accepted (2026-12-06). Supersedes 0003.

## Defects found (Inochi2D/inochi2d@9cd0be6)

Each one was reproduced with the pinned SDK's own writer or serializer, not only with our output.

| # | Where | Effect | Patch |
|---|---|---|---|
| 1 | `modules/inp/.../inp2/reader.d` | Array/object end tags are not consumed; the next sibling after any nested container is lost. Every INP2 puppet loses `TEX_SECT` and the node tree. | 0001 |
| 2 | same | `INP2_TAG_BOOL` is not decoded; a boolean and the entry after it are lost. | 0001 |
| 3 | `source/inochi2d/core/serde.d` `serialize!T` | Serializable objects are serialized into an uninitialised `DataNode`, so `properties`, `transform`, `mesh` and every parameter are written as `nil`. | 0002 |
| 4 | `modules/inp/.../node.d` `dataNodeTypeOf` | Static arrays (`vec3.data`, used by `Transform`) map to `undefined`, so translation, rotation and scale are written as `nil`. | 0003 |
| 5 | `puppet.d` `PuppetProperties` | Writes `physicsPixelsPerMeter`/`physicsGravity`, reads `pixelsPerMeter`/`gravity`. Values reset to 0 on load. | none: key naming is upstream's decision |
| 6 | `core/guid.d` | Node GUIDs written by `GUID.toString` are not parsed back by `GUID(string)`; loaded nodes get a nil GUID. | none |
| 7 | `param/parameters` | `Parameter.onSerialize` writes no `type` (the loader needs it), writes `guid` but reads `uuid`, and bindings serialization is commented out. A puppet with a parameter crashes `Puppet.onFinalize` on load. | none: parameter serde is unfinished upstream |

With **no** patches, the unmodified SDK loads our minimal puppet **without
error but with 0 nodes and 0 textures**. A load test that only checks "no
error" would pass. Ours checks structure.

## Decision

- Patches 0001–0003 are minimal bug fixes (15 changed lines in total) in
  `factory/native/patches`. They are applied only to our local build. They
  change no field names and add no fields.
- Defects 5–6 are tolerated as **known round-trip losses**: an exact
  allow-list in `KNOWN_ROUNDTRIP_LOSSES`. Any other difference fails the build.
- Defect 7: the plan schema does not allow parameters yet. Rig work that
  needs parameters waits for upstream, or for a decision to patch parameter serde.
- "Loads in the official runtime" means: `Puppet.fromStream` on the patched
  pinned SDK returns a puppet whose node tree, names, types, transforms,
  z-order, meshes and textures match the plan, and whose re-serialized payload
  equals the written payload except for the allow-list.
- The `upstream-check` stage records what the unpatched SDK does. The CLI exits
  `3` while the patched SDK is needed.

## Consequences

- Files we produce are valid by the documented format and load in an SDK with
  these three bug fixes. They don't fully load in any unmodified SDK build at
  this commit, and nothing on upstream `main` (08aa172) loads them either: defects 1–4 are all still there.
- Reporting defects 1–4 upstream would remove the patches. That is the
  operator's call: the upstream repository asks AI agents not to contribute.
