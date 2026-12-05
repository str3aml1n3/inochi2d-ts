/**
 * Minimal PNG helpers: header inspection (no pixel decoding) and a
 * deterministic RGBA8 encoder used for fixtures and, later, generated artwork.
 */
import { deflateSync } from "node:zlib";
import { crc32 } from "../inp2/crc32.js";

const SIGNATURE = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);

export interface PngInfo {
  width: number;
  height: number;
  bitDepth: number;
  colorType: number;
}

export class PngError extends Error {
  override name = "PngError";
}

/** Reads and validates the PNG signature and IHDR chunk (including its CRC). */
export function readPngInfo(bytes: Uint8Array): PngInfo {
  if (bytes.length < 33 || !SIGNATURE.every((b, i) => bytes[i] === b)) throw new PngError("not a PNG file (bad signature)");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const len = view.getUint32(8);
  const type = String.fromCharCode(...bytes.subarray(12, 16));
  if (type !== "IHDR" || len !== 13) throw new PngError("first chunk is not a 13-byte IHDR");
  const crc = view.getUint32(29);
  if (crc !== crc32(bytes.subarray(12, 29))) throw new PngError("IHDR CRC mismatch");
  const info = { width: view.getUint32(16), height: view.getUint32(20), bitDepth: bytes[24]!, colorType: bytes[25]! };
  if (info.width === 0 || info.height === 0) throw new PngError("PNG has zero width or height");
  return info;
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

/** Encodes straight RGBA8 pixels as a PNG. Output is byte-for-byte deterministic. */
export function encodeRgbaPng(width: number, height: number, rgba: Uint8Array): Uint8Array {
  if (rgba.length !== width * height * 4) throw new PngError("pixel buffer size does not match width*height*4");
  const ihdr = new Uint8Array(13);
  const v = new DataView(ihdr.buffer);
  v.setUint32(0, width);
  v.setUint32(4, height);
  ihdr.set([8, 6, 0, 0, 0], 8); // 8-bit, RGBA, deflate, adaptive filter, no interlace
  const raw = new Uint8Array(height * (1 + width * 4));
  for (let y = 0; y < height; y++) {
    raw[y * (1 + width * 4)] = 0; // filter: none
    raw.set(rgba.subarray(y * width * 4, (y + 1) * width * 4), y * (1 + width * 4) + 1);
  }
  const idat = new Uint8Array(deflateSync(raw, { level: 9 }));
  const parts = [SIGNATURE, chunk("IHDR", ihdr), chunk("IDAT", idat), chunk("IEND", new Uint8Array())];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}
