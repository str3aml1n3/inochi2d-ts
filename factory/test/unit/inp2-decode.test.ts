import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { INP2DecodeError, crc32, decodeINP2, f32, i32, toCanonical, u32 } from "../../src/inp2/index.js";
import { GOLDEN_CASES } from "../fixtures/golden-cases.js";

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
const text = (s: string) => new TextEncoder().encode(s);
const MAGIC = text("TRNSRTS2");

describe("crc32", () => {
  it("matches the ISO-3309 reference vectors", () => {
    expect(crc32(text("The quick brown fox jumps over the lazy dog"))).toBe(0x414fa339);
    expect(crc32(text("Hello, world!"))).toBe(0xebe6c6e6); // tech-docs/inp2.md example
  });
});

describe("strict decoder reads streams written by the official writer", () => {
  for (const [name, node] of Object.entries(GOLDEN_CASES)) {
    it(name, () => {
      const bytes = new Uint8Array(readFileSync(new URL(`../fixtures/official-writer/${name}.inp2`, import.meta.url)));
      expect(toCanonical(decodeINP2(bytes))).toEqual(toCanonical(node));
    });
  }
});

describe("strict decoder", () => {
  it("decodes scalars and the out-of-line length form", () => {
    expect(toCanonical(decodeINP2(concat(MAGIC, words(0x02, 0xffffffff))))).toEqual(toCanonical(i32(-1)));
    expect(toCanonical(decodeINP2(concat(MAGIC, words(0x03, 7))))).toEqual(toCanonical(u32(7)));
    expect(toCanonical(decodeINP2(concat(MAGIC, words(0x04, 0x3fc00000))))).toEqual(toCanonical(f32(1.5)));
    const big = decodeINP2(concat(MAGIC, words(0xffffff05, 3), text("abc\0")));
    expect(big).toBe("abc");
  });

  it("requires 1..4 padding bytes after an aligned string, as the official writer emits (ADR-0004)", () => {
    expect(decodeINP2(concat(MAGIC, words(0x05 | (4 << 8)), text("abcd"), words(0)))).toBe("abcd");
    expect(() => decodeINP2(concat(MAGIC, words(0x05 | (4 << 8)), text("abcd")))).toThrow(INP2DecodeError);
  });

  const cases: [string, Uint8Array, RegExp][] = [
    ["bad magic", concat(text("NOTINP22"), words(0)), /bad magic/],
    ["INP1 stream", concat(text("TRNSRTS\0"), words(0)), /INP1/],
    ["truncated", concat(MAGIC, words(0x02)), /unexpected end/],
    ["trailing bytes", concat(MAGIC, words(0x00, 0x00)), /trailing bytes/],
    ["unknown tag", concat(MAGIC, words(0x07)), /unknown or misplaced tag 0x07/],
    ["bool must be 0/1", concat(MAGIC, words(0x01, 2)), /boolean value/],
    ["array ended early", concat(MAGIC, words(0x10 | (2 << 8), 0x00, 0x11)), /declared 2 elements but ended after 1/],
    ["missing array end", concat(MAGIC, words(0x10 | (1 << 8), 0x00, 0x00)), /array end sentinel/],
    ["missing key tag", concat(MAGIC, words(0x12 | (1 << 8), 0x02, 1, 0x13)), /expected key tag/],
    ["duplicate key", concat(MAGIC, words(0x12 | (2 << 8), 0xf0 | (1 << 8)), text("a\0\0\0"), words(0x00, 0xf0 | (1 << 8)), text("a\0\0\0"), words(0x00, 0x13)), /duplicate key/],
    ["non-zero padding", concat(MAGIC, words(0x05 | (1 << 8)), Uint8Array.of(0x61, 0, 1, 0)), /non-zero padding/],
    ["blob CRC mismatch", concat(MAGIC, words(0x06 | (1 << 8)), Uint8Array.of(0x61, 0, 0, 0), words(0xdeadbeef)), /CRC-32 mismatch/],
  ];
  for (const [name, bytes, msg] of cases) {
    it(`rejects: ${name}`, () => {
      let err: unknown;
      try {
        decodeINP2(bytes);
      } catch (e) {
        err = e;
      }
      expect(err).toBeInstanceOf(INP2DecodeError);
      expect((err as Error).message).toMatch(msg);
    });
  }
});
