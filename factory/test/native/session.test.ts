/**
 * The bridge's resident `serve` mode (roadmap A4) must give exactly what the
 * one-shot commands give: same geometry, same draw list, same animation
 * playback. It also has to be fast enough for an interactive viewer.
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { bridgeAnimate, bridgeDraw, bridgePose, findBridge, type Bridge } from "../../src/native/bridge.js";
import { BridgeSession, commandVertices, type LoadedPuppet } from "../../src/native/session.js";
import { compileCharacter } from "../../src/pipeline/compile.js";

const CHIBI = fileURLToPath(new URL("../fixtures/characters/chibi/character.json", import.meta.url));
const bridge = (): Bridge => {
  const b = findBridge();
  if (!b) throw new Error("native bridge not built: run `npm run native:build` (or set INOCHI_BRIDGE_DIR)");
  return b;
};

let puppet: string;
let session: BridgeSession;
let loaded: LoadedPuppet;

beforeAll(async () => {
  const out = mkdtempSync(join(tmpdir(), "factory-session-"));
  const r = compileCharacter(CHIBI, { outDir: out, bridge: bridge() });
  if (!r.ok) throw new Error("chibi did not compile");
  puppet = join(out, "chibi.inp2");
  session = new BridgeSession(bridge().patched);
  loaded = await session.load(puppet);
});

afterAll(async () => {
  await session?.close();
});

describe("bridge session (serve mode)", () => {
  it("reports the loaded puppet", () => {
    expect(loaded.parameters.map((p) => p.name)).toEqual(["Head Angle", "Body Angle", "Breath", "Hair Sway"]);
    expect(loaded.animations).toEqual([{ timestep: expect.closeTo(1 / 30, 6), length: 120, leadIn: -1, leadOut: -1 }]);
    expect(loaded.parts).toHaveLength(10);
    expect(loaded.textures).toBe(10);
  });

  it("geometry equals the one-shot pose command", async () => {
    const values = { "Head Angle": [1, -0.5] as [number, number], Breath: 0.7 };
    await session.reset();
    await session.set({ "Head Angle": [0, 0], "Body Angle": 0, Breath: 0, "Hair Sway": [0, 1] });
    await session.set(values);
    await session.update(1 / 60, false);
    const frame = await session.frame();
    const posed = bridgePose(bridge().patched, puppet, values);
    if (!posed.ok) throw new Error(posed.error);
    for (const part of posed.parts) {
      const cmd = frame.commands.find((c) => c.part === part.name && (c.state === "normal" || c.state === "maskedDraw"))!;
      const got = commandVertices(frame, cmd, part.vertices.length / 2);
      // pose prints 6 significant digits, frame 7.
      got.forEach((v, i) => expect(v).toBeCloseTo(part.vertices[i]!, 2));
    }
  });

  it("the draw list equals the one-shot draw command, and is self-consistent", async () => {
    await session.set({ "Head Angle": [0, 0], Breath: 0 });
    await session.update(1 / 60, false);
    const frame = await session.frame();
    const once = bridgeDraw(bridge().patched, puppet);
    if (!once.ok) throw new Error(once.error);
    expect(frame.commands.map((c) => [c.part, c.state, c.mask, c.blend, c.elements])).toEqual(once.commands.map((c) => [c.part, c.state, c.mask, c.blend, c.elements]));
    const counts = new Map(frame.commands.map((c) => [c.vtxOffset, 0]));
    const sorted = [...counts.keys()].sort((a, b) => a - b);
    for (const c of frame.commands) {
      // useBaseVertex: indices are relative to the command's base vertex.
      const next = sorted.find((o) => o > c.vtxOffset) ?? frame.vertices.length / 4;
      const idx = frame.indices.slice(c.idxOffset, c.idxOffset + c.elements);
      expect(idx.every((i) => i >= 0 && i < next - c.vtxOffset)).toBe(true);
      expect(c.textures).toHaveLength(1);
    }
    for (let v = 0; v < frame.vertices.length; v += 4) {
      expect(frame.vertices[v + 2]).toBeGreaterThanOrEqual(0);
      expect(frame.vertices[v + 3]).toBeLessThanOrEqual(1);
    }
  });

  it("animation playback equals the one-shot animate command, physics included", async () => {
    const anim = loaded.animations[0]!;
    const frames = 45;
    const once = bridgeAnimate(bridge().patched, puppet, 0, frames, anim.timestep);
    if (!once.ok) throw new Error(once.error);
    // Same starting state as a fresh load: defaults, physics at rest.
    await session.set(Object.fromEntries(loaded.parameters.map((p) => [p.name, p.defaults])));
    await session.reset();
    for (let f = 0; f <= frames; f++) {
      await session.animate(0, f);
      await session.update(anim.timestep, true);
      const got = (await session.frame()).params;
      for (const [name, v] of Object.entries(once.frames[f]!.params)) {
        expect(got[name]![0]).toBeCloseTo(v[0], 4);
        expect(got[name]![1]).toBeCloseTo(v[1], 4);
      }
    }
  });

  it("an error answers the request and leaves the session usable", async () => {
    await expect(session.request({ op: "bogus" })).rejects.toThrow(/unknown op bogus/);
    await expect(session.set({ Nope: 1 })).rejects.toThrow(/no parameter named Nope/);
    await expect(session.frame()).resolves.toMatchObject({ commands: expect.any(Array) });
  });

  it("is fast enough for a live viewer: 600 updates with physics and frames in under 3 s", async () => {
    const start = performance.now();
    for (let f = 0; f < 600; f++) {
      await session.animate(0, f % 120);
      await session.update(1 / 60, true);
      await session.frame();
    }
    expect(performance.now() - start).toBeLessThan(3000);
  });
});
