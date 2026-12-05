/**
 * INP2 encoder.
 *
 * Byte layout follows tech-docs/inp2.md and is verified byte-for-byte against
 * streams produced by the official writer
 * (modules/inp/source/inp/format/inp2/writer.d) in test/fixtures/official-writer.
 *
 * Where the official writer silently degrades data (truncating keys over 255
 * bytes, overflowing 24-bit container counts), this encoder throws instead.
 */
import {
  EXTENDED_LENGTH_META,
  INP2_MAGIC,
  MAX_CONTAINER_COUNT,
  MAX_INLINE_LENGTH,
  MAX_KEY_BYTES,
  Tag,
} from "./constants.js";
import { crc32 } from "./crc32.js";
import { DataObject, Float32, Int32, UInt32, type DataNode } from "./datanode.js";

export class INP2EncodeError extends Error {
  constructor(
    message: string,
    readonly path: string,
  ) {
    super(`${message} (at ${path})`);
    this.name = "INP2EncodeError";
  }
}

class ByteSink {
  #buf = new Uint8Array(1024);
  #view = new DataView(this.#buf.buffer);
  length = 0;

  #reserve(n: number): void {
    if (this.length + n <= this.#buf.length) return;
    let cap = this.#buf.length * 2;
    while (cap < this.length + n) cap *= 2;
    const next = new Uint8Array(cap);
    next.set(this.#buf.subarray(0, this.length));
    this.#buf = next;
    this.#view = new DataView(next.buffer);
  }
  u32(v: number): void {
    this.#reserve(4);
    this.#view.setUint32(this.length, v >>> 0, true);
    this.length += 4;
  }
  i32(v: number): void {
    this.#reserve(4);
    this.#view.setInt32(this.length, v, true);
    this.length += 4;
  }
  bytes(b: Uint8Array): void {
    this.#reserve(b.length);
    this.#buf.set(b, this.length);
    this.length += b.length;
  }
  /**
   * Pads after a string, key or blob payload. The official writer pads to
   * `nu_alignup(pos, 4)`, and numem's nu_alignup returns pos + 4 when pos is
   * already aligned, so the padding is always 1..4 bytes, never 0. The official
   * reader realigns the same way, so this is the on-disk format. See ADR-0004.
   */
  padVariable(): void {
    const pad = 4 - (this.length % 4);
    this.#reserve(pad);
    this.#buf.fill(0, this.length, this.length + pad);
    this.length += pad;
  }
  result(): Uint8Array {
    return this.#buf.slice(0, this.length);
  }
}

const utf8 = new TextEncoder();

function tagWithMeta(tag: number, meta: number): number {
  return ((meta << 8) | tag) >>> 0;
}

function writeSized(sink: ByteSink, tag: number, payload: Uint8Array): void {
  if (payload.length > MAX_INLINE_LENGTH) {
    sink.u32(tagWithMeta(tag, EXTENDED_LENGTH_META));
    sink.u32(payload.length);
  } else {
    sink.u32(tagWithMeta(tag, payload.length));
  }
  sink.bytes(payload);
  sink.padVariable();
}

function writeNode(sink: ByteSink, node: DataNode, path: string): void {
  if (node === null) {
    sink.u32(Tag.Nil);
  } else if (typeof node === "boolean") {
    sink.u32(Tag.Bool);
    sink.u32(node ? 1 : 0);
  } else if (typeof node === "string") {
    writeSized(sink, Tag.String, utf8.encode(node));
  } else if (node instanceof Int32) {
    sink.u32(Tag.Int);
    sink.i32(node.value);
  } else if (node instanceof UInt32) {
    sink.u32(Tag.UInt);
    sink.u32(node.value);
  } else if (node instanceof Float32) {
    sink.u32(Tag.Float);
    sink.u32(node.bits);
  } else if (node instanceof Uint8Array) {
    writeSized(sink, Tag.Blob, node);
    sink.u32(crc32(node));
  } else if (Array.isArray(node)) {
    if (node.length > MAX_CONTAINER_COUNT) throw new INP2EncodeError(`array has ${node.length} elements, max ${MAX_CONTAINER_COUNT}`, path);
    sink.u32(tagWithMeta(Tag.ArrayBegin, node.length));
    node.forEach((child, i) => writeNode(sink, child, `${path}[${i}]`));
    sink.u32(Tag.ArrayEnd);
  } else if (node instanceof DataObject) {
    if (node.size > MAX_CONTAINER_COUNT) throw new INP2EncodeError(`object has ${node.size} keys, max ${MAX_CONTAINER_COUNT}`, path);
    sink.u32(tagWithMeta(Tag.ObjectBegin, node.size));
    for (const [key, value] of node.entries()) {
      const keyBytes = utf8.encode(key);
      if (keyBytes.length > MAX_KEY_BYTES) {
        throw new INP2EncodeError(`key is ${keyBytes.length} UTF-8 bytes, max ${MAX_KEY_BYTES}`, `${path}.${key.slice(0, 32)}…`);
      }
      sink.u32(tagWithMeta(Tag.Key, keyBytes.length));
      sink.bytes(keyBytes);
      sink.padVariable();
      writeNode(sink, value, `${path}.${key}`);
    }
    sink.u32(Tag.ObjectEnd);
  } else {
    const kind = typeof node === "number" ? "bare number (wrap it in i32/u32/f32)" : typeof node;
    throw new INP2EncodeError(`unsupported value: ${kind}`, path);
  }
}

/** Encodes a DataNode tree as a complete INP2 stream (magic + root node). */
export function encodeINP2(root: DataNode): Uint8Array {
  const sink = new ByteSink();
  sink.bytes(utf8.encode(INP2_MAGIC));
  writeNode(sink, root, "$");
  return sink.result();
}
