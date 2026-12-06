/**
 * Regenerates the fixture characters in test/fixtures/characters deterministically.
 * A unit test checks that the committed files equal this script's output.
 *
 *   npx tsx scripts/make-fixtures.ts [charactersDir]
 *
 * minimal: 2 solid layers (body, head).
 * chibi:   10 layers covering every rigged role group, big enough for grid meshes.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { CharacterIR } from "../src/ir/types.js";
import { sha256Hex } from "../src/util/hash.js";
import { encodeRgbaPng } from "../src/util/png.js";

function solid(w: number, h: number, rgba: [number, number, number, number]): Uint8Array {
  const px = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) px.set(rgba, i * 4);
  return encodeRgbaPng(w, h, px);
}

/** An ellipse filling the image, transparent outside. */
function ellipse(w: number, h: number, rgba: [number, number, number, number]): Uint8Array {
  const px = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const dx = (x + 0.5 - w / 2) / (w / 2);
      const dy = (y + 0.5 - h / 2) / (h / 2);
      if (dx * dx + dy * dy <= 1) px.set(rgba, (y * w + x) * 4);
    }
  return encodeRgbaPng(w, h, px);
}

export function minimalFixture(): { files: Record<string, Uint8Array>; ir: CharacterIR } {
  const files: Record<string, Uint8Array> = {
    "layers/body.png": solid(8, 12, [0x3a, 0x6e, 0xa5, 0xff]),
    "layers/head.png": solid(6, 6, [0xf2, 0xd0, 0xb5, 0xff]),
  };
  const ir: CharacterIR = {
    irVersion: "0.1.0",
    character: { id: "minimal", name: "Minimal Test Character" },
    canvas: { width: 16, height: 20 },
    layers: [
      { id: "body", name: "Body", role: "body", artwork: { path: "layers/body.png", mediaType: "image/png", sha256: sha256Hex(files["layers/body.png"]!) }, placement: { x: 4, y: 8 } },
      { id: "head", name: "Head", role: "head", artwork: { path: "layers/head.png", mediaType: "image/png", sha256: sha256Hex(files["layers/head.png"]!) }, placement: { x: 5, y: 2 } },
    ],
  };
  return { files, ir };
}

type Fixture = { files: Record<string, Uint8Array>; ir: CharacterIR };

export function chibiFixture(): Fixture {
  const layers: [string, string, CharacterIR["layers"][number]["role"], Uint8Array, number, number][] = [
    ["body", "Body", "body", solid(80, 120, [0xf2, 0xd0, 0xb5, 0xff]), 40, 120],
    ["clothing", "Shirt", "clothing", solid(84, 70, [0x3a, 0x6e, 0xa5, 0xff]), 38, 150],
    ["head", "Head", "head", ellipse(96, 96, [0xf5, 0xd5, 0xbb, 0xff]), 32, 30],
    ["eye-left", "Left Eye", "eye", ellipse(14, 10, [0x22, 0x22, 0x33, 0xff]), 55, 70],
    ["eye-right", "Right Eye", "eye", ellipse(14, 10, [0x22, 0x22, 0x33, 0xff]), 91, 70],
    ["eyebrows", "Eyebrows", "eyebrow", solid(50, 6, [0x5a, 0x3a, 0x22, 0xff]), 55, 58],
    ["nose", "Nose", "nose", ellipse(6, 6, [0xe0, 0xb0, 0x98, 0xff]), 77, 86],
    ["mouth", "Mouth", "mouth", solid(20, 6, [0xb0, 0x40, 0x50, 0xff]), 70, 100],
    ["hair", "Hair", "hair", solid(104, 40, [0x5a, 0x3a, 0x22, 0xff]), 28, 20],
    ["badge", "Badge", "accessory", ellipse(20, 20, [0xe8, 0xc0, 0x30, 0xff]), 100, 180],
  ];
  const files: Record<string, Uint8Array> = {};
  for (const [id, , , png] of layers) files[`layers/${id}.png`] = png;
  const ir: CharacterIR = {
    irVersion: "0.1.0",
    character: { id: "chibi", name: "Chibi Test Character" },
    canvas: { width: 160, height: 256 },
    layers: layers.map(([id, name, role, png, x, y]) => ({
      id,
      name,
      role,
      artwork: { path: `layers/${id}.png`, mediaType: "image/png" as const, sha256: sha256Hex(png) },
      placement: { x, y },
    })),
  };
  return { files, ir };
}

export const FIXTURES: Record<string, () => Fixture> = { minimal: minimalFixture, chibi: chibiFixture };

export function writeFixture(outDir: string, { files, ir }: Fixture): void {
  for (const [rel, data] of Object.entries(files)) {
    mkdirSync(join(outDir, rel, ".."), { recursive: true });
    writeFileSync(join(outDir, rel), data);
  }
  writeFileSync(join(outDir, "character.json"), `${JSON.stringify(ir, null, 2)}\n`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = process.argv[2] ?? fileURLToPath(new URL("../test/fixtures/characters", import.meta.url));
  for (const [name, make] of Object.entries(FIXTURES)) writeFixture(join(root, name), make());
}
