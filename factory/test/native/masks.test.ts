/**
 * Masks and draw order through the official SDK (ADR-0012). Masks are
 * written with the SDK's MaskBinding serializer and resolved by the runtime;
 * the DrawList produced by the official Puppet.draw shows what a renderer
 * would be told to do: the order of draws, mask definitions and masked draws.
 */
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import type { Canonical } from "../../src/inp2/canonical.js";
import { bridgeBuild, bridgeDraw, bridgeDump, bridgeInspect, findBridge, type Bridge, type Inspection } from "../../src/native/bridge.js";
import { canonicalDiff, compileCharacter, drawCheck, structureMismatches } from "../../src/pipeline/compile.js";
import type { PlanPart, PuppetPlan } from "../../src/plan/types.js";
import { planProblems } from "../../src/plan/validate.js";

const IR = fileURLToPath(new URL("../fixtures/characters/minimal/character.json", import.meta.url));
const bridge = (): Bridge => {
  const b = findBridge();
  if (!b) throw new Error("native bridge not built: run `npm run native:build` (or set INOCHI_BRIDGE_DIR)");
  return b;
};
const quad = (hw: number, hh: number) => ({ vertices: [-hw, -hh, hw, -hh, hw, hh, -hw, hh], uvs: [0, 0, 1, 0, 1, 1, 0, 1], indices: [0, 1, 2, 2, 3, 0] });

let dir: string;
let base: Omit<PuppetPlan, "nodes">;
const build = (name: string, nodes: PuppetPlan["nodes"]): { plan: PuppetPlan; file: string } => {
  const plan = { ...base, nodes } as PuppetPlan;
  writeFileSync(join(dir, `${name}.plan.json`), JSON.stringify(plan));
  const file = join(dir, `${name}.inp2`);
  const built = bridgeBuild(bridge().patched, join(dir, `${name}.plan.json`), file);
  if (built.status !== 0) throw new Error(`bridge build failed: ${built.stderr}`);
  return { plan, file };
};

let masked: { plan: PuppetPlan; file: string };
let inspection: Inspection;

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "factory-masks-"));
  const compiled = compileCharacter(IR, { outDir: dir, bridge: bridge() });
  if (!compiled.ok) throw new Error("minimal character did not compile");
  const { animations: _a, parameters: _p, nodes: _n, ...rest } = JSON.parse(readFileSync(join(dir, "minimal.plan.json"), "utf8")) as PuppetPlan;
  base = rest;
  masked = build("masked", [
    { type: "Node", name: "Rig", translation: [0, 0] },
    { type: "Part", name: "Eye White", parent: 0, translation: [0, 0], zsort: 2, textures: [0], mesh: quad(4, 6) },
    { type: "Part", name: "Iris", parent: 0, translation: [2, 0], zsort: 1, textures: [1], mesh: quad(3, 3), masks: [{ source: 1, mode: "mask" }] },
    { type: "Part", name: "Shine", parent: 0, translation: [0, 0], zsort: 0, textures: [1], mesh: quad(3, 3), masks: [{ source: 1, mode: "dodge" }, { source: 2, mode: "mask" }] },
  ]);
  const loaded = bridgeInspect(bridge().patched, masked.file);
  if (!loaded.ok) throw new Error(loaded.error);
  inspection = loaded.inspection;
});

const payload = (root: Canonical) => (root as { $object: [string, Canonical][] }).$object.find(([k]) => k === "INP_SECT")![1];

describe("masks: save and load", () => {
  it("the plan is valid", () => {
    expect(planProblems(masked.plan)).toEqual([]);
  });

  it("the runtime resolves every mask to its source, with its mode (dodge needs patch 0014)", () => {
    expect(structureMismatches(masked.plan, [{ width: 8, height: 12 }, { width: 6, height: 6 }], inspection)).toEqual([]);
    const shine = inspection.root.children[0]!.children[2]!;
    expect(shine.masks).toEqual([
      { source: "Eye White", mode: "dodge" },
      { source: "Iris", mode: "mask" },
    ]);
  });

  it("round trip is lossless", () => {
    const written = bridgeDump(bridge().patched, masked.file);
    if (!written.ok) throw new Error(written.error);
    expect(canonicalDiff(payload(written.root), payload(inspection.reserialized))).toEqual([]);
  });
});

