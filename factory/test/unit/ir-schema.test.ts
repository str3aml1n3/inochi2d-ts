import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { validateIR } from "../../src/ir/validate.js";

const fixture = () => JSON.parse(readFileSync(new URL("../fixtures/characters/minimal/character.json", import.meta.url), "utf8"));

describe("character IR schema (0.1.0 documents, migrated)", () => {
  it("accepts the minimal fixture and migrates it to 0.2.0", () => {
    const v = validateIR(fixture());
    expect(v).toMatchObject({ ok: true, migratedFrom: "0.1.0", ir: { irVersion: "0.2.0" } });
  });

  it("refuses unknown IR versions instead of coercing them", () => {
    const doc = { ...fixture(), irVersion: "0.3.0" };
    const v = validateIR(doc);
    expect(v.ok).toBe(false);
    if (!v.ok) expect(v.issues[0]?.message).toMatch(/unsupported IR version "0.3.0"/);
  });

  it("checks a 0.1.0 document against the 0.1.0 schema: 0.2 roles are not allowed there", () => {
    const d = fixture();
    d.layers[0].role = "iris";
    const v = validateIR(d);
    expect(v.ok).toBe(false);
  });

  const broken: [string, (d: any) => void, RegExp][] = [
    ["unknown top-level field", (d) => (d.rig = {}), /additional/],
    ["missing canvas", (d) => delete d.canvas, /required/],
    ["bad character id", (d) => (d.character.id = "Has Spaces"), /pattern/],
    ["path traversal", (d) => (d.layers[0].artwork.path = "../escape.png"), /pattern/],
    ["absolute path", (d) => (d.layers[0].artwork.path = "/etc/passwd"), /pattern/],
    ["non-PNG media type", (d) => (d.layers[0].artwork.mediaType = "image/webp"), /constant/],
    ["bad sha256", (d) => (d.layers[0].artwork.sha256 = "abc"), /pattern/],
    ["unknown role", (d) => (d.layers[0].role = "tail"), /allowed values/],
    ["fractional placement", (d) => (d.layers[0].placement.x = 1.5), /integer/],
    ["no layers", (d) => (d.layers = []), /fewer than 1/],
    ["duplicate layer id", (d) => (d.layers[1].id = d.layers[0].id), /duplicate layer id/],
  ];
  for (const [name, mutate, msg] of broken) {
    it(`rejects: ${name}`, () => {
      const d = fixture();
      mutate(d);
      const v = validateIR(d);
      expect(v.ok).toBe(false);
      if (!v.ok) expect(v.issues.map((i) => i.message).join("\n")).toMatch(msg);
    });
  }
});

const face = () => JSON.parse(readFileSync(new URL("../fixtures/characters/face/character.json", import.meta.url), "utf8"));

describe("character IR 0.2.0 (anatomy)", () => {
  it("accepts the face fixture as is", () => {
    const v = validateIR(face());
    expect(v.ok).toBe(true);
    if (v.ok) expect(v.migratedFrom).toBeUndefined();
  });

  const broken: [string, (d: any) => void, RegExp][] = [
    ["paired role without a side", (d) => delete d.layers.find((l: any) => l.id === "iris-left").side, /iris is paired and needs a side/],
    ["two layers for the same side", (d) => (d.layers.find((l: any) => l.id === "iris-left").side = "right"), /a second right iris/],
    ["sides swapped in the image", (d) => {
      d.layers.find((l: any) => l.id === "ear-left").side = "right";
      d.layers.find((l: any) => l.id === "ear-right").side = "left";
    }, /left ear must be to the image's right of the right ear/],
    ["landmark outside the canvas", (d) => (d.landmarks.chin = { x: 100, y: 999 }), /landmarks\/chin.*inside the canvas|inside the canvas/],
    ["eye landmarks swapped", (d) => ([d.landmarks.eyeLeft, d.landmarks.eyeRight] = [d.landmarks.eyeRight, d.landmarks.eyeLeft]), /eyeLeft must be to the image's right/],
    ["mouth above the eyes", (d) => (d.landmarks.mouthCenter = { x: 100, y: 60 }), /mouth must be below the eyes/],
    ["unknown landmark", (d) => (d.landmarks.tail = { x: 1, y: 1 }), /additional/],
    ["depth out of range", (d) => (d.layers[0].depth = 2), /must be <= 1/],
  ];
  for (const [name, mutate, msg] of broken) {
    it(`rejects: ${name}`, () => {
      const d = face();
      mutate(d);
      const v = validateIR(d);
      expect(v.ok).toBe(false);
      if (!v.ok) expect(v.issues.map((i) => `${i.path} ${i.message}`).join("\n")).toMatch(msg);
    });
  }
});
