# 0012. Masks, draw order and the draw-check stage

Status: Accepted (2026-12-06).

## Context

Eyes and mouths need masks: an iris is drawn only inside the eye white, and a
mouth interior only inside the mouth shape. At the pin (38977d2, ADR-0007):

- `Visual` keeps its `MaskBinding` list private, with no API to add one, but
  serializes it (`source` GUID, `mode` as a number) and resolves the sources
  by GUID on load.
- **Defect:** `MaskBinding.onDeserialize` reads `mode` as a string, while
  `onSerialize` writes a number, so every mask loads as `mask` and `dodge`
  is lost.

Adding a `draw` bridge command, which prints the official `DrawList`, showed
three more defects that no earlier test could see, because nothing looked at
draw output:

- **Draw order ignored zsort.** `Node`'s zsort base defaults to `float.init`
  (NaN), and a node's effective zsort adds its parents', so every Part under
  a group had NaN. The sort then kept tree order. The sort is also ascending
  at the pin (`<`), the opposite of 0.8 and of later 0.9 commits (`>`).
- **Stale draw slots.** `Part` keeps a pointer into the draw list's
  allocation vector. When later parts grow the vector, earlier pointers
  dangle, so on the first frame after load early parts were drawn with
  garbage index ranges (use after free).

## Decision

1. **Plan 0.5.0** adds `masks` to Part: `[{source, mode: mask|dodge}]`. A
   source must be an earlier Part, and no source may repeat.
2. **Writing masks:** the bridge builds the SDK's `MaskBinding` and
   serializes it with its own `serialize`, then puts the list into the Part's
   serialized object under `"masks"`, the key `Part.onSerialize` writes. The
   bytes come from SDK code.
3. **Patches:**
   - 0014 reads a numeric mask mode;
   - 0015 makes `Part` re-take its draw slot from the allocation index before
     drawing;
   - 0016 sorts higher zsort first.
4. **zsort:** the bridge gives every non-Part node and the puppet root an
   explicit zsort of 0, so no NaN is written.
5. **`draw` bridge command and `draw-check` stage.** The command runs one
   update plus the official `Puppet.draw` and prints the commands. Parts
   allocate in tree pre-order, and that is how commands are mapped to Parts
   (checked against vertex counts). The stage checks four things:
   - every Part is drawn exactly once, with its whole index range;
   - Parts are drawn from the highest effective zsort to the lowest;
   - unmasked Parts are drawn in `normal` state;
   - a masked Part is drawn in `maskedDraw` state right after one
     `defineMask` command per mask, matching the plan's sources and modes.

## Consequences

- The draw list a renderer receives is now verified on every build. This is
  the first step of the viewer milestone (B1). It also confirms the zsort
  convention in ADR-0008 (higher = further back), which was only inferred
  before.
- The generated rig does not use masks yet. The eye rig (roadmap E4) will.
- 16 SDK patches plus 1 nulib patch.
