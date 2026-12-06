import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { CharacterIR } from "../../src/ir/types.js";
import { planFromIR } from "../../src/plan/from-ir.js";
import { IDLE, idleAnimation } from "../../src/rig/generate.js";
import { planProblems } from "../../src/plan/validate.js";
import { validateIR } from "../../src/ir/validate.js";

const ir = (): CharacterIR => JSON.parse(readFileSync(new URL("../fixtures/characters/minimal/character.json", import.meta.url), "utf8"));
const sizes = [
  { width: 8, height: 12 },
  { width: 6, height: 6 },
];
const plan = () => planFromIR(ir(), sizes, ["t/body.png", "t/head.png"]);

describe("IR -> puppet plan (generated rig)", () => {
  it("groups layers by role: body group at the hips, head group at the neck, one Part per layer", () => {
    const p = plan();
    expect(p.nodes.map((n) => `${n.type}:${n.name}:${n.parent ?? "-"}`)).toEqual([
      "Node:Minimal Test Character:-",
      "Node:Body Group:0",
      "Part:Body:1",
      "Node:Head Group:1",
      "Part:Head:3",
    ]);
    expect(p.textures).toEqual([
      { path: "t/body.png", encoding: "png" },
      { path: "t/head.png", encoding: "png" },
    ]);
    expect(planProblems(p)).toEqual([]);
  });

  it("places groups at their pivots and parts relative to their parent", () => {
    // canvas 16x20: body rect x -4..4, y -2..10 (centre 0,4); head rect x -3..3, y -8..-2 (centre 0,-5)
    expect(plan().nodes.map((n) => n.translation)).toEqual([[0, 0], [0, 10], [0, -6], [0, -12], [0, -3]]);
    const body = plan().nodes[2]!;
    expect(body.type === "Part" && body.mesh.vertices).toEqual([-4, -6, 4, -6, -4, 6, 4, 6]);
  });

  it("puts later IR layers in front (lower zsort is drawn later in Inochi2D)", () => {
    const parts = plan().nodes.filter((n) => n.type === "Part");
    expect(parts.map((n) => [n.name, n.type === "Part" && n.zsort])).toEqual([["Body", 1], ["Head", 0]]);
  });

  it("generates head angle, body angle and breath parameters", () => {
    const params = plan().parameters!;
    expect(params.map((p) => [p.name, p.isVec2, p.bindings.map((b) => `${plan().nodes[b.node]!.name}.${b.property}`)])).toEqual([
      ["Head Angle", true, ["Head Group.transform.t.x", "Head Group.transform.t.y"]],
      ["Body Angle", false, ["Body Group.transform.r.z"]],
      ["Breath", false, ["Body.deform", "Head Group.transform.t.y"]],
    ]);
  });

  it("breath lifts the top of the body and leaves the hips in place", () => {
    const breath = plan().parameters!.find((p) => p.name === "Breath")!;
    // body is 12 tall, rise = 0.02 * 12 = 0.24 (rounded to 1/1024); top vertices at y = -12 in group space.
    const rise = Math.round(0.24 * 1024) / 1024;
    expect(breath.bindings[0]!.values[1]![0]).toEqual([0, -rise, 0, -rise, 0, 0, 0, 0]);
    expect(breath.bindings[1]!.values).toEqual([[0, null], [-rise, null]]);
  });

  it("is a pure function", () => {
    expect(JSON.stringify(plan())).toBe(JSON.stringify(plan()));
  });
});

describe("puppet plan validation", () => {
  const broken: [string, (p: any) => void, RegExp][] = [
    ["unknown node type", (p) => (p.nodes[0].type = "Bone"), /oneOf|const/],
    ["forward parent", (p) => (p.nodes[1].parent = 2), /earlier node/],
    ["index out of range", (p) => (p.nodes[2].mesh.indices[0] = 9), /out of range/],
    ["uv count mismatch", (p) => p.nodes[2].mesh.uvs.push(0, 0), /uvs/],
    ["missing texture", (p) => (p.nodes[2].textures = [5]), /missing texture/],
    ["path traversal", (p) => (p.textures[0].path = "../x.png"), /pattern/],
    ["wrong version", (p) => (p.planVersion = "0.0.9"), /constant/],
  ];
  for (const [name, mutate, msg] of broken) {
    it(`rejects: ${name}`, () => {
      const p = plan();
      mutate(p);
      expect(planProblems(p).join("\n")).toMatch(msg);
    });
  }
});

describe("plan parameters (schema 0.2.0)", () => {
  // The generated Idle animation targets the generated parameters, so it goes too.
  const withParam = (param: object) => {
    const { animations: _idle, ...rest } = plan();
    return { ...rest, parameters: [param] };
  };
  const base = { name: "P", isVec2: false, min: [-1, 0], max: [1, 0], defaults: [0, 0], axisPoints: [[0, 1], [0, 1]] };

  it("accepts a 1D value binding with unset keypoints", () => {
    expect(planProblems(withParam({ ...base, bindings: [{ node: 2, property: "transform.t.y", values: [[1, null], [null, null]] }] }))).toEqual([]);
  });

  it("rejects axis points that do not rise from 0 to 1, and a 1D Y axis other than [0, 1]", () => {
    expect(planProblems(withParam({ ...base, axisPoints: [[0, 0.7, 0.5, 1], [0, 0.5, 1]], bindings: [] }))).toEqual([
      "/parameters/0/axisPoints/0 must rise strictly from 0 to 1",
      "/parameters/0/axisPoints/1 must be [0, 1] for a 1D parameter",
    ]);
  });

  it("rejects defaults outside min..max and bindings that set nothing", () => {
    expect(planProblems(withParam({ ...base, defaults: [2, 0], bindings: [{ node: 1, property: "zSort", values: [[null, null], [null, null]] }] }))).toEqual([
      "/parameters/0/defaults must lie within min..max on axis 0",
      "/parameters/0/bindings/0/values sets no keypoint",
    ]);
  });

  it("rejects unknown properties at the schema level", () => {
    expect(planProblems(withParam({ ...base, bindings: [{ node: 1, property: "transform.q", values: [[0, 0], [0, 0]] }] }))[0]).toMatch(/property/);
  });
});

