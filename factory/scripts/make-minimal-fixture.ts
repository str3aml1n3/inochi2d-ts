/**
 * Regenerates test/fixtures/characters/minimal deterministically.
 * A unit test checks that the committed files equal this script's output.
 *
 *   npx tsx scripts/make-minimal-fixture.ts [outDir]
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

export function writeMinimalFixture(outDir: string): void {
  const { files, ir } = minimalFixture();
  for (const [rel, data] of Object.entries(files)) {
    mkdirSync(join(outDir, rel, ".."), { recursive: true });
    writeFileSync(join(outDir, rel), data);
  }
  writeFileSync(join(outDir, "character.json"), `${JSON.stringify(ir, null, 2)}\n`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  writeMinimalFixture(process.argv[2] ?? fileURLToPath(new URL("../test/fixtures/characters/minimal", import.meta.url)));
}
