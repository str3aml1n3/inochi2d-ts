/**
 * Builds the INP2 puppet container (root DataNode) from already-encoded inputs.
 * This module knows the serialization format only; it knows nothing about
 * artwork generation, geometry or rigging (requirement 6).
 */
import { DataObject, u32, type DataNode } from "../inp2/index.js";
import { FIELD_REGISTRY, TextureEncoding } from "./fields.js";

export interface PuppetTextureInput {
  encoding: keyof typeof TextureEncoding;
  data: Uint8Array;
}

export interface PuppetContainerInput {
  name: string;
  textures: PuppetTextureInput[];
}

export function buildPuppetContainer(input: PuppetContainerInput): DataObject {
  const textures: DataNode[] = input.textures.map((t, i) => {
    if (t.encoding !== "PNG") throw new Error(`texture ${i}: only PNG textures are produced in this milestone (got ${t.encoding})`);
    if (t.data.length === 0) throw new Error(`texture ${i}: empty texture data (the official loader would skip it)`);
    return new DataObject([
      ["encoding", u32(TextureEncoding[t.encoding])],
      ["data", t.data],
    ]);
  });
  return new DataObject([
    ["INP_SECT", new DataObject([["properties", new DataObject([["name", input.name]])]])],
    ["TEX_SECT", textures],
  ]);
}

/** Returns every emitted key that is not in FIELD_REGISTRY, as "path.key". */
export function unregisteredFields(root: DataNode): string[] {
  const bad: string[] = [];
  const walk = (node: DataNode, path: string): void => {
    if (Array.isArray(node)) {
      node.forEach((child) => walk(child, `${path}[]`));
    } else if (node instanceof DataObject) {
      const allowed = FIELD_REGISTRY[path] ?? {};
      for (const [key, value] of node.entries()) {
        if (!(key in allowed)) bad.push(`${path}.${key}`);
        walk(value, `${path}.${key}`);
      }
    }
  };
  walk(root, "$");
  return bad;
}
