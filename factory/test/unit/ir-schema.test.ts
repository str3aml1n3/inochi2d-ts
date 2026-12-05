import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { validateIR } from "../../src/ir/validate.js";

const fixture = () => JSON.parse(readFileSync(new URL("../fixtures/characters/minimal/character.json", import.meta.url), "utf8"));

describe("character IR 0.1.0 schema", () => {
  it("accepts the minimal fixture", () => {
    expect(validateIR(fixture())).toMatchObject({ ok: true });
  });

  it("refuses other IR versions instead of coercing them", () => {
    const doc = { ...fixture(), irVersion: "0.2.0" };
    const v = validateIR(doc);
    expect(v.ok).toBe(false);
    if (!v.ok) expect(v.issues[0]?.message).toMatch(/unsupported IR version "0.2.0"/);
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
