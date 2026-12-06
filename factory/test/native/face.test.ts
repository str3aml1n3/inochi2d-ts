/**
 * The IR 0.2.0 anatomy fixture (placeholder art for infrastructure tests)
 * through the whole pipeline and the official runtime.
 */
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import type { CharacterIR } from "../../src/ir/types.js";
import { bridgeDraw, findBridge, type Bridge } from "../../src/native/bridge.js";
import { compileCharacter, type CompileResult, type PhysicsCheckDetail } from "../../src/pipeline/compile.js";

const FACE = fileURLToPath(new URL("../fixtures/characters/face/character.json", import.meta.url));
const bridge = (): Bridge => {
  const b = findBridge();
  if (!b) throw new Error("native bridge not built: run `npm run native:build` (or set INOCHI_BRIDGE_DIR)");
  return b;
};

let result: CompileResult;
beforeAll(() => {
  result = compileCharacter(FACE, { outDir: mkdtempSync(join(tmpdir(), "factory-face-")), bridge: bridge() });
});

describe("face fixture (IR 0.2.0)", () => {
  it("passes every stage without migration", () => {
    expect(result.ok, JSON.stringify(result.report.stages, null, 1)).toBe(true);
    expect(result.report.stages.find((s) => s.stage === "validate-ir")).toEqual({ stage: "validate-ir", status: "pass" });
  });

  it("the runtime draws the layers in the IR's back-to-front order", () => {
    const ir = JSON.parse(readFileSync(FACE, "utf8")) as CharacterIR;
    const r = bridgeDraw(bridge().patched, result.puppetPath!);
    if (!r.ok) throw new Error(r.error);
    expect(r.commands.map((c) => c.part)).toEqual(ir.layers.map((l) => l.name));
  });

  it("every hair layer's pendulum swings and settles", () => {
    const drivers = (result.report.stages.find((s) => s.stage === "physics-check")!.detail as { drivers: PhysicsCheckDetail[] }).drivers;
    expect(drivers.map((d) => d.driver)).toEqual(["Back Hair Physics", "Right Side Hair Physics", "Left Side Hair Physics", "Bangs Physics"]);
    expect(drivers.every((d) => d.peak > 0.005 && d.input === "Head Angle")).toBe(true);
  });
});
