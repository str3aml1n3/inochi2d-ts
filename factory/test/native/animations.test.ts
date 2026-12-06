/**
 * Animations through the official SDK (ADR-0011): animations built from the
 * SDK's Animation/AnimationLane/Keyframe structs and serialized by their own
 * onSerialize code, loaded back by Puppet.fromStream (with patch 0013), and
 * played in the runtime the way AnimationPlayback renders lanes. Checks read
 * parameter values and Part centroids per frame.
 */
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import type { Canonical } from "../../src/inp2/canonical.js";
import { bridgeAnimate, bridgeBuild, bridgeDump, bridgeInspect, findBridge, type AnimatedFrame, type Bridge, type Inspection } from "../../src/native/bridge.js";
import { animationCheck, canonicalDiff, compileCharacter, structureMismatches } from "../../src/pipeline/compile.js";
import type { PlanAnimation, PuppetPlan } from "../../src/plan/types.js";
import { planProblems } from "../../src/plan/validate.js";

const IR = fileURLToPath(new URL("../fixtures/characters/minimal/character.json", import.meta.url));
const tmp = () => mkdtempSync(join(tmpdir(), "factory-anim-"));
const bridge = (): Bridge => {
  const b = findBridge();
  if (!b) throw new Error("native bridge not built: run `npm run native:build` (or set INOCHI_BRIDGE_DIR)");
  return b;
};

const DT = 1 / 10;
// One lane per interpolation mode, on separate parameters, so each can be read on its own.
const ANIMATIONS: PlanAnimation[] = [
  {
    name: "Modes",
    timestep: DT,
    length: 11,
    lanes: [
      { parameter: 0, axis: 0, interpolation: "linear", keyframes: [{ frame: 0, value: 0 }, { frame: 4, value: 1 }, { frame: 10, value: 0.25 }] },
      { parameter: 1, axis: 0, interpolation: "stepped", keyframes: [{ frame: 0, value: 0 }, { frame: 4, value: 1 }, { frame: 8, value: 0.5 }] },
      { parameter: 2, axis: 0, interpolation: "cubic", keyframes: [{ frame: 0, value: 0 }, { frame: 3, value: 0.8 }, { frame: 6, value: 0.2 }, { frame: 9, value: 1 }] },
      { parameter: 3, axis: 1, interpolation: "nearest", keyframes: [{ frame: 0, value: 0 }, { frame: 4, value: 1 }] },
    ],
  },
  {
    name: "Lead",
    timestep: DT,
    length: 12,
    leadIn: 2,
    leadOut: 8,
    lanes: [{ parameter: 0, axis: 0, interpolation: "linear", keyframes: [{ frame: 0, value: 0 }, { frame: 11, value: 1 }] }],
  },
];

let dir: string;
let plan: PuppetPlan;
let puppet: string;
let inspection: Inspection;

beforeAll(() => {
  dir = tmp();
  const base = compileCharacter(IR, { outDir: dir, bridge: bridge() });
  if (!base.ok) throw new Error("minimal character did not compile");
  const { animations: _idle, ...generated } = JSON.parse(readFileSync(join(dir, "minimal.plan.json"), "utf8")) as PuppetPlan;
  const quad = (hw: number, hh: number) => ({ vertices: [-hw, -hh, hw, -hh, hw, hh, -hw, hh], uvs: [0, 0, 1, 0, 1, 1, 0, 1], indices: [0, 1, 2, 2, 3, 0] });
  const slide = (name: string, node: number, axisY = false) => ({
    name,
    isVec2: axisY,
    min: [0, 0] as [number, number],
    max: [1, 1] as [number, number],
    defaults: [0, 0] as [number, number],
    axisPoints: [[0, 1], [0, 1]] as [number[], number[]],
    bindings: [{ node, property: axisY ? ("transform.t.y" as const) : ("transform.t.x" as const), values: axisY ? [[0, 10], [0, 10]] : [[0, null], [10, null]] }],
  });
  plan = {
    ...generated,
    nodes: [
      { type: "Node", name: "Rig", translation: [0, 0] },
      { type: "Part", name: "Body", parent: 0, translation: [0, 4], zsort: 1, textures: [0], mesh: quad(4, 6) },
      { type: "Part", name: "Head", parent: 0, translation: [0, -5], zsort: 0, textures: [1], mesh: quad(3, 3) },
      { type: "Node", name: "Spare", parent: 0, translation: [0, 0] },
    ],
    // Each parameter slides one node 10 px over 0..1.
    parameters: [slide("Linear", 1), slide("Stepped", 2), slide("Cubic", 3), slide("Nearest Y", 3, true)],
    animations: ANIMATIONS,
  };
  // The cubic and nearest lanes drive the same node on different properties.
  plan.parameters![3]!.bindings[0]!.node = 2;
  writeFileSync(join(dir, "anim.plan.json"), JSON.stringify(plan));
  puppet = join(dir, "anim.inp2");
  const built = bridgeBuild(bridge().patched, join(dir, "anim.plan.json"), puppet);
  if (built.status !== 0) throw new Error(`bridge build failed: ${built.stderr}`);
  const loaded = bridgeInspect(bridge().patched, puppet);
  if (!loaded.ok) throw new Error(`load failed: ${loaded.error}`);
  inspection = loaded.inspection;
});

