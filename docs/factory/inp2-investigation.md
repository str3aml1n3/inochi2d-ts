# INP2 and official tooling investigation

Date: 2026-12-06. Sources inspected:

| Repository | Commit / date | Relevance |
|---|---|---|
| Inochi2D/inochi2d | `main` 08aa172 (2026-11-25); pinned 9cd0be6 (2026-10-03) | SDK, INP2 format, runtime |
| Inochi2D/inochi-creator | dba6081 (2025-03-12) | Editor; depends on `inochi2d ~>0.8.7` |
| Inochi2D/inochi2d-docs | 593c657 (2023-09-10) | Docs site; INP1 spec only |
| Inochi2D/inochi2d-ts | bffb750 (2023-07-30) | Experimental three.js INP1 loader (same as the fork) |

## 1. INP2 serialization format

Defined in `tech-docs/inp2.md` and `tech-docs/inp2-puppet.md`, implemented in
`modules/inp/source/inp/format/inp2/{reader,writer}.d`. It only exists on the
unreleased 0.9 line. The newest release, **v0.8.7**, reads and writes INP1 only.

| | INP1 (`TRNSRTS\0`) | INP2 (`TRNSRTS2`) |
|---|---|---|
| Endianness | Big-endian (inochi2d-docs spec) | Little-endian |
| Payload | JSON text | Tagged binary DataNodes |
| Textures | `TEX_SECT` binary section: length, type byte, data | `TEX_SECT` key: array of `{encoding, data}` objects, blobs with CRC-32 |
| Vendor data | `EXT_SECT` binary section | `EXT_SECT` key: object of blobs |
| Node schema | 0.8 schema | 0.9 schema (properties, new node types). INP1 files are upgraded on load (`ModelState.doUpgrade08`) |

INP2 layout: magic `TRNSRTS2`, then one DataNode. Tags are u32 little-endian:
low byte = type (`0x00` nil, `0x01` bool, `0x02` i32, `0x03` u32, `0x04` f32,
`0x05` string, `0x06` blob, `0x10/0x11` array begin/end, `0x12/0x13` object
begin/end, `0xF0` key), high 24 bits = length or count (`0xFFFFFF` = length
follows as u32). The root is an object with `INP_SECT` (payload object),
`TEX_SECT` (array) and optional `EXT_SECT`.

Where the docs and the code differ, we follow the code ([ADR-0004](../decisions/0004-spec-vs-implementation-divergences.md)):
the texture key is `encoding` (docs: `format`), and padding after strings,
keys and blobs is always 1–4 bytes, never 0.

Payload at 9cd0be6, as written by `Puppet.serialize` (with patches 0002/0003):

```
INP_SECT
  properties: {name, author, thumbnail, physicsPixelsPerMeter, physicsGravity, graphicsUsePointFiltering}
  nodes: {guid, name, type, enabled, transform{trans[3], rot[3], scale[2]}, lockToRoot, children[...],
          Part: zsort, mesh{verts, uvs, indices}, textures[8], blend_mode, tint[3], screenTint[3], emissionStrength, opacity, (effects)}
  param: [...]
  animations: [...]
TEX_SECT: [{encoding: u32, data: blob}]
```

## 2. Official SDK APIs (D, pinned 9cd0be6)

| Purpose | API |
|---|---|
| Load | `Puppet.fromFile(path, IOSink)`, `Puppet.fromStream(Stream, IOSink)` → `readINP` (INP1 or INP2) → `Puppet.deserialize` → `loadTextures`, `onDeserialize`, `onFinalize` |
| Construct | `new Puppet()`, `new Node(parent)`, `new Part(MeshData, Texture[], parent)`, `MeshData(vertices, uvs, indices)`, `Texture.createForData(TextureData.load(bytes))`, `TextureCache.add`, `Parameter1D/2D`, `Puppet.addParameter`; deformers (`MeshDeformer`, `LatticeDeformer`), `Composite`, `Mask`, `Bone`, `SimplePhysics` (legacy) are registered node types |
| Serialize | `Puppet.serialize(ref DataNode)` writes `INP_SECT` only. `Puppet.toStream` is a **stub that returns false**. No texture serializer |
| Write stream | `inp.format.writeINP(Stream, DataNode, INPFileFormat.inp2)` |
| Update/render | `Puppet.update(delta)`, `Puppet.draw(delta)`, then read the renderer-agnostic `DrawList` (vertex/index buffers + draw commands) |
| C FFI | `source/inochi2d/cffi.d` (`in_puppet_load`, `in_puppet_update/draw`, drawlist, node/parameter getters/setters). Load and runtime only; no save |

