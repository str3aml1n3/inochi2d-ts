import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { decodeINP2, encodeINP2, toCanonical } from "../../src/inp2/index.js";
import { GOLDEN_CASES } from "../fixtures/golden-cases.js";

const golden = (name: string) => new Uint8Array(readFileSync(new URL(`../fixtures/official-writer/${name}.inp2`, import.meta.url)));

describe("INP2 encoder matches the official writer byte for byte", () => {
  for (const [name, node] of Object.entries(GOLDEN_CASES)) {
    it(name, () => {
      expect(Buffer.from(encodeINP2(node)).toString("hex")).toBe(Buffer.from(golden(name)).toString("hex"));
    });
  }
});

describe("strict decoder reads official writer output", () => {
  for (const [name, node] of Object.entries(GOLDEN_CASES)) {
    it(name, () => {
      expect(toCanonical(decodeINP2(golden(name)))).toEqual(toCanonical(node));
    });
  }
});
