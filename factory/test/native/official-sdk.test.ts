/**
 * Tests that run the official Inochi2D SDK (pinned commit) through the native
 * bridge: npm run native:build. They FAIL, never skip, when it is missing.
 *
 * Outcomes involving upstream defects are asserted exactly (ADR-0006, ADR-0007).
 * When a pin bump picks up upstream fixes, those assertions fail and must be
 * revisited.
 */
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { toCanonical } from "../../src/inp2/index.js";
import { bridgeBuild, bridgeDump, bridgeInspect, findBridge, type Bridge } from "../../src/native/bridge.js";
import { compileCharacter, KNOWN_ROUNDTRIP_LOSSES } from "../../src/pipeline/compile.js";
import { GOLDEN_CASES } from "../fixtures/golden-cases.js";
import { spawnSync } from "node:child_process";

const IR = fileURLToPath(new URL("../fixtures/characters/minimal/character.json", import.meta.url));
const GOLDEN_DIR = fileURLToPath(new URL("../fixtures/official-writer", import.meta.url));
const tmp = () => mkdtempSync(join(tmpdir(), "factory-native-"));
const bridge = (): Bridge => {
  const b = findBridge();
  if (!b) throw new Error("native bridge not built: run `npm run native:build` (or set INOCHI_BRIDGE_DIR)");
  return b;
};

describe("native bridge", () => {
  it("is built (pristine and patched)", () => {
    bridge();
  });

  it("patched official writer reproduces the committed golden streams byte for byte", () => {
    const out = tmp();
    expect(spawnSync(bridge().patched, ["golden", out]).status).toBe(0);
    for (const f of readdirSync(GOLDEN_DIR)) expect(readFileSync(join(out, f)).equals(readFileSync(join(GOLDEN_DIR, f))), f).toBe(true);
  });

  it("pinned writer matches too, except that it writes true as false (defect 9, ADR-0007)", () => {
    const out = tmp();
    expect(spawnSync(bridge().pristine, ["golden", out]).status).toBe(0);
    for (const f of readdirSync(GOLDEN_DIR))
      expect(readFileSync(join(out, f)).equals(readFileSync(join(GOLDEN_DIR, f))), f).toBe(f !== "bool.inp2");
    const r = bridgeDump(bridge().patched, join(out, "bool.inp2"));
    expect(r.ok && r.root).toEqual({ $object: [["t", false], ["f", false]] });
  });
});

describe("official INP2 reader on official-writer streams", () => {
  for (const [name, node] of Object.entries(GOLDEN_CASES)) {
    it(`${name}: patched reader returns the written tree`, () => {
      expect(bridgeDump(bridge().patched, join(GOLDEN_DIR, `${name}.inp2`))).toEqual({ ok: true, format: 2, root: toCanonical(node) });
    });
  }
  for (const name of ["scalars", "blob", "nil", "unicode"]) {
    it(`${name}: pinned reader returns the written tree`, () => {
      expect(bridgeDump(bridge().pristine, join(GOLDEN_DIR, `${name}.inp2`))).toEqual({ ok: true, format: 2, root: toCanonical(GOLDEN_CASES[name]!) });
    });
  }
  for (const name of ["nested", "bool"]) {
    it(`${name}: pinned reader still mangles it (defect 1/2, ADR-0006)`, () => {
      const r = bridgeDump(bridge().pristine, join(GOLDEN_DIR, `${name}.inp2`));
      expect(r.ok).toBe(true);
      if (r.ok) expect(r.root).not.toEqual(toCanonical(GOLDEN_CASES[name]!));
    });
  }
});

describe("official runtime loads official sample models", () => {
  for (const sample of ["empty08.inx", "ada-static.inx"]) {
    it(sample, () => {
      const r = bridgeInspect(bridge().patched, join(dirname(bridge().patched), "../src/inochi2d-samples/examples", sample));
      expect(r.ok).toBe(true);
      if (r.ok) expect(r.inspection.root.children.length).toBeGreaterThan(0);
    });
  }
});

