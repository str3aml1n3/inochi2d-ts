/**
 * Strict INP2 decoder.
 *
 * Implements tech-docs/inp2.md exactly. It is stricter than the official
 * reader at the pinned commit (see docs/decisions/0006-pinned-sdk-defects-and-patches.md):
 * it consumes array/object end sentinels, decodes booleans, verifies blob CRCs,
 * requires zero padding, refuses duplicate keys and trailing bytes.
 * It independently verifies every stream the official SDK writes for us.
 */
import { EXTENDED_LENGTH_META, INP1_MAGIC, INP2_MAGIC, META_MASK, TAG_MASK, Tag } from "./constants.js";
import { crc32 } from "./crc32.js";
import { DataObject, Float32, Int32, UInt32, type DataNode } from "./datanode.js";

export class INP2DecodeError extends Error {
  constructor(
    readonly reason: string,
    readonly offset: number,
  ) {
    super(`${reason} (at byte ${offset})`);
    this.name = "INP2DecodeError";
  }
}

const utf8 = new TextDecoder("utf-8", { fatal: true });

class Reader {
  readonly view: DataView;
  pos = 0;
  constructor(readonly bytes: Uint8Array) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }
  fail(reason: string, at = this.pos): never {
    throw new INP2DecodeError(reason, at);
  }
  need(n: number): void {
    if (this.pos + n > this.bytes.length) this.fail(`unexpected end of stream (need ${n} bytes)`);
  }
  u32(): number {
    this.need(4);
    const v = this.view.getUint32(this.pos, true);
    this.pos += 4;
    return v;
  }
  peekU32(): number {
    this.need(4);
    return this.view.getUint32(this.pos, true);
  }
  take(n: number): Uint8Array {
    this.need(n);
    const out = this.bytes.slice(this.pos, this.pos + n);
    this.pos += n;
    return out;
  }
  /** Padding after strings, keys and blobs is always 1..4 bytes (see encode.ts padVariable, ADR-0004). */
  skipPadding(): void {
    const pad = 4 - (this.pos % 4);
    this.need(pad);
    for (let i = 0; i < pad; i++) {
      if (this.bytes[this.pos + i] !== 0) this.fail("non-zero padding byte", this.pos + i);
    }
    this.pos += pad;
  }
  text(n: number): string {
    const at = this.pos;
    const raw = this.take(n);
    try {
      return utf8.decode(raw);
    } catch {
      return this.fail("invalid UTF-8", at);
    }
  }
}

function sizedLength(r: Reader, tag: number): number {
  const meta = (tag & META_MASK) >>> 8;
  return meta === EXTENDED_LENGTH_META ? r.u32() : meta;
}

function readNode(r: Reader): DataNode {
  const at = r.pos;
  const tag = r.u32();
  const kind = tag & TAG_MASK;
  switch (kind) {
    case Tag.Nil:
      return null;
    case Tag.Bool: {
      const v = r.u32();
      if (v !== 0 && v !== 1) r.fail(`boolean value must be 0 or 1, got ${v}`, at + 4);
      return v === 1;
    }
    case Tag.Int:
      return new Int32(r.u32() | 0);
    case Tag.UInt:
      return new UInt32(r.u32());
    case Tag.Float:
      return Float32.fromBits(r.u32());
    case Tag.String: {
      const len = sizedLength(r, tag);
      const s = r.text(len);
      r.skipPadding();
      return s;
    }
    case Tag.Blob: {
      const len = sizedLength(r, tag);
      const data = r.take(len);
      r.skipPadding();
      const crcAt = r.pos;
      const crc = r.u32();
      if (crc !== crc32(data)) r.fail(`blob CRC-32 mismatch: stored ${crc.toString(16)}, computed ${crc32(data).toString(16)}`, crcAt);
      return data;
    }
    case Tag.ArrayBegin: {
      const count = tag >>> 8;
      const out: DataNode[] = [];
      for (let i = 0; i < count; i++) {
        if ((r.peekU32() & TAG_MASK) === Tag.ArrayEnd) r.fail(`array declared ${count} elements but ended after ${i}`);
        out.push(readNode(r));
      }
      const endAt = r.pos;
      if ((r.u32() & TAG_MASK) !== Tag.ArrayEnd) r.fail(`expected array end sentinel after ${count} elements`, endAt);
      return out;
    }
    case Tag.ObjectBegin: {
      const count = tag >>> 8;
      const out = new DataObject();
      for (let i = 0; i < count; i++) {
        const keyAt = r.pos;
        const keyTag = r.u32();
        if ((keyTag & TAG_MASK) !== Tag.Key) r.fail(`expected key tag in object (entry ${i} of ${count})`, keyAt);
        const key = r.text(keyTag >>> 8);
        r.skipPadding();
        if (out.has(key)) r.fail(`duplicate key ${JSON.stringify(key)}`, keyAt);
        out.set(key, readNode(r));
      }
      const endAt = r.pos;
      if ((r.u32() & TAG_MASK) !== Tag.ObjectEnd) r.fail(`expected object end sentinel after ${count} entries`, endAt);
      return out;
    }
    default:
      return r.fail(`unknown or misplaced tag 0x${kind.toString(16).padStart(2, "0")}`, at);
  }
}

/** Decodes a complete INP2 stream. Throws INP2DecodeError with a byte offset on any defect. */
export function decodeINP2(bytes: Uint8Array): DataNode {
  if (bytes.length < 8) throw new INP2DecodeError("stream shorter than magic", 0);
  const magic = String.fromCharCode(...bytes.subarray(0, 8));
  if (magic === INP1_MAGIC) throw new INP2DecodeError("stream is INP1 (TRNSRTS\\0), not INP2; INP1 is not supported", 0);
  if (magic !== INP2_MAGIC) throw new INP2DecodeError("bad magic, expected TRNSRTS2", 0);
  const r = new Reader(bytes);
  r.pos = 8;
  const root = readNode(r);
  if (r.pos !== bytes.length) r.fail(`${bytes.length - r.pos} trailing bytes after root node`);
  return root;
}
