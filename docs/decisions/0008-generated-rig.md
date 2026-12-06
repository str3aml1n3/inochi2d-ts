# 0008. Generate a basic rig from layer roles, and prove it moves

Status: Accepted (2026-12-06).

## Context

Plans could carry parameters (0007), but nothing generated them. The IR
(0.1.0) already gives every layer a semantic `role`. The plan rules ask for
automated deformation tests before any claim about rig quality.

## Decision

1. **The rig is derived from roles; the IR does not change.** `src/rig/generate.ts`
   (pure) groups layers:
   - body group: `body`, `clothing`; pivot at the bottom centre of their union (hips)
   - head group: `head`, `face`, `eye`, `eyebrow`, `mouth`, `nose`, `hair`; pivot at
     the bottom centre of their union (neck); child of the body group if there is one
   - `accessory`, `other`: under the character node, not rigged
2. **Grid meshes**: each layer is a grid of about 32 px cells (1 to 8 per axis),
   so deformations have interior vertices. Coordinates are rounded to 1/1024
   (exact in float32) to keep outputs byte-stable.
3. **Generated parameters** (only when their group exists):
   - `Head Angle` (2D, 3x3 keypoints): head group shifts 8 % of its width / 5 % of
     its height; facial features shift 50 % more (parallax); `head`/`face` meshes
     bulge toward the turn (skipped when the mesh has no interior vertices)
   - `Body Angle` (1D): body group rotates +-0.06 rad about the hips
   - `Breath` (1D, 0..1): body meshes stretch upward by 2 % of the body height,
     growing linearly from the hips; the head group rides up by the same amount
   Names are ours: Inochi2D has no enforced standard parameter names (Inochi
   Session maps tracking to any parameter). Amounts live in `RIG` and are
   deliberately small.
4. **New pipeline stage `pose-check`**, after `runtime-load`: the official
   runtime poses every parameter at the min and max of each axis. A Part must
   move (> 0.001 px) exactly when it or an ancestor is bound to the parameter,
   and all vertices must be finite. The report records what moved and the
   largest shift.
5. **Dependency patch**: nulib's CRC-32 table generator stops at entry 254
   (`0..255`), so any blob whose CRC state hits index 255 gets a non-ISO-3309
   checksum. The official reader uses the same table, so the SDK agrees with
   itself, but the format says ISO 3309 and our strict decoder rejected a real
   texture. `patches/deps/nulib/0001` fixes the bound; `build.sh` applies
   dependency patches to copies that both bridge variants use.

## Consequences

- Any IR with body/head roles now compiles to a puppet that turns its head,
  leans and breathes, and the build fails if a parameter stops moving its parts.
- Not covered yet: eye blink and mouth open (need closed-eye / open-mouth
  artwork in the IR), hair physics, front/back hair split, alpha-trimmed meshes.
- A file written by an unpatched nulib may carry a different CRC for some
  blobs than one written by ours. Neither exists in the wild yet (INP2 is
  unreleased), and ours matches the documented standard.
