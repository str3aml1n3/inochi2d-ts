/**
 * The rig generated from the IR (ADR-0008), loaded and posed in the official
 * runtime. The pipeline's pose-check stage proves each parameter moves exactly
 * the parts it is bound to; these tests check the motion is the right kind.
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import { bridgeAnimate, bridgePose, bridgeSimulate, findBridge, type Bridge, type PosedPart } from "../../src/native/bridge.js";
import { compileCharacter, type AnimationCheckDetail, type CompileResult, type PhysicsCheckDetail, type PoseCheckDetail } from "../../src/pipeline/compile.js";

const CHIBI = fileURLToPath(new URL("../fixtures/characters/chibi/character.json", import.meta.url));
const bridge = (): Bridge => {
  const b = findBridge();
  if (!b) throw new Error("native bridge not built: run `npm run native:build` (or set INOCHI_BRIDGE_DIR)");
  return b;
};

let result: CompileResult;
let puppet: string;
const pose = (values: Record<string, number | [number, number]> = {}): Record<string, PosedPart> => {
  const r = bridgePose(bridge().patched, puppet, values);
  if (!r.ok) throw new Error(r.error);
  return Object.fromEntries(r.parts.map((p) => [p.name, p]));
};
/** Mean vertex position of a part. */
const centre = (p: PosedPart): [number, number] => {
  const n = p.vertices.length / 2;
  let x = 0;
  let y = 0;
  for (let i = 0; i < p.vertices.length; i += 2) {
    x += p.vertices[i]!;
    y += p.vertices[i + 1]!;
  }
  return [x / n, y / n];
};
const ys = (p: PosedPart) => p.vertices.filter((_, i) => i % 2 === 1);

beforeAll(() => {
  const out = mkdtempSync(join(tmpdir(), "factory-rig-"));
  result = compileCharacter(CHIBI, { outDir: out, bridge: bridge() });
  puppet = join(out, "chibi.inp2");
});

