# 0016. Character IR 0.2.0: anatomy roles, sides, depth hints and landmarks

Status: Accepted (2026-12-06).

## Context

IR 0.1.0 gave each layer one coarse role (`eye`, `mouth`, `hair`, ...). A
facial rig cannot be built from that. It needs:

- left and right eyes;
- the eye white, iris and lashes, to mask the iris and close the lids;
- the mouth interior, to open the mouth;
- front, side and back hair, which move differently;
- landmark points to place deformers and pivots.

## Decision

1. **IR 0.2.0** (`schemas/character-ir/0.2.0.schema.json`) adds:
   - **Fine roles**, with the body region each rigs with:
     - body: `torso`, `neck`, `arm-upper`, `arm-lower`, `hand`, `leg`,
       `clothing-top`, `clothing-bottom`;
     - head: `ear`, `cheek-blush`, `eye-white`, `iris`, `eye-highlight`,
       `eyelash-upper`, `eyelash-lower`, `eye-closed`, `mouth-interior`,
       `teeth`, `tongue`, `lip-upper`, `lip-lower`, `hair-front`,
       `hair-side`, `hair-back`.

     The 0.1 roles stay valid with the same meaning. `ROLES` in
     `src/ir/types.ts` is the single catalogue of region and pairing.
   - **`side`** (`left` or `right`, the character's own side). Paired roles
     require it, and there may be only one per side.
   - **`depth`**, an optional parallax hint: -1 is furthest back, 0 is the
     face plane, 1 is nearest.
   - **`landmarks`**, optional points in canvas pixels: eyes, brows, nose
     tip, mouth corners and centre, chin, neck, shoulders, hips and head top.
2. **Checks in code:**
   - paired roles have a side, with at most one layer per side;
   - in a front view, the left part sits to the image's right of the right
     one;
   - landmarks lie inside the canvas;
   - anatomical order holds: eyes above the nose, the nose above the mouth,
     then the chin, neck and hips, and the head top above the eyes.
3. **Migration:** 0.1.0 documents are validated against the 0.1.0 schema
   and migrated on read. Only the version changes, because every 0.1 value
   means the same in 0.2. The build report records `migratedFrom`. Unknown
   versions are still refused.
4. **Generator:**
   - Grouping comes from each role's region.
   - Every hair role gets its own pendulum.
   - Head-turn parallax is driven by depth. The IR's hint wins; otherwise
     face features and front hair default to 1, back hair to -0.5, ears to
     -0.3, and everything else to 0.
5. **Fixture `face`** (`scripts/make-fixtures.ts`): 20 placeholder layers
   using the new roles, with sides and landmarks. It is only for testing the
   infrastructure. It passes every pipeline stage. In the viewer, its rest
   pose matches its flattened layers pixel for pixel.

## Consequences

- The facial rig (roadmap E4, E5) can address each eye's white, iris and
  lashes. Landmarks give pivots and deformer extents.
- Alternate-state layers (`eye-closed`, `mouth-interior`) need hidden-at-rest
  handling before a fixture uses them. That comes with the blink and mouth
  rig, so that a rest render never shows them.
- Image decomposition (roadmap H3) has a concrete target format.
