/**
 * Parameters and bindings through the official SDK (ADR-0007): a plan with
 * parameters is constructed with the SDK's Parameter/ParameterBinding classes,
 * written, loaded back, and posed. The pose checks read the deformed
 * world-space vertices the runtime hands to a renderer, so they prove that a
 * parameter moves the puppet, not only that its fields survive.
 */
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import type { Canonical } from "../../src/inp2/canonical.js";
import { bridgeBuild, bridgeDump, bridgeInspect, bridgePose, findBridge, type Bridge, type Inspection } from "../../src/native/bridge.js";
import { canonicalDiff, compileCharacter, structureMismatches } from "../../src/pipeline/compile.js";
import type { PlanParameter, PuppetPlan } from "../../src/plan/types.js";
import { planProblems } from "../../src/plan/validate.js";

const IR = fileURLToPath(new URL("../fixtures/characters/minimal/character.json", import.meta.url));
const tmp = () => mkdtempSync(join(tmpdir(), "factory-params-"));
const bridge = (): Bridge => {
  const b = findBridge();
  if (!b) throw new Error("native bridge not built: run `npm run native:build` (or set INOCHI_BRIDGE_DIR)");
  return b;
};

// Minimal character nodes: 0 group, 1 Body (8x12 quad), 2 Head (6x6 quad).
const PARAMETERS: PlanParameter[] = [
  {
    name: "Head X",
    isVec2: false,
    min: [-1, 0],
    max: [1, 0],
    defaults: [0, 0],
    axisPoints: [[0, 0.5, 1], [0, 1]],
    bindings: [
      { node: 2, property: "transform.t.x", values: [[-2, null], [0, null], [2, null]] },
      {
        node: 2,
        property: "deform",
        values: [
          [[-1, 0, -1, 0, 0, 0, 0, 0], null],
          [[0, 0, 0, 0, 0, 0, 0, 0], null],
          [[1, 0, 1, 0, 0, 0, 0, 0], null],
        ],
      },
    ],
  },
  {
    name: "Body Lean",
    isVec2: true,
    min: [-1, -1],
    max: [1, 1],
    defaults: [0, 0],
    axisPoints: [[0, 1], [0, 1]],
    bindings: [{ node: 1, property: "transform.r.z", values: [[-0.2, -0.1], [0.1, 0.2]], interpolation: "linear" }],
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
  // A flat hand-made rig on the minimal character's textures: this file tests
  // SDK parameter mechanics, independent of the generated rig.
  // Hand-made parameters replace the generated ones, so the generated Idle animation goes too.
  const { animations: _idle, ...generated } = JSON.parse(readFileSync(join(dir, "minimal.plan.json"), "utf8")) as PuppetPlan;
  const quad = (hw: number, hh: number) => ({ vertices: [-hw, -hh, hw, -hh, hw, hh, -hw, hh], uvs: [0, 0, 1, 0, 1, 1, 0, 1], indices: [0, 1, 2, 2, 3, 0] });
  plan = {
    ...generated,
    nodes: [
      { type: "Node", name: "Minimal Test Character", translation: [0, 0] },
      { type: "Part", name: "Body", parent: 0, translation: [0, 4], zsort: 1, textures: [0], mesh: quad(4, 6) },
      { type: "Part", name: "Head", parent: 0, translation: [0, -5], zsort: 0, textures: [1], mesh: quad(3, 3) },
    ],
    parameters: PARAMETERS,
  };
  writeFileSync(join(dir, "rigged.plan.json"), JSON.stringify(plan));
  puppet = join(dir, "rigged.inp2");
  const built = bridgeBuild(bridge().patched, join(dir, "rigged.plan.json"), puppet);
  if (built.status !== 0) throw new Error(`bridge build failed: ${built.stderr}`);
  const loaded = bridgeInspect(bridge().patched, puppet);
  if (!loaded.ok) throw new Error(`load failed: ${loaded.error}`);
  inspection = loaded.inspection;
});

const payload = (root: Canonical) => (root as { $object: [string, Canonical][] }).$object.find(([k]) => k === "INP_SECT")![1];
const head = (values: Record<string, number | [number, number]>) => {
  const r = bridgePose(bridge().patched, puppet, values);
  if (!r.ok) throw new Error(r.error);
  return r.parts.find((p) => p.name === "Head")!;
};
const body = (values: Record<string, number | [number, number]>) => {
  const r = bridgePose(bridge().patched, puppet, values);
  if (!r.ok) throw new Error(r.error);
  return r.parts.find((p) => p.name === "Body")!;
};

