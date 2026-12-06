# Architecture decision records

Every architectural decision for Inochi Factory is recorded here, numbered in order.
A decision is changed by adding a new record that supersedes the old one, not by editing it.

| # | Decision | Status |
|---|----------|--------|
| [0001](0001-pin-inochi2d-sdk-and-target-inp2.md) | Pin the Inochi2D SDK to a commit and target INP2 only | Superseded by 0005 |
| [0002](0002-step-one-scope.md) | Step one scope and repository layout | Superseded by 0005 |
| [0003](0003-official-inp2-reader-defects.md) | How runtime loading is tested while the official INP2 reader has defects | Superseded by 0006 |
| [0004](0004-spec-vs-implementation-divergences.md) | Follow the official implementation where it disagrees with the INP2 docs | Accepted |
| [0005](0005-reuse-official-sdk-headless.md) | Build puppets headlessly with the official SDK; no custom INP2 serializer | Accepted; pin superseded by 0007 |
| [0006](0006-pinned-sdk-defects-and-patches.md) | Defects in the pinned SDK, the local patches, and what "loads" means | Accepted; pin, patches and loss list superseded by 0007 |
| [0007](0007-repin-for-parameters.md) | Re-pin to the last complete parameter system and patch it locally | Accepted |
| [0008](0008-generated-rig.md) | Generate a basic rig from layer roles, and prove it moves | Accepted |
| [0009](0009-physics-drivers.md) | Physics: SimplePhysics drivers, generated hair sway, physics-check | Accepted |
| [0010](0010-mesh-deformers.md) | Deformer nodes: MeshDeformer in the plan, patch 0012 | Accepted |
| [0011](0011-animations.md) | Animations: plan 0.4.0, patch 0013, playback in the runtime, generated Idle | Accepted |
| [0012](0012-masks-and-draw-order.md) | Masks, draw order and the draw-check stage | Accepted |
| [0013](0013-lattice-deformer-not-used.md) | LatticeDeformer is not used at the pin; MeshDeformer is the deformer | Accepted |
| [0014](0014-bridge-session.md) | A resident bridge session for the viewer and frame-heavy QA | Accepted |
| [0015](0015-threejs-viewer.md) | Three.js viewer on the official draw list, tested with Playwright | Accepted |
| [0016](0016-character-ir-0.2.md) | Character IR 0.2.0: anatomy roles, sides, depth hints and landmarks | Accepted |