describe("masks: the runtime's draw list", () => {
  it("defines each mask from its source right before the masked draw", () => {
    const r = bridgeDraw(bridge().patched, masked.file);
    if (!r.ok) throw new Error(r.error);
    expect(r.commands.map((c) => [c.part, c.state, c.mask, c.elements])).toEqual([
      ["Eye White", "normal", "none", 6],
      ["Eye White", "defineMask", "mask", 6],
      ["Iris", "maskedDraw", "none", 6],
      ["Eye White", "defineMask", "dodge", 6],
      ["Iris", "defineMask", "mask", 6],
      ["Shine", "maskedDraw", "none", 6],
    ]);
  });

  it("draw-check accepts it", () => {
    expect(drawCheck(bridge().patched, masked.file, masked.plan).problems).toEqual([]);
  });
});

describe("draw order (patch 0016) and first-frame draw slots (patch 0015)", () => {
  const zs = [3, 0, 4, 1, 2, -1, 5];
  let ordered: { plan: PuppetPlan; file: string };
  beforeAll(() => {
    ordered = build("ordered", [
      { type: "Node", name: "Rig", translation: [0, 0] },
      ...zs.map((z): PlanPart => ({ type: "Part", name: `Z${z}`, parent: 0, translation: [0, 0], zsort: z, textures: [1], mesh: quad(3, 3) })),
    ]);
  });

  it("draws from the highest zsort to the lowest, whatever the tree order", () => {
    const r = bridgeDraw(bridge().patched, ordered.file);
    if (!r.ok) throw new Error(r.error);
    expect(r.commands.map((c) => c.part)).toEqual(["Z5", "Z4", "Z3", "Z2", "Z1", "Z0", "Z-1"]);
  });

  it("every part's first-frame draw command carries its own index range", () => {
    const r = bridgeDraw(bridge().patched, ordered.file);
    if (!r.ok) throw new Error(r.error);
    expect(r.commands.every((c) => c.elements === 6)).toBe(true);
    expect(drawCheck(bridge().patched, ordered.file, ordered.plan).problems).toEqual([]);
  });

  it("group nodes are written with zsort 0, not the SDK's NaN default", () => {
    const written = bridgeDump(bridge().patched, ordered.file);
    if (!written.ok) throw new Error(written.error);
    const zsorts: string[] = [];
    const walk = (n: Canonical) => {
      if (n && typeof n === "object" && "$object" in n) {
        for (const [k, v] of (n as { $object: [string, Canonical][] }).$object) {
          if (k === "zsort") zsorts.push(JSON.stringify(v));
          walk(v);
        }
      } else if (Array.isArray(n)) n.forEach(walk);
      else if (n && typeof n === "object" && "$array" in n) (n as { $array: Canonical[] }).$array.forEach(walk);
    };
    walk(payload(written.root));
    expect(zsorts.length).toBe(9); // puppet root, Rig, 7 parts
    expect(zsorts.some((z) => z.includes("7fc00000"))).toBe(false);
  });
});

describe("masks: bad plans", () => {
  it("planProblems rejects a later, non-Part or duplicate mask source", () => {
    const bad = structuredClone(masked.plan);
    (bad.nodes[1] as PlanPart).masks = [{ source: 2, mode: "mask" }];
    (bad.nodes[2] as PlanPart).masks = [{ source: 0, mode: "mask" }];
    (bad.nodes[3] as PlanPart).masks = [{ source: 1, mode: "mask" }, { source: 1, mode: "dodge" }];
    expect(planProblems(bad)).toEqual([
      "/nodes/1/masks/0/source must reference an earlier Part",
      "/nodes/2/masks/0/source must reference an earlier Part",
      "/nodes/3/masks/1/source duplicates another mask",
    ]);
  });
});