const payload = (root: Canonical) => (root as { $object: [string, Canonical][] }).$object.find(([k]) => k === "INP_SECT")![1];
const play = (index: number, frames: number, loop = false): AnimatedFrame[] => {
  const r = bridgeAnimate(bridge().patched, puppet, index, frames, DT, loop);
  if (!r.ok) throw new Error(r.error);
  return r.frames;
};
const at = (frames: AnimatedFrame[], frame: number) => frames.find((f) => Math.abs(f.frame - frame) < 1e-3)!;
/** The SDK's cubic (numath.math.cubic, Catmull-Rom) between keyframes i-1 and i. */
const catmull = (p0: number, p1: number, p2: number, p3: number, t: number) =>
  (-0.5 * p0 + 1.5 * p1 - 1.5 * p2 + 0.5 * p3) * t ** 3 + (p0 - 2.5 * p1 + 2 * p2 - 0.5 * p3) * t ** 2 + (-0.5 * p0 + 0.5 * p2) * t + p1;

describe("animations: save and load", () => {
  it("the plan is valid", () => {
    expect(planProblems(plan)).toEqual([]);
  });

  it("loads every animation and lane, each linked to its parameter", () => {
    expect(structureMismatches(plan, [{ width: 8, height: 12 }, { width: 6, height: 6 }], inspection)).toEqual([]);
    expect(inspection.animations[0]!.lanes.map((l) => [l.parameter, l.axis, l.interpolation, l.keyframes])).toEqual([
      ["Linear", 0, "linear", 3],
      ["Stepped", 0, "stepped", 3],
      ["Cubic", 0, "cubic", 4],
      ["Nearest Y", 1, "nearest", 2],
    ]);
    expect(inspection.animations[1]).toMatchObject({ length: 12, leadIn: 2, leadOut: 8 });
  });

  it("round trip is lossless", () => {
    const written = bridgeDump(bridge().patched, puppet);
    expect(written.ok).toBe(true);
    if (written.ok) expect(canonicalDiff(payload(written.root), payload(inspection.reserialized))).toEqual([]);
  });

  it("the file stores animations under the key the SDK writes (patch 0013 makes the loader read it)", () => {
    const written = bridgeDump(bridge().patched, puppet);
    if (!written.ok) throw new Error(written.error);
    const keys = (payload(written.root) as { $object: [string, Canonical][] }).$object.map(([k]) => k);
    expect(keys).toContain("animations");
    expect(keys).not.toContain("animation");
  });
});

