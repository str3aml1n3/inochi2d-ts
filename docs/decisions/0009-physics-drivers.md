# 0009. Physics: SimplePhysics drivers, generated hair sway, physics-check

Status: Accepted (2026-12-06).

## Context

The plan asks for physics. At the pin (38977d2, ADR-0007) the SDK's physics
is the legacy `SimplePhysics` node (compiled in: `IN_LEGACY` is on): a
pendulum or spring pendulum anchored at the node, which writes its swing into
one parameter every frame.

## Decision

1. **Plan 0.3.0** adds a `SimplePhysics` node type with every field the SDK
   serializes (`model`, `mapMode`, `gravity`, `length`, `frequency`,
   `angleDamping`, `lengthDamping`, `outputScale`, `localOnly`) and the index of
   the parameter it drives. A parameter can have at most one driver. The bridge
   links the parameter after all parameters exist; the runtime links it back
   on load by GUID (works with patch 0005).
2. **Generated hair sway** (ADR-0008 rig): one pendulum per `hair` layer, a
   child of the head group hung from the top centre of the hair, length = hair
   height. It drives `Hair Sway` (1D), a deform whose shift grows from the top
   edge to the bottom edge (half the hair width at a half turn).
3. **`pose` is static**: it turns drivers off (`Puppet.enableDrivers`), so
   pose-check tests each binding directly. **`simulate`** runs frames with
   drivers on: one at rest, then a held step input.
4. **New pipeline stage `physics-check`**: for each driver, step a parameter
   that translates one of its ancestors to its max and simulate 4 s at 60 fps.
   The driven parameter must swing (peak > 0.005), settle (last 30 frames vary
   by < 0.002) and stay finite.
5. **Patch 0011**: `Puppet.update` applied every parameter, then each driver
   applied its parameter again. Value bindings overwrite, so that was harmless,
   but deformations add up, so driven deformations were applied twice per
   frame (once with the previous frame's value). The parameter loop now skips
   parameters a driver owns, using the SDK's own `driven_` map.

## Consequences

- A character with hair now has secondary motion that reacts to the head and
  settles, proven in the official runtime on every build.
- Physics constants are first guesses (`HAIR_PHYSICS`); tuning needs a viewer.
- Spring pendulums, `localOnly` and other map modes are supported by the plan
  and the bridge but not generated or simulated in tests yet.