describe("parameters: save and load", () => {
  it("the plan is valid", () => {
    expect(planProblems(plan)).toEqual([]);
  });

  it("loads every parameter and binding, each bound to the right node", () => {
    expect(structureMismatches(plan, [{ width: 8, height: 12 }, { width: 6, height: 6 }], inspection)).toEqual([]);
    expect(inspection.parameters.map((p) => p.bindings)).toEqual([
      [
        { node: "Head", property: "transform.t.x", setCount: 3 },
        { node: "Head", property: "deform", setCount: 3 },
      ],
      [{ node: "Body", property: "transform.r.z", setCount: 4 }],
    ]);
  });

  it("round trip is lossless, bindings and keypoint values included", () => {
    const written = bridgeDump(bridge().patched, puppet);
    expect(written.ok).toBe(true);
    if (written.ok) expect(canonicalDiff(payload(written.root), payload(inspection.reserialized))).toEqual([]);
  });

  it("the unmodified pinned SDK cannot load it", () => {
    expect(bridgeInspect(bridge().pristine, puppet)).toMatchObject({ ok: false });
  });
});

describe("parameters: the loaded puppet moves", () => {
  // Head quad: (-3,-3) (3,-3) (3,3) (-3,3), placed at (0,-5) in puppet space.
  const REST = [-3, -8, 3, -8, 3, -2, -3, -2];

  it("rests at the defaults", () => {
    expect(head({}).vertices).toEqual(REST);
    expect(head({ "Head X": 0 }).vertices).toEqual(REST);
  });

  it("a value binding and a deform binding both apply at a keypoint", () => {
    // t.x +2 moves all four vertices; deform +1 moves the top two.
    expect(head({ "Head X": 1 })).toMatchObject({ offset: { translation: [2, 0] }, vertices: [0, -8, 6, -8, 5, -2, -1, -2] });
    expect(head({ "Head X": -1 }).vertices).toEqual([-6, -8, 0, -8, 1, -2, -5, -2]);
  });

  it("interpolates linearly between keypoints", () => {
    expect(head({ "Head X": 0.5 }).vertices).toEqual([-1.5, -8, 4.5, -8, 4, -2, -2, -2]);
  });

  it("a 2D parameter rotates the bound part by the interpolated angle", () => {
    const leaning = body({ "Body Lean": [1, 1] });
    expect(leaning.offset.rotation).toBeCloseTo(0.2, 5);
    // Rotation is about the part's origin (0,4): vertex (-4,-6) local -> rotated by 0.2 rad.
    const [x, y] = [-4 * Math.cos(0.2) + 6 * Math.sin(0.2), -4 * Math.sin(0.2) - 6 * Math.cos(0.2) + 4];
    expect(leaning.vertices[0]).toBeCloseTo(x, 3);
    expect(leaning.vertices[1]).toBeCloseTo(y, 3);
    expect(body({ "Body Lean": [0, 0] }).offset.rotation).toBeCloseTo(0, 6);
    expect(head({ "Body Lean": [1, 1] }).vertices).toEqual(REST);
  });
});

describe("parameters: bad plans", () => {
  it("planProblems rejects a grid that does not match the axis points", () => {
    const bad = structuredClone(plan);
    bad.parameters![0]!.bindings[0]!.values.pop();
    expect(planProblems(bad)).toContain("/parameters/0/bindings/0/values must be a 3x2 grid (X by Y axis points)");
  });

  it("planProblems rejects a deform with the wrong vertex count and a deform on a group node", () => {
    const bad = structuredClone(plan);
    bad.parameters![0]!.bindings[1]!.values[0]![0] = [1, 1];
    bad.parameters![1]!.bindings.push({ node: 0, property: "deform", values: [[null, null], [[0, 0], null]] });
    expect(planProblems(bad)).toEqual(
      expect.arrayContaining(["/parameters/0/bindings/1/values/0/0 needs one x,y offset per mesh vertex", "/parameters/1/bindings/1/property deform needs a Part or MeshDeformer"]),
    );
  });

  it("the bridge rejects a property the node does not have", () => {
    const bad = structuredClone(plan);
    bad.parameters![1]!.bindings[0]!.property = "opacity";
    bad.parameters![1]!.bindings[0]!.node = 0;
    const d = tmp();
    writeFileSync(join(d, "plan.json"), JSON.stringify({ ...bad, textures: [] , nodes: [bad.nodes[0]], parameters: [bad.parameters![1]] }));
    const r = bridgeBuild(bridge().patched, join(d, "plan.json"), join(d, "out.inp2"));
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/node has no property opacity/);
  });
});
