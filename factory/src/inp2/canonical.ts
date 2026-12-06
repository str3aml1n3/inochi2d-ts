/**
 * Canonical JSON view of a DataNode tree. Must match the dump format printed
 * by the native bridge (factory/native/source/oracle.d) so the two can be
 * compared structurally in runtime loading tests.
 */
import { crc32 } from "./crc32.js";
import { DataObject, Float32, Int32, UInt32, type DataNode } from "./datanode.js";

export type Canonical =
  | null
  | boolean
  | string
  | { $i32: number }
  | { $u32: number }
  | { $f32: string }
  | { $blob: { length: number; crc32: string } }
  | Canonical[]
  | { $object: [string, Canonical][] };

const hex8 = (n: number): string => (n >>> 0).toString(16).padStart(8, "0");

export function toCanonical(node: DataNode): Canonical {
  if (node === null || typeof node === "boolean" || typeof node === "string") return node;
  if (node instanceof Int32) return { $i32: node.value };
  if (node instanceof UInt32) return { $u32: node.value };
  if (node instanceof Float32) return { $f32: hex8(node.bits) };
  if (node instanceof Uint8Array) return { $blob: { length: node.length, crc32: hex8(crc32(node)) } };
  if (Array.isArray(node)) return node.map(toCanonical);
  if (node instanceof DataObject) return { $object: [...node.entries()].map(([k, v]) => [k, toCanonical(v)]) };
  throw new TypeError("not a DataNode");
}
