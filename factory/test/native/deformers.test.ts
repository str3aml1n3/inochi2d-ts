/**
 * MeshDeformer nodes through the official SDK (ADR-0010): a deformer built in
 * code, with a deform binding on its own mesh, must survive the round trip
 * and warp the Part under it. The checks read the world-space vertices the
 * runtime hands to a renderer.
 */
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import type { Canonical } from "../../src/inp2/canonical.js";
import { bridgeBuild, bridgeDump, bridgeInspect, bridgePose, findBridge, type Bridge, type Inspection } from "../../src/native/bridge.js";
import { canonicalDiff, compileCharacter, structureMismatches } from "../../src/pipeline/compile.js";
import type { PuppetPlan } from "../../src/plan/types.js";
import { planProblems } from "../../src/plan/validate.js";

const IR = fileURLToPath(new URL("../fixtures/characters/minimal/character.json", import.meta.url));
const tmp = () => mkdtempSync(join(tmpdir(), "factory-deformers-"));
const bridge = (): Bridge => {
  const b = findBridge();
  if (!b) throw new Error("native bridge not built: run `npm run native:build` (or set INOCHI_BRIDGE_DIR)");
  return b;
};

let dir: string;
let plan: PuppetPlan;
let puppet: string;
let inspection: Inspection;

beforeAll(() => {
  dir = tmp();
  const base = compileCharacter(IR, { outDir: dir, bridge: bridge() });
  if (!base.ok) throw new Error("minimal character did not compile");
  // Hand-made parameters replace the generated ones, so the generated Idle animation goes too.
  const { animations: _idle, ...generated } = JSON.parse(readFileSync(join(dir, "minimal.plan.json"), "utf8")) as PuppetPlan;
  plan = {
    ...generated,
    nodes: [
      { type: "Node", name: "Rig", translation: [0, 0] },
      // 10x10 square deformer around the 6x6 head, both centred at (0,-5).
      { type: "MeshDeformer", name: "Head Warp", parent: 0, translation: [0, -5], mesh: { vertices: [-5, -5, 5, -5, 5, 5, -5, 5], indices: [0, 1, 2, 2, 3, 0] } },
      { type: "Part", name: "Head", parent: 1, translation: [0, 0], zsort: 0, textures: [1], mesh: { vertices: [-3, -3, 3, -3, 3, 3, -3, 3], uvs: [0, 0, 1, 0, 1, 1, 0, 1], indices: [0, 1, 2, 2, 3, 0] } },
    ],
    parameters: [
      {
        name: "Warp",
        isVec2: false,
        min: [0, 0],
        max: [1, 0],
        defaults: [0, 0],
        axisPoints: [[0, 1], [0, 1]],
        // At Warp=1 the deformer's right edge moves +10 in x.
        bindings: [{ node: 1, property: "deform", values: [[[0, 0, 0, 0, 0, 0, 0, 0], null], [[0, 0, 10, 0, 10, 0, 0, 0], null]] }],
      },
    ],
  };
  writeFileSync(join(dir, "warp.plan.json"), JSON.stringify(plan));
  puppet = join(dir, "warp.inp2");
  const built = bridgeBuild(bridge().patched, join(dir, "warp.plan.json"), puppet);
  if (built.status !== 0) throw new Error(`bridge build failed: ${built.stderr}`);
  const loaded = bridgeInspect(bridge().patched, puppet);
  if (!loaded.ok) throw new Error(`load failed: ${loaded.error}`);
  inspection = loaded.inspection;
});

const payload = (root: Canonical) => (root as { $object: [string, Canonical][] }).$object.find(([k]) => k === "INP_SECT")![1];
const head = (values: Record<string, number>) => {
  const r = bridgePose(bridge().patched, puppet, values);
  if (!r.ok) throw new Error(r.error);
  return r.parts.find((p) => p.name === "Head")!.vertices;
};

describe("MeshDeformer: save and load", () => {
  it("the plan is valid", () => {
    expect(planProblems(plan)).toEqual([]);
  });

  it("loads the deformer, its mesh and its binding", () => {
    expect(structureMismatches(plan, [{ width: 8, height: 12 }, { width: 6, height: 6 }], inspection)).toEqual([]);
    expect(inspection.parameters[0]!.bindings).toEqual([{ node: "Head Warp", property: "deform", setCount: 2 }]);
  });

  it("round trip is lossless", () => {
    const written = bridgeDump(bridge().patched, puppet);
    expect(written.ok).toBe(true);
    if (written.ok) expect(canonicalDiff(payload(written.root), payload(inspection.reserialized))).toEqual([]);
  });
});

describe("MeshDeformer: the loaded deformer warps its child", () => {
  const REST = [-3, -8, 3, -8, 3, -2, -3, -2];

  it("leaves the child at rest at the default", () => {
    expect(head({ Warp: 0 })).toEqual(REST);
  });

  it("drags the child with its moved edge by barycentric weight", () => {
    // A child vertex at x=-3 is 20% of the way across the 10-wide deformer,
    // so it moves 0.2*10 = 2; x=3 is 80% across and moves 8.
    const v = head({ Warp: 1 });
    const expected = [-1, -8, 11, -8, 11, -2, -1, -2];
    v.forEach((x, i) => expect(x).toBeCloseTo(expected[i]!, 3));
  });

  it("interpolates the warp between keypoints", () => {
    const v = head({ Warp: 0.5 });
    const expected = [-2, -8, 7, -8, 7, -2, -2, -2];
    v.forEach((x, i) => expect(x).toBeCloseTo(expected[i]!, 3));
  });
});

describe("MeshDeformer: bad plans", () => {
  it("planProblems rejects a deformer mesh with an out-of-range index", () => {
    const bad = structuredClone(plan);
    (bad.nodes[1] as { mesh: { indices: number[] } }).mesh.indices[0] = 9;
    expect(planProblems(bad).join("\n")).toMatch(/nodes\/1\/mesh/);
  });
});
