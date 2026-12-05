/**
 * Runtime loading tests against the official Inochi2D INP2 reader built from
 * the pinned SDK commit (npm run oracle:build). These tests FAIL when the
 * oracle is missing; they are never skipped.
 *
 * Expected outcomes are asserted exactly, including the known upstream reader
 * defects documented in docs/decisions/0003. If the pin is bumped and upstream
 * has fixed them, the "defect" assertions fail and must be revisited.
 */
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { encodeINP2, toCanonical } from "../../src/inp2/index.js";
import { compileCharacter } from "../../src/pipeline/compile.js";
import { findOracle, readWithOracle } from "../../src/runtime/oracle.js";
import { GOLDEN_CASES } from "../fixtures/golden-cases.js";

const oracle = findOracle();
const requireOracle = () => {
  if (!oracle) throw new Error("official INP2 oracle not built: run `npm run oracle:build` (or set INP2_ORACLE_DIR)");
  return oracle;
};
const tmp = () => mkdtempSync(join(tmpdir(), "factory-rt-"));

/** Golden cases the pinned official reader loads correctly. */
const LOADS_IN_PINNED_READER = ["scalars", "blob", "nil", "unicode"];
/** Golden cases the pinned official reader mangles (ADR-0003): nested containers lose later siblings, booleans are dropped. */
const MANGLED_BY_PINNED_READER = ["nested", "bool"];

describe("oracle is available", () => {
  it("both pinned reader builds exist", () => {
    requireOracle();
  });
});

describe("our encoder's output in the official reader", () => {
  for (const name of Object.keys(GOLDEN_CASES)) {
    it(`${name}: patched official reader returns exactly what we wrote`, () => {
      const file = join(tmp(), `${name}.inp2`);
      writeFileSync(file, encodeINP2(GOLDEN_CASES[name]!));
      expect(readWithOracle(requireOracle().patched, file)).toEqual({ ok: true, format: 2, root: toCanonical(GOLDEN_CASES[name]!) });
    });
  }
  for (const name of LOADS_IN_PINNED_READER) {
    it(`${name}: pinned official reader returns exactly what we wrote`, () => {
      const file = join(tmp(), `${name}.inp2`);
      writeFileSync(file, encodeINP2(GOLDEN_CASES[name]!));
      expect(readWithOracle(requireOracle().pristine, file)).toEqual({ ok: true, format: 2, root: toCanonical(GOLDEN_CASES[name]!) });
    });
  }
  for (const name of MANGLED_BY_PINNED_READER) {
    it(`${name}: pinned official reader still has the documented defect`, () => {
      const file = join(tmp(), `${name}.inp2`);
      writeFileSync(file, encodeINP2(GOLDEN_CASES[name]!));
      const read = readWithOracle(requireOracle().pristine, file);
      expect(read.ok).toBe(true);
      if (read.ok) expect(read.root).not.toEqual(toCanonical(GOLDEN_CASES[name]!));
    });
  }
  it("official writer's own nested output is mangled the same way (defect is in the reader, not our encoder)", () => {
    const file = fileURLToPath(new URL("../fixtures/official-writer/nested.inp2", import.meta.url));
    const ours = join(tmp(), "nested.inp2");
    writeFileSync(ours, encodeINP2(GOLDEN_CASES.nested!));
    expect(readFileSync(ours).equals(readFileSync(file))).toBe(true);
    expect(readWithOracle(requireOracle().pristine, file)).toEqual(readWithOracle(requireOracle().pristine, ours));
  });
});

describe("generated puppet runtime loading", () => {
  it("minimal character: loads exactly in the patched reader; pinned reader drops TEX_SECT (ADR-0003)", () => {
    const r = compileCharacter(fileURLToPath(new URL("../fixtures/characters/minimal/character.json", import.meta.url)), {
      outDir: tmp(),
      oracle: requireOracle(),
    });
    expect(r.ok).toBe(true);
    expect(r.report.runtimeLoad?.patched).toMatchObject({ verdict: "loaded-identical", detectedFormat: 2, rootKeys: ["INP_SECT", "TEX_SECT"] });
    expect(r.report.runtimeLoad?.pristine).toMatchObject({ verdict: "loaded-different", detectedFormat: 2, rootKeys: ["INP_SECT"] });
    expect(r.runtimeStatus).toBe("blocked-by-upstream-defect");
  });
});
