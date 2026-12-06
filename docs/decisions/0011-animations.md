# 0011. Animations: plan 0.4.0, patch 0013, playback in the runtime, generated Idle

Status: Accepted (2026-12-06).

## Context

The plan asks for generated animation (idle, breathing, blinking, expressions,
body movement). At the pin (38977d2, ADR-0007) the SDK's animation support is:

- `Animation` (timestep, length, lead-in/out, additive, weight, lanes),
  `AnimationLane` (target parameter by GUID + axis, interpolation, merge mode,
  keyframes) and `Keyframe` (frame, value, tension), with their own
  `onSerialize`/`onDeserialize`. `Puppet.onSerialize` writes them under
  `"animations"`.
- **Defect:** `Puppet.onDeserialize` tests `"animation" in object` before
  reading `object["animations"]`, so animations in a file are never loaded.
- **No names:** `Animation` has no name field, so the file cannot carry one.
- **No way to attach in code:** `Puppet.animations_` is private and the public
  accessor is a read-only slice.
- **Player not usable:** `animation/player.d` is not imported by the package
  (not compiled into the library), and `AnimationPlayer.createOrGet` has its
  by-name lookup commented out, so it always returns null. Playback at the pin
  is `AnimationPlayback.render`: for each lane, `lane.get(frame)` pushed with
  `Parameter.pushIOffsetAxis`, which just sets the axis value (merge modes are
  ignored).

## Decision

1. **Plan 0.4.0** adds `animations`: name, timestep, length, lead-in/out,
   additive, weight, and lanes (parameter index, axis, interpolation
   `nearest|linear|stepped|quadratic|cubic`, optional merge mode, keyframes).
   Validation: keyframes rise strictly and are at most `length`; values stay
   in the parameter's range; no duplicate lane per parameter axis; axis 1 only
   on 2D parameters; no lane on a parameter a physics driver owns (the driver
   would overwrite it).
2. **Construction and serialization**: the bridge builds the SDK's own
   `Animation`/`AnimationLane`/`Keyframe` structs and serializes them with the
   SDK's `serialize`. Because the puppet cannot hold them, the bridge puts the
   result under the payload's `"animations"` key, exactly where
   `Puppet.onSerialize` writes it. Bytes come from SDK code either way.
3. **Patch 0013** fixes the load key (`"animation"` -> `"animations"`).
4. **Names**: kept in the plan and build report; animations are identified by
   index (file order = plan order). This is a format limit at the pin.
5. **Loop seam**: a keyframe may sit at `length`. Looping playback wraps there
   to frame 0, so a lane whose last keyframe equals its first loops without a
   repeated or jumping frame.
6. **Playback**: bridge command `animate <file> <index> <frames> <dt> [loop]`
   mirrors `AnimationPlayback.update`/`render` (looping between lead-in and
   lead-out, holding the last frame when not looping), with physics drivers on.
7. **New stage `animation-check`**: every animation is played for two loops.
   Values must stay finite and in range, each keyframe must be hit (stepped
   keys are checked one frame later, see below), the animation must move at
   least one Part, and a seamed loop's wrap step must not exceed twice the
   largest step elsewhere.
8. **Generated Idle** (rig ADR-0008): a 4 s, 30 fps loop with cubic
   (Catmull-Rom) lanes: one breath, a body sway, the head swaying a quarter
   loop behind the body and nodding on the exhale. Hair is not animated; its
   pendulum reacts to the motion.

## Known behaviour (not patched)

- `AnimationLane.get` returns the previous key for a stepped lane until time
  passes the key's frame; exactly on the frame the result depends on float
  rounding of the playback time.
- Merge modes and additive weights are stored but have no effect at the pin.

## Consequences

- `test/native/animations.test.ts` covers round trip, every interpolation mode
  against the SDK's formula, non-looping hold, lead-in/out looping and bad
  plans. `generated-rig.test.ts` checks the Idle loop on the chibi fixture.
- Blink, expressions and body movement animations (roadmap G) need the facial
  and body rig first (roadmap C-E).
- 13 SDK patches plus 1 nulib patch.