describe("generated rig: hair physics (chibi fixture)", () => {
  const chibi = () => {
    const ir = JSON.parse(readFileSync(new URL("../fixtures/characters/chibi/character.json", import.meta.url), "utf8")) as CharacterIR;
    const sizes = ir.layers.map((l) => {
      const png = readFileSync(new URL(`../fixtures/characters/chibi/${l.artwork.path}`, import.meta.url));
      return { width: png.readUInt32BE(16), height: png.readUInt32BE(20) };
    });
    return planFromIR(ir, sizes, ir.layers.map((l) => `t/${l.id}.png`));
  };

  it("hangs one pendulum from the top of the hair, linked to Hair Sway", () => {
    const p = chibi();
    expect(planProblems(p)).toEqual([]);
    const physics = p.nodes.filter((n) => n.type === "SimplePhysics");
    expect(physics).toHaveLength(1);
    const node = physics[0]!;
    expect(node.type === "SimplePhysics" && p.parameters![node.parameter]!.name).toBe("Hair Sway");
    expect(p.nodes[node.parent!]!.name).toBe("Head Group");
    // hair: 104x40 at (28,20) on 160x256 -> top centre (0,-108); head group pivot (0,-2)
    expect(node.translation).toEqual([0, -106]);
    expect(node.type === "SimplePhysics" && node.length).toBe(40);
  });

  it("rejects a physics node pointing at a missing or already driven parameter", () => {
    const p = chibi();
    const node = p.nodes.find((n) => n.type === "SimplePhysics")!;
    p.nodes.push({ ...node, name: "Second" });
    expect(planProblems(p).some((m) => /already driven/.test(m))).toBe(true);
    if (node.type === "SimplePhysics") node.parameter = 99;
    expect(planProblems(p).some((m) => /missing parameter/.test(m))).toBe(true);
  });
});

describe("generated Idle animation (ADR-0011)", () => {
  it("animates the generated parameters in one seamless loop", () => {
    const p = plan();
    expect(p.animations).toHaveLength(1);
    const idle = p.animations![0]!;
    expect(idle).toMatchObject({ name: "Idle", length: IDLE.fps * IDLE.seconds });
    expect(planProblems(p)).toEqual([]);
    for (const lane of idle.lanes) {
      expect(lane.keyframes[0]!.frame).toBe(0);
      expect(lane.keyframes.at(-1)!.frame).toBe(idle.length); // the loop seam
      expect(lane.keyframes.at(-1)!.value).toBe(lane.keyframes[0]!.value);
    }
  });

  it("is left out when there are no parameters to animate", () => {
    expect(idleAnimation([])).toEqual([]);
  });
});

describe("generated rig from IR 0.2.0 anatomy (face fixture)", () => {
  const faceIR = (): CharacterIR => {
    const v = validateIR(JSON.parse(readFileSync(new URL("../fixtures/characters/face/character.json", import.meta.url), "utf8")));
    if (!v.ok) throw new Error("face fixture invalid");
    return v.ir;
  };
  const facePlan = () => {
    const ir = faceIR();
    const dims = ir.layers.map((l) => {
      const png = readFileSync(new URL(`../fixtures/characters/face/${l.artwork.path}`, import.meta.url));
      return { width: png.readUInt32BE(16), height: png.readUInt32BE(20) };
    });
    return { ir, plan: planFromIR(ir, dims, ir.layers.map((l) => `t/${l.id}.png`)) };
  };

  it("groups fine roles by region: torso, shirt and neck with the body; ears, eyes and every hair layer with the head", () => {
    const { plan } = facePlan();
    const parentName = (name: string) => plan.nodes[plan.nodes.find((n) => n.name === name)!.parent!]!.name;
    for (const n of ["Torso", "Shirt", "Neck"]) expect(parentName(n)).toBe("Body Group");
    for (const n of ["Left Ear", "Right Iris", "Left Upper Lash", "Back Hair", "Bangs", "Left Side Hair"]) expect(parentName(n)).toBe("Head Group");
    expect(planProblems(plan)).toEqual([]);
  });

  it("one pendulum per hair layer, whatever its kind", () => {
    const { plan } = facePlan();
    expect(plan.nodes.filter((n) => n.type === "SimplePhysics").map((n) => n.name)).toEqual([
      "Back Hair Physics",
      "Right Side Hair Physics",
      "Left Side Hair Physics",
      "Bangs Physics",
    ]);
  });

  it("parallax follows depth: features move with the turn, back hair and ears against it, side hair not at all", () => {
    const { plan } = facePlan();
    const head = plan.parameters!.find((p) => p.name === "Head Angle")!;
    const shiftX = (name: string) => {
      const node = plan.nodes.findIndex((n) => n.name === name);
      const b = head.bindings.find((b) => b.node === node && b.property === "transform.t.x");
      return b ? (b.values[2]![1] as number) : 0;
    };
    expect(shiftX("Left Iris")).toBeGreaterThan(0);
    expect(shiftX("Bangs")).toBeGreaterThan(0);
    expect(shiftX("Back Hair")).toBeLessThan(0);
    expect(shiftX("Left Ear")).toBeLessThan(0);
    expect(shiftX("Back Hair")).toBeLessThan(shiftX("Left Ear"));
    expect(shiftX("Left Side Hair")).toBe(0);
  });
});