describe("animations: playback in the runtime", () => {
  it("linear lanes hit their keyframes and interpolate between them", () => {
    const f = play(0, 10);
    expect(at(f, 0).params.Linear![0]).toBeCloseTo(0, 4);
    expect(at(f, 2).params.Linear![0]).toBeCloseTo(0.5, 4);
    expect(at(f, 4).params.Linear![0]).toBeCloseTo(1, 4);
    expect(at(f, 7).params.Linear![0]).toBeCloseTo(0.625, 4);
    // The bound part follows: Body slides 10 px per unit.
    expect(at(f, 2).parts.Body![0]).toBeCloseTo(5, 3);
  });

  it("stepped lanes hold the previous keyframe; nearest lanes snap past the midpoint", () => {
    const f = play(0, 10);
    // AnimationLane.get gives a stepped key from just after its frame; exactly
    // on it, the result depends on float rounding of the playback time, so
    // only frames between keys are checked.
    expect([1, 3, 5, 7, 9].map((n) => at(f, n).params.Stepped![0])).toEqual([0, 0, 1, 1, 0.5]);
    expect(at(f, 1).params["Nearest Y"]![1]).toBe(0);
    expect(at(f, 3).params["Nearest Y"]![1]).toBe(1);
  });

  it("cubic lanes follow the SDK's Catmull-Rom curve through the keyframes", () => {
    const f = play(0, 10);
    const k = [0, 0.8, 0.2, 1];
    // Frame 4 lies 1/3 of the way from keyframe 1 (frame 3) to keyframe 2 (frame 6).
    expect(at(f, 4).params.Cubic![0]).toBeCloseTo(catmull(k[0]!, k[1]!, k[2]!, k[3]!, 1 / 3), 4);
    expect(at(f, 6).params.Cubic![0]).toBeCloseTo(0.2, 4);
  });

  it("without looping the last frame holds", () => {
    const f = play(0, 20);
    expect(f.at(-1)!.frame).toBeCloseTo(10, 3);
    expect(f.at(-1)!.params.Linear![0]).toBeCloseTo(0.25, 4);
  });

  it("looping wraps from the lead-out back to the lead-in", () => {
    const frames = play(1, 14, true).map((f) => Math.round(f.frame));
    expect(frames).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 2, 3, 4, 5, 6, 7, 2]);
  });

  it("animation-check passes on this puppet", () => {
    expect(animationCheck(bridge().patched, puppet, plan).problems).toEqual([]);
  });
});

describe("animations: bad plans", () => {
  it("planProblems rejects out-of-range values, unordered keyframes, duplicate lanes and axis 1 on a 1D parameter", () => {
    const bad = structuredClone(plan);
    const lanes = bad.animations![0]!.lanes;
    lanes[0]!.keyframes[1]!.value = 2;
    lanes[1]!.keyframes[2]!.frame = 3;
    lanes.push({ ...lanes[0]!, keyframes: [{ frame: 0, value: 0 }] });
    lanes.push({ parameter: 0, axis: 1, interpolation: "linear", keyframes: [{ frame: 0, value: 0 }] });
    expect(planProblems(bad)).toEqual([
      "/animations/0/lanes/0/keyframes/1/value must lie within the parameter's min..max",
      "/animations/0/lanes/1/keyframes/2/frame must be after the previous keyframe",
      "/animations/0/lanes/4 duplicates another lane on the same parameter axis",
      "/animations/0/lanes/5/axis 1 needs a 2D parameter",
    ]);
  });

  it("planProblems rejects a lane on a parameter a physics driver owns", () => {
    const bad = structuredClone(plan);
    bad.nodes.push({ type: "SimplePhysics", name: "P", parent: 0, parameter: 0, model: "pendulum", mapMode: "angle_length", gravity: 1, length: 10, frequency: 1, angleDamping: 0.5, lengthDamping: 0.5, outputScale: [1, 1], localOnly: false } as never);
    expect(planProblems(bad).join("\n")).toMatch(/lanes\/0\/parameter is driven by physics node 4/);
  });

  it("the bridge rejects keyframes that do not rise", () => {
    const bad = structuredClone(plan);
    bad.animations![0]!.lanes[0]!.keyframes[1]!.frame = 0;
    writeFileSync(join(dir, "bad.plan.json"), JSON.stringify(bad));
    const r = bridgeBuild(bridge().patched, join(dir, "bad.plan.json"), join(dir, "bad.inp2"));
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/keyframes\[1\]\.frame: frames must rise strictly/);
  });
});
