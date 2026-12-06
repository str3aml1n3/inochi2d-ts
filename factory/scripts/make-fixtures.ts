/**
 * Regenerates the fixture characters in test/fixtures/characters deterministically.
 * A unit test checks that the committed files equal this script's output.
 *
 *   npx tsx scripts/make-fixtures.ts [charactersDir]
 *
 * minimal: 2 solid layers (body, head). IR 0.1.0 (read through migration).
 * chibi:   10 layers covering every rigged role group, big enough for grid meshes. IR 0.1.0.
 * face:    IR 0.2.0 anatomy: sided eye whites, irises, lashes, brows, ears,
 *          front/side/back hair, neck, torso, clothing, and landmarks.
 *
 * These are placeholder inputs for testing the pipeline's infrastructure.
 * They are not generated characters and say nothing about art quality.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { CharacterIR, LayerRole, Side } from "../src/ir/types.js";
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

export function minimalFixture(): Fixture {
  const files: Record<string, Uint8Array> = {
    "layers/body.png": solid(8, 12, [0x3a, 0x6e, 0xa5, 0xff]),
    "layers/head.png": solid(6, 6, [0xf2, 0xd0, 0xb5, 0xff]),
  };
  const ir: FixtureIR = {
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

/** A fixture document: current IR, or a 0.1.0 one kept to exercise migration. */
type FixtureIR = CharacterIR | (Omit<CharacterIR, "irVersion"> & { irVersion: "0.1.0" });
type Fixture = { files: Record<string, Uint8Array>; ir: FixtureIR };

export function chibiFixture(): Fixture {
  const layers: [string, string, LayerRole, Uint8Array, number, number][] = [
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
  const ir: FixtureIR = {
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

export function faceFixture(): Fixture {
  const SKIN: [number, number, number, number] = [0xf5, 0xd5, 0xbb, 0xff];
  const HAIR: [number, number, number, number] = [0x5a, 0x3a, 0x22, 0xff];
  const DARK: [number, number, number, number] = [0x2a, 0x22, 0x2a, 0xff];
  // Back to front: [id, name, role, side, png, x, y]
  const layers: [string, string, LayerRole, Side | undefined, Uint8Array, number, number][] = [
    ["hair-back", "Back Hair", "hair-back", undefined, solid(150, 150, [0x4a, 0x2f, 0x1c, 0xff]), 25, 20],
    ["torso", "Torso", "torso", undefined, solid(100, 70, [0xf2, 0xd0, 0xb5, 0xff]), 50, 190],
    ["clothing-top", "Shirt", "clothing-top", undefined, solid(120, 60, [0x3a, 0x6e, 0xa5, 0xff]), 40, 220],
    ["neck", "Neck", "neck", undefined, solid(30, 30, [0xee, 0xc8, 0xac, 0xff]), 85, 170],
    ["ear-right", "Right Ear", "ear", "right", ellipse(16, 26, SKIN), 30, 100],
    ["ear-left", "Left Ear", "ear", "left", ellipse(16, 26, SKIN), 154, 100],
    ["head", "Head", "head", undefined, ellipse(120, 140, SKIN), 40, 40],
    ["eye-white-right", "Right Eye White", "eye-white", "right", ellipse(30, 20, [0xff, 0xff, 0xff, 0xff]), 62, 100],
    ["eye-white-left", "Left Eye White", "eye-white", "left", ellipse(30, 20, [0xff, 0xff, 0xff, 0xff]), 108, 100],
    ["iris-right", "Right Iris", "iris", "right", ellipse(14, 16, [0x33, 0x55, 0xaa, 0xff]), 70, 102],
    ["iris-left", "Left Iris", "iris", "left", ellipse(14, 16, [0x33, 0x55, 0xaa, 0xff]), 116, 102],
    ["lash-right", "Right Upper Lash", "eyelash-upper", "right", solid(34, 4, DARK), 60, 96],
    ["lash-left", "Left Upper Lash", "eyelash-upper", "left", solid(34, 4, DARK), 106, 96],
    ["brow-right", "Right Eyebrow", "eyebrow", "right", solid(30, 5, HAIR), 62, 84],
    ["brow-left", "Left Eyebrow", "eyebrow", "left", solid(30, 5, HAIR), 108, 84],
    ["nose", "Nose", "nose", undefined, ellipse(6, 6, [0xe0, 0xb0, 0x98, 0xff]), 97, 128],
    ["mouth", "Mouth", "mouth", undefined, solid(24, 5, [0xb0, 0x40, 0x50, 0xff]), 88, 148],
    ["hair-side-right", "Right Side Hair", "hair-side", "right", solid(18, 80, HAIR), 34, 60],
    ["hair-side-left", "Left Side Hair", "hair-side", "left", solid(18, 80, HAIR), 148, 60],
    ["hair-front", "Bangs", "hair-front", undefined, solid(130, 34, HAIR), 35, 30],
  ];
  const files: Record<string, Uint8Array> = {};
  for (const [id, , , , png] of layers) files[`layers/${id}.png`] = png;
  const ir: CharacterIR = {
    irVersion: "0.2.0",
    character: { id: "face", name: "Face Test Character" },
    canvas: { width: 200, height: 280 },
    landmarks: {
      headTop: { x: 100, y: 40 },
      eyeLeft: { x: 123, y: 110 },
      eyeRight: { x: 77, y: 110 },
      browLeft: { x: 123, y: 86 },
      browRight: { x: 77, y: 86 },
      noseTip: { x: 100, y: 131 },
      mouthLeft: { x: 112, y: 150 },
      mouthRight: { x: 88, y: 150 },
      mouthCenter: { x: 100, y: 150 },
      chin: { x: 100, y: 180 },
      neck: { x: 100, y: 190 },
      shoulderLeft: { x: 150, y: 222 },
      shoulderRight: { x: 50, y: 222 },
      hips: { x: 100, y: 280 },
    },
    layers: layers.map(([id, name, role, side, png, x, y]) => ({
      id,
      name,
      role,
      ...(side ? { side } : {}),
      artwork: { path: `layers/${id}.png`, mediaType: "image/png" as const, sha256: sha256Hex(png) },
      placement: { x, y },
    })),
  };
  return { files, ir };
}

export const FIXTURES: Record<string, () => Fixture> = { minimal: minimalFixture, chibi: chibiFixture, face: faceFixture };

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
