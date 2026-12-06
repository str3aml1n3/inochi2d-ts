import { describe, expect, it } from "vitest";
import { encodeRgbaPng, readPngInfo } from "../../src/util/png.js";

describe("png helpers", () => {
  it("round-trips header info and is deterministic", () => {
    const px = new Uint8Array(3 * 2 * 4).fill(200);
    const a = encodeRgbaPng(3, 2, px);
    expect(readPngInfo(a)).toEqual({ width: 3, height: 2, bitDepth: 8, colorType: 6 });
    expect(Buffer.from(encodeRgbaPng(3, 2, px)).equals(Buffer.from(a))).toBe(true);
  });
  it("rejects non-PNG data and corrupted headers", () => {
    expect(() => readPngInfo(new Uint8Array(40))).toThrow(/signature/);
    const bad = encodeRgbaPng(1, 1, new Uint8Array(4));
    bad[17] = bad[17]! ^ 0xff;
    expect(() => readPngInfo(bad)).toThrow(/CRC/);
  });
});