At upstream `main` (08aa172) the full SDK does not compile: `param/utils.d`
imports `inochi2d.core.vector2d`, deleted in 1cc79cf. 9cd0be6 is the newest
commit that builds, and it needs LDC 1.43 (see [native-build.md](native-build.md)).

### Parameters: why the pin is now 38977d2 ([ADR-0007](../decisions/0007-repin-for-parameters.md))

The table above describes 9cd0be6, where binding classes are commented out
(since f5ef389, 2026-07-05) and parameters cannot round-trip. The factory now
pins 38977d2 (2026-06-23), the last commit with a complete system. Its payload
adds, per parameter:

```
param: [{guid, name, is_vec2, min[2], max[2], defaults[2], axis_points[[...],[...]], merge_mode: u32,
         bindings: [{node: guid, param_name, values[x][y], isSet[x][y]: bool, interpolate_mode: u32}]}]
```

`param_name` is a `Node.setProperty` key (`transform.t.x`, `zSort`, Part
`opacity`, ...) or `deform`, whose values are per-vertex `[x, y]` offsets.
Construction API at that commit: `new Parameter(name, isVec2)`,
`Parameter.createBinding(node, name)`, `ParameterBinding.clear()`,
`ValueParameterBinding.setValue`, `DeformationParameterBinding.update`,
`Parameter.addBinding`. Loading needs no IOSink: `Puppet.fromStream(stream)`.

## 3. How Inochi Creator constructs puppets

Creator is built on **Inochi2D 0.8.7** (`dub.sdl`: `inochi2d ~>0.8.7`), so it
writes INP1 and uses the 0.8 object model. Its last commit is 2025-03-12.

| Concern | Where in Creator | How |
|---|---|---|
| Nodes | `source/creator/actions/node.d` | Calls SDK constructors: `new Part(mesh, textures)`, `new MeshGroup`, `new SimplePhysics`, `new Node(inCreateUUID(), null)` |
| Image import | `source/creator/package.d:348`, `io/psd.d`, `io/kra.d` | `inCreateSimplePart(new Texture(...))` per layer; PSD via `psd-d`, KRA via `kra-d` |
| Meshes | `viewport/common/automesh/{contours,grid}.d` | Contour and grid auto-mesh with `dcv` / `mir` image processing |
| Deformers | `viewport/model/deform`, `viewport/common/mesheditor` | Interactive vertex editing that records parameter bindings |
| Parameters | `actions/parameter.d`, `viewport/package.d` | Undoable actions wrapping SDK `ParameterBinding`s |
| Physics | `actions/node.d` | `new SimplePhysics(null)`, configured through panels |
| Export | `io/inpexport.d`, `atlas/` | Packs textures into atlases (OpenGL-backed `atlas.d`), then writes INP1 |

## 4. What Creator code can be reused headlessly

Nothing can be linked as is: Creator targets the 0.8 object model, and almost
every module imports GUI code (`creator.widgets`, `i18n`, imgui, OpenGL).
Worth porting later (BSD-2 licensed), each as its own milestone:

- **Auto-mesh** (`automesh/contours.d`, `grid.d`): the algorithms are
  self-contained apart from the `creator.widgets` import, and depend on `dcv`.
  Candidate for the geometry stage, or a Python/OpenCV re-implementation in the
  orchestration layer.
- **Atlas packer** (`atlas/packer.d`): pure math (`inmath`). Useful when
  textures move from one per layer to atlases.
- **PSD/KRA import** (`io/psd.d`, `io/kra.d`): the parsing is in the external
  `psd-d`/`kra-d` packages, which can be used directly.

The deformation, parameter and physics *editing* logic is interactive and
records undo actions. A headless factory has to generate those values by
rule, not replay editor actions.

## 5. Running the SDK headlessly

Construction, serialization and loading need no window, GPU or renderer:
`Puppet.update` runs on the CPU and `DrawList` is plain memory. The bridge
(`factory/native`) is a normal CLI program and runs in CI. Rendering is the
host's job (see [threejs-feasibility.md](threejs-feasibility.md)).

## 6–8. Status

- Minimal puppet: `factory/test/fixtures/characters/minimal`: 2 PNG layers,
  1 group node, 2 textured quad Parts.
- It is constructed, serialized and written by the official SDK, and loaded by
  official `Puppet.fromStream`. Structure and round trip are checked.
- Tests: `npm test` (55, no native toolchain), `npm run test:native` (24,
  official SDK). Both run in `.github/workflows/factory.yml`.

## inochi2d-docs

The docs site (last change 2023-09) documents INP1 only, with big-endian
values and a JSON payload. It doesn't describe INP2 or the 0.9 object model.
The only INP2 documentation is `tech-docs/` in the SDK repository.
