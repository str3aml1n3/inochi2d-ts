import { describe, expect, it } from "vitest";
import {
  DataObject,
  INP2DecodeError,
  INP2EncodeError,
  crc32,
  decodeINP2,
  encodeINP2,
  f32,
  i32,
  obj,
  toCanonical,
  u32,
  type DataNode,
} from "../../src/inp2/index.js";

const words = (...u: number[]) => {
  const b = new Uint8Array(u.length * 4);
  const v = new DataView(b.buffer);
  u.forEach((x, i) => v.setUint32(i * 4, x >>> 0, true));
  return b;
};
const concat = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
};
const MAGIC = new TextEncoder().encode("TRNSRTS2");

/** Small seeded PRNG so the round-trip fuzz is reproducible. */
function mulberry32(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randomTree(rand: () => number, depth: number): DataNode {
  const pick = Math.floor(rand() * (depth > 3 ? 7 : 9));
  const str = () => Array.from({ length: Math.floor(rand() * 9) }, () => String.fromCharCode(0x61 + Math.floor(rand() * 26))).join("") + (rand() < 0.2 ? "é漢" : "");
  switch (pick) {
    case 0: return null;
    case 1: return rand() < 0.5;
    case 2: return i32(Math.floor(rand() * 2 ** 32) - 2 ** 31);
    case 3: return u32(Math.floor(rand() * 2 ** 32));
    case 4: return f32((rand() - 0.5) * 1e6);
    case 5: return str();
    case 6: return Uint8Array.from({ length: Math.floor(rand() * 11) }, () => Math.floor(rand() * 256));
    case 7: return Array.from({ length: Math.floor(rand() * 4) }, () => randomTree(rand, depth + 1));
    default: {
      const o = new DataObject();
      const n = Math.floor(rand() * 4);
      for (let i = 0; i < n; i++) o.set(`k${i}_${str()}`, randomTree(rand, depth + 1));
      return o;
    }
  }
}

describe("crc32", () => {
  it("matches the ISO-3309 reference vectors", () => {
    expect(crc32(new TextEncoder().encode("The quick brown fox jumps over the lazy dog"))).toBe(0x414fa339);
    expect(crc32(new TextEncoder().encode("Hello, world!"))).toBe(0xebe6c6e6); // tech-docs/inp2.md example
  });
});

describe("INP2 round trip", () => {
  it("decode(encode(x)) == x for 500 seeded random trees", () => {
    const rand = mulberry32(0x5eed);
    for (let i = 0; i < 500; i++) {
      const tree = randomTree(rand, 0);
      const bytes = encodeINP2(tree);
      expect(bytes.length % 4).toBe(0);
      expect(toCanonical(decodeINP2(bytes))).toEqual(toCanonical(tree));
    }
  });

  it("uses the out-of-line length form above 0xFFFFFE bytes", () => {
    const big = new Uint8Array(0xffffff);
    const bytes = encodeINP2(big);
    const v = new DataView(bytes.buffer);
    expect(v.getUint32(8, true)).toBe(0xffffff06);
    expect(v.getUint32(12, true)).toBe(0xffffff);
    expect((decodeINP2(bytes) as Uint8Array).length).toBe(0xffffff);
  });

  it("preserves float32 bit patterns, including NaN payloads and -0", () => {
    for (const bits of [0x7fc00001, 0x80000000, 0x3fc00000, 0x7f800000]) {
      const dv = new DataView(new ArrayBuffer(4));
      dv.setUint32(0, bits, true);
      const node = obj({ f: f32(dv.getFloat32(0, true)) });
      expect(toCanonical(decodeINP2(encodeINP2(node)))).toEqual(toCanonical(node));
    }
  });
});

describe("encoder refuses instead of silently degrading", () => {
  it("rejects bare JS numbers", () => {
    expect(() => encodeINP2(obj({ n: 1 as unknown as DataNode }))).toThrow(INP2EncodeError);
  });
  it("rejects keys over 255 UTF-8 bytes (the official writer truncates them)", () => {
    expect(() => encodeINP2(new DataObject([["ж".repeat(128), null]]))).toThrow(/256 UTF-8 bytes/);
  });
  it("rejects out-of-range integers", () => {
    expect(() => i32(2 ** 31)).toThrow(RangeError);
    expect(() => u32(-1)).toThrow(RangeError);
  });
  it("obj() refuses integer-like keys that JS would reorder", () => {
    expect(() => obj({ b: null, "1": null })).toThrow(/reordered/);
  });
});

describe("strict decoder diagnostics", () => {
  const cases: [string, Uint8Array, RegExp][] = [
    ["bad magic", concat(new TextEncoder().encode("NOTINP22"), words(0)), /bad magic/],
    ["INP1 stream", concat(new TextEncoder().encode("TRNSRTS\0"), words(0)), /INP1/],
    ["truncated", concat(MAGIC, words(0x02)), /unexpected end/],
    ["trailing bytes", concat(MAGIC, words(0x00, 0x00)), /trailing bytes/],
    ["unknown tag", concat(MAGIC, words(0x07)), /unknown or misplaced tag 0x07/],
    ["bool must be 0/1", concat(MAGIC, words(0x01, 2)), /boolean value/],
    ["array ended early", concat(MAGIC, words(0x10 | (2 << 8), 0x00, 0x11)), /declared 2 elements but ended after 1/],
    ["missing array end", concat(MAGIC, words(0x10 | (1 << 8), 0x00, 0x00)), /array end sentinel/],
    ["missing key tag", concat(MAGIC, words(0x12 | (1 << 8), 0x02, 1, 0x13)), /expected key tag/],
    ["duplicate key", concat(MAGIC, words(0x12 | (2 << 8), 0xf0 | (1 << 8)), new TextEncoder().encode("a\0\0\0"), words(0x00, 0xf0 | (1 << 8)), new TextEncoder().encode("a\0\0\0"), words(0x00, 0x13)), /duplicate key/],
    ["non-zero padding", concat(MAGIC, words(0x05 | (1 << 8)), Uint8Array.of(0x61, 0, 1, 0)), /non-zero padding/],
    ["blob CRC mismatch", concat(MAGIC, words(0x06 | (1 << 8)), Uint8Array.of(0x61, 0, 0, 0), words(0xdeadbeef)), /CRC-32 mismatch/],
  ];
  for (const [name, bytes, msg] of cases) {
    it(name, () => {
      let err: unknown;
      try {
        decodeINP2(bytes);
      } catch (e) {
        err = e;
      }
      expect(err).toBeInstanceOf(INP2DecodeError);
      expect((err as Error).message).toMatch(msg);
      expect((err as INP2DecodeError).offset).toBeGreaterThanOrEqual(0);
    });
  }
});