describe("headless compiler: minimal character", () => {
  it("passes every stage; loads in the patched official runtime", () => {
    const r = compileCharacter(IR, { outDir: tmp(), bridge: bridge() });
    expect(r.ok, JSON.stringify(r.report.stages, null, 1)).toBe(true);
    expect(r.report.stages.map((s) => `${s.stage}:${s.status}`)).toEqual([
      "read-ir:pass",
      "validate-ir:pass",
      "load-artwork:pass",
      "build-plan:pass",
      "native-build:pass",
      "verify-stream:pass",
      "runtime-load:pass",
      "draw-check:pass",
      "pose-check:pass",
      "physics-check:pass",
      "animation-check:pass",
      "upstream-check:known-upstream-defects",
    ]);
    const rt = JSON.parse(readFileSync(r.runtimePath!, "utf8"));
    expect(rt.textures).toEqual([
      { width: 8, height: 12, channels: 4 },
      { width: 6, height: 6, channels: 4 },
    ]);
    const flat: any[] = [];
    const walk = (n: any) => {
      flat.push([n.type, n.name, n.translation, n.zsort, n.mesh]);
      n.children.forEach(walk);
    };
    rt.root.children.forEach(walk);
    expect(flat).toEqual([
      ["Node", "Minimal Test Character", [0, 0], undefined, undefined],
      ["Node", "Body Group", [0, 10], undefined, undefined],
      ["Part", "Body", [0, -6], 1, { vertices: 4, triangles: 2 }],
      ["Node", "Head Group", [0, -12], undefined, undefined],
      ["Part", "Head", [0, -3], 0, { vertices: 4, triangles: 2 }],
    ]);
    expect(rt.parameters.map((p: any) => p.name)).toEqual(["Head Angle", "Body Angle", "Breath"]);
  });

  it("round trip is lossless: the runtime re-serializes exactly what was written", () => {
    const r = compileCharacter(IR, { outDir: tmp(), bridge: bridge() });
    const detail = r.report.stages.find((s) => s.stage === "runtime-load")?.detail as { knownRoundTripLosses: string[] };
    expect(detail.knownRoundTripLosses).toEqual([]);
    expect(KNOWN_ROUNDTRIP_LOSSES).toEqual([]);
  });

  it("unmodified pinned SDK crashes loading the file (ADR-0007)", () => {
    const r = compileCharacter(IR, { outDir: tmp(), bridge: bridge() });
    expect(r.needsPatchedSdk).toBe(true);
    expect(r.report.stages.at(-1)).toEqual({ stage: "upstream-check", status: "known-upstream-defects", detail: { loaded: false, error: "killed by SIGSEGV" } });
  });

  it("is reproducible: two runs in different directories give identical outputs", () => {
    const a = tmp();
    const b = tmp();
    compileCharacter(IR, { outDir: a, bridge: bridge() });
    compileCharacter(IR, { outDir: b, bridge: bridge() });
    for (const f of ["minimal.inp2", "minimal.plan.json", "minimal.build-report.json", "minimal.runtime-load.json"])
      expect(readFileSync(join(a, f)).equals(readFileSync(join(b, f))), f).toBe(true);
  });
});

describe("native bridge refuses bad plans", () => {
  const plan = (nodes: unknown[]) => ({ planVersion: "0.5.0", puppet: { name: "x" }, textures: [], nodes });
  const cases: [string, unknown, RegExp][] = [
    ["unsupported plan version", { ...plan([]), planVersion: "9" }, /unsupported planVersion/],
    ["unsupported node type", plan([{ type: "Bone", name: "b" }]), /unsupported node type/],
    ["texture index out of range", plan([{ type: "Part", name: "p", zsort: 0, textures: [0], mesh: { vertices: [0, 0, 1, 0, 0, 1], uvs: [0, 0, 1, 0, 0, 1], indices: [0, 1, 2] } }]), /texture index out of range/],
    ["mesh index out of range", plan([{ type: "Part", name: "p", zsort: 0, textures: [], mesh: { vertices: [0, 0, 1, 0, 0, 1], uvs: [0, 0, 1, 0, 0, 1], indices: [0, 1, 7] } }]), /out of range/],
  ];
  for (const [name, p, msg] of cases) {
    it(name, () => {
      const dir = tmp();
      writeFileSync(join(dir, "plan.json"), JSON.stringify(p));
      const r = bridgeBuild(bridge().patched, join(dir, "plan.json"), join(dir, "out.inp2"));
      expect(r.status).toBe(1);
      expect(r.stderr).toMatch(msg);
    });
  }
});