describe("generated rig: chibi fixture", () => {
  it("passes every stage, including pose-check", () => {
    expect(result.ok, JSON.stringify(result.report.stages, null, 1)).toBe(true);
    expect(result.report.stages.map((s) => `${s.stage}:${s.status}`)).toEqual([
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
  });

  it("each parameter moves exactly the expected parts; the accessory never moves", () => {
    const detail = (result.report.stages.find((s) => s.stage === "pose-check")?.detail as { parameters: PoseCheckDetail[] }).parameters;
    const head = ["Head", "Left Eye", "Right Eye", "Eyebrows", "Nose", "Mouth", "Hair"];
    expect(detail.map((d) => [d.parameter, d.moved])).toEqual([
      ["Head Angle", head],
      ["Body Angle", ["Body", "Shirt", ...head]],
      ["Breath", ["Body", "Shirt", ...head]],
      ["Hair Sway", ["Hair"]],
    ]);
  });

  it("rest pose places every layer where the IR put it", () => {
    // Head layer: 96x96 at (32,30) on a 160x256 canvas -> x -48..48, y -98..-2
    const head = pose().Head!;
    expect(Math.min(...head.vertices.filter((_, i) => i % 2 === 0))).toBeCloseTo(-48, 4);
    expect(Math.max(...ys(head))).toBeCloseTo(-2, 4);
    expect(pose().Badge!.vertices).toEqual(pose({ "Head Angle": [1, 1], "Body Angle": 1, Breath: 1 }).Badge!.vertices);
  });

  it("Head Angle: features shift further than the head (parallax), and the head mesh bulges", () => {
    const rest = pose();
    const turned = pose({ "Head Angle": [1, 0] });
    const shift = (name: string) => centre(turned[name]!)[0] - centre(rest[name]!)[0];
    // head shift 0.08 x 104 (head-group width) = 8.32; features + 50 %; bulge adds to the head's centre.
    expect(shift("Hair")).toBeCloseTo(8.32, 2);
    expect(shift("Left Eye")).toBeCloseTo(8.32 * 1.5, 2);
    expect(shift("Head")).toBeGreaterThan(8.32);
    expect(centre(turned.Body!)).toEqual(centre(rest.Body!));
    const nod = pose({ "Head Angle": [0, 1] });
    expect(centre(nod.Mouth!)[1] - centre(rest.Mouth!)[1]).toBeCloseTo(0.05 * 106 * 1.5, 2); // head group: hair top y -108 to head bottom y -2
  });

  it("Body Angle: rotates about the hips, which stay put", () => {
    const rest = pose();
    const lean = pose({ "Body Angle": 1 });
    const hips = (p: PosedPart) => p.vertices.flatMap((v, i) => (i % 2 === 1 && Math.abs(v - Math.max(...ys(p))) < 1e-3 ? [p.vertices[i - 1]!, v] : []));
    // Body's bottom edge is at the pivot (y = 112); its centre point stays, the ends swing.
    const restHips = hips(rest.Body!);
    const midRest = (restHips[0]! + restHips[restHips.length - 2]!) / 2;
    const leanBottom = lean.Body!.vertices.slice(-2 * (restHips.length / 2));
    const midLean = (leanBottom[0]! + leanBottom[leanBottom.length - 2]!) / 2;
    expect(midLean).toBeCloseTo(midRest, 3);
    expect(centre(lean.Head!)[0]).not.toBeCloseTo(centre(rest.Head!)[0], 1);
  });

  it("Breath: the body stretches up from the hips and the head rides along", () => {
    const rest = pose();
    const breathe = pose({ Breath: 1 });
    // body group spans y -8..112 (120 tall): rise = 0.02 x 120 = 2.4
    expect(Math.min(...ys(breathe.Body!)) - Math.min(...ys(rest.Body!))).toBeCloseTo(-2.4, 2);
    expect(Math.max(...ys(breathe.Body!))).toBeCloseTo(Math.max(...ys(rest.Body!)), 3);
    expect(centre(breathe.Head!)[1] - centre(rest.Head!)[1]).toBeCloseTo(-2.4, 2);
    const half = pose({ Breath: 0.5 });
    expect(centre(half.Head!)[1] - centre(rest.Head!)[1]).toBeCloseTo(-1.2, 2);
  });

  it("Hair Sway is driven by a pendulum: hair lags behind a head turn, then settles", () => {
    const detail = (result.report.stages.find((s) => s.stage === "physics-check")?.detail as { drivers: PhysicsCheckDetail[] }).drivers;
    expect(detail).toEqual([{ driver: "Hair Physics", parameter: "Hair Sway", input: "Head Angle", peak: expect.any(Number), final: 0 }]);
    const sim = bridgeSimulate(bridge().patched, puppet, 240, 1 / 60, { "Head Angle": [1, 0] });
    if (!sim.ok) throw new Error(sim.error);
    const sway = sim.frames.map((f) => f.params["Hair Sway"]![0]);
    // Head moves to +x, so the pendulum swings back toward -x: positive sway first.
    expect(sway[1]).toBeGreaterThan(0.02);
    expect(Math.abs(sway.at(-1)!)).toBeLessThan(0.002);
    expect(sway.some((v) => v < 0)).toBe(true); // it overshoots: a real oscillation, not a ramp
  });

  it("a driven deformation is applied once per frame (patch 0011)", () => {
    const sim = bridgeSimulate(bridge().patched, puppet, 20, 1 / 60, { "Head Angle": [1, 0] });
    if (!sim.ok) throw new Error(sim.error);
    const restX = sim.frames[0]!.parts.Hair![0];
    // Hair 104x40, grid 3x1: bottom row shifts -0.5*104*sway, top row 0 -> centroid -26*sway.
    // The head group adds 8.32 (0.08 x 104).
    for (const f of sim.frames.slice(1)) expect(f.parts.Hair![0] - restX).toBeCloseTo(8.32 - 26 * f.params["Hair Sway"]![0], 3);
  });

  it("Idle loop: breathes, sways, loops without a seam, and the hair reacts through physics", () => {
    const detail = (result.report.stages.find((s) => s.stage === "animation-check")?.detail as { animations: AnimationCheckDetail[] }).animations;
    expect(detail).toEqual([{ animation: "Idle", framesPlayed: 240, travel: expect.any(Number), maxStep: expect.any(Number), seamStep: expect.any(Number) }]);
    expect(detail[0]!.seamStep).toBeLessThanOrEqual(detail[0]!.maxStep);
    const r = bridgeAnimate(bridge().patched, puppet, 0, 240, 1 / 30, true);
    if (!r.ok) throw new Error(r.error);
    const breath = r.frames.map((f) => f.params.Breath![0]);
    expect(Math.max(...breath)).toBeCloseTo(1, 3); // a full breath at mid-loop
    expect(breath[60]).toBeCloseTo(1, 3);
    expect(breath[120]).toBeCloseTo(0, 3); // wrapped back to the start
    // Hair Sway is not animated: the pendulum moves it as the head sways.
    const sway = r.frames.map((f) => f.params["Hair Sway"]![0]);
    expect(Math.max(...sway.map(Math.abs))).toBeGreaterThan(0.005);
    // The head travels further than the hips (it rides the body sway).
    const travel = (name: string) => Math.max(...r.frames.map((f) => Math.abs(f.parts[name]![0] - r.frames[0]!.parts[name]![0])));
    expect(travel("Head")).toBeGreaterThan(travel("Body"));
  });
});
