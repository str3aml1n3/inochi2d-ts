import { describe, expect, it } from "vitest";
import { DataObject, decodeINP2, encodeINP2, toCanonical } from "../../src/inp2/index.js";
import { buildPuppetContainer, unregisteredFields } from "../../src/puppet/container.js";
import { FIELD_REGISTRY } from "../../src/puppet/fields.js";

const png = Uint8Array.of(0x89, 0x50, 0x4e, 0x47);

describe("INP2 puppet container", () => {
  it("emits only registered fields", () => {
    const root = buildPuppetContainer({ name: "x", textures: [{ encoding: "PNG", data: png }] });
    expect(unregisteredFields(root)).toEqual([]);
  });

  it("detects unregistered fields", () => {
    const root = buildPuppetContainer({ name: "x", textures: [{ encoding: "PNG", data: png }] });
    (root.get("INP_SECT") as DataObject).set("nodes", new DataObject());
    expect(unregisteredFields(root)).toEqual(["$.INP_SECT.nodes"]);
  });

  it("cites at least one official source for every registered field", () => {
    for (const fields of Object.values(FIELD_REGISTRY)) {
      for (const spec of Object.values(fields)) expect(spec.sources.length).toBeGreaterThan(0);
    }
  });

  it("writes INP_SECT and TEX_SECT with textures as {encoding: u32 0, data: blob}", () => {
    const root = buildPuppetContainer({ name: "Aki", textures: [{ encoding: "PNG", data: png }] });
    expect(toCanonical(decodeINP2(encodeINP2(root)))).toEqual({
      $object: [
        ["INP_SECT", { $object: [["properties", { $object: [["name", "Aki"]] }]] }],
        ["TEX_SECT", [{ $object: [["encoding", { $u32: 0 }], ["data", { $blob: { length: 4, crc32: expect.any(String) } }]] }]],
      ],
    });
  });

  it("refuses formats this milestone does not produce, and empty textures", () => {
    expect(() => buildPuppetContainer({ name: "x", textures: [{ encoding: "BC7", data: png }] })).toThrow(/only PNG/);
    expect(() => buildPuppetContainer({ name: "x", textures: [{ encoding: "PNG", data: new Uint8Array() }] })).toThrow(/empty/);
  });
});
