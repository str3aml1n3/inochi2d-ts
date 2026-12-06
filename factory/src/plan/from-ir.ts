/**
 * IR -> build plan. Pure function: no I/O, no randomness.
 *
 * Step-one rig: one group node for the character, one Part per layer, each a
 * textured quad. Coordinates: puppet pixels, canvas centre at the origin,
 * y down. Layers are listed back to front in the IR; Inochi2D draws higher
 * zsort first, so zsort = (layerCount - 1 - index).
 */
import type { CharacterIR } from "../ir/types.js";
import { PLAN_VERSION, type PlanNode, type PuppetPlan } from "./types.js";

export interface LayerSize {
  width: number;
  height: number;
}

/** texturePaths[i] is the plan-relative path of layer i's PNG. */
export function planFromIR(ir: CharacterIR, sizes: LayerSize[], texturePaths: string[]): PuppetPlan {
  if (sizes.length !== ir.layers.length || texturePaths.length !== ir.layers.length) throw new Error("one size and one texture path per layer");
  const nodes: PlanNode[] = [{ type: "Node", name: ir.character.name, translation: [0, 0] }];
  ir.layers.forEach((layer, i) => {
    const { width: w, height: h } = sizes[i]!;
    const hw = w / 2;
    const hh = h / 2;
    nodes.push({
      type: "Part",
      name: layer.name,
      parent: 0,
      translation: [layer.placement.x + hw - ir.canvas.width / 2, layer.placement.y + hh - ir.canvas.height / 2],
      zsort: ir.layers.length - 1 - i,
      textures: [i],
      mesh: {
        vertices: [-hw, -hh, hw, -hh, hw, hh, -hw, hh],
        uvs: [0, 0, 1, 0, 1, 1, 0, 1],
        indices: [0, 1, 2, 2, 3, 0],
      },
    });
  });
  return {
    planVersion: PLAN_VERSION,
    puppet: { name: ir.character.name },
    textures: texturePaths.map((path) => ({ path, encoding: "png" as const })),
    nodes,
  };
}
