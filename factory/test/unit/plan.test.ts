import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { CharacterIR } from "../../src/ir/types.js";
import { planFromIR } from "../../src/plan/from-ir.js";
import { planProblems } from "../../src/plan/validate.js";

const ir = (): CharacterIR => JSON.parse(readFileSync(new URL("../fixtures/characters/minimal/character.json", import.meta.url), "utf8"));
const sizes = [
  { width: 8, height: 12 },
  { width: 6, height: 6 },
];
const plan = () => planFromIR(ir(), sizes, ["t/body.png", "t/head.png"]);

describe("IR -> puppet plan", () => {
  it("makes one group node and one textured quad Part per layer", () => {
    const p = plan();
    expect(p.nodes.map((n) => `${n.type}:${n.name}`)).toEqual(["Node:Minimal Test Character", "Part:Body", "Part:Head"]);
    expect(p.textures).toEqual([
      { path: "t/body.png", encoding: "png" },
      { path: "t/head.png", encoding: "png" },
    ]);
    expect(planProblems(p)).toEqual([]);
  });

  it("centres each quad on its layer, relative to the canvas centre", () => {
    const body = plan().nodes[1]!;
    // canvas 16x20, body 8x12 at (4,8): centre (8,14) -> (0,4)
    expect(body.translation).toEqual([0, 4]);
    expect(body.type === "Part" && body.mesh.vertices).toEqual([-4, -6, 4, -6, 4, 6, -4, 6]);
  });

  it("puts later IR layers in front (lower zsort is drawn later in Inochi2D)", () => {
    const [, body, head] = plan().nodes;
    expect(body?.type === "Part" && head?.type === "Part" && body.zsort > head.zsort).toBe(true);
  });

  it("is a pure function", () => {
    expect(JSON.stringify(plan())).toBe(JSON.stringify(plan()));
  });
});

describe("puppet plan validation", () => {
  const broken: [string, (p: any) => void, RegExp][] = [
    ["unknown node type", (p) => (p.nodes[0].type = "Bone"), /oneOf|const/],
    ["forward parent", (p) => (p.nodes[1].parent = 2), /earlier node/],
    ["index out of range", (p) => (p.nodes[1].mesh.indices[0] = 9), /out of range/],
    ["uv count mismatch", (p) => p.nodes[1].mesh.uvs.push(0, 0), /uvs/],
    ["missing texture", (p) => (p.nodes[1].textures = [5]), /missing texture/],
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
