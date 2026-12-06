/// <reference lib="dom" />
/**
 * The Three.js viewer (ADR-0015) in headless Chromium. The viewer draws the
 * official runtime's DrawList; these tests check what actually reaches the
 * screen:
 *  - the rest pose matches the IR's flattened artwork pixel for pixel
 *    (composite check: placement, y direction, draw order, UVs, textures);
 *  - parameters, animations and physics change the right pixels;
 *  - masks clip as Inochi2D defines them;
 *  - the controls work.
 */
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { CharacterIR } from "../../src/ir/types.js";
import { bridgeBuild, findBridge, type Bridge } from "../../src/native/bridge.js";
import { compileCharacter } from "../../src/pipeline/compile.js";
import type { PuppetPlan } from "../../src/plan/types.js";
import { startViewer, type Viewer } from "../../src/viewer/server.js";

const CHIBI = fileURLToPath(new URL("../fixtures/characters/chibi/character.json", import.meta.url));
const MINIMAL = fileURLToPath(new URL("../fixtures/characters/minimal/character.json", import.meta.url));
const bridge = (): Bridge => {
  const b = findBridge();
  if (!b) throw new Error("native bridge not built: run `npm run native:build` (or set INOCHI_BRIDGE_DIR)");
  return b;
};

type Rgba = number[];
interface Shot {
  width: number;
  height: number;
  data: Rgba;
}

let browser: Browser;
let out: string;
const viewers: Viewer[] = [];
const errors: string[] = [];

async function open(file: string, query = "auto=0"): Promise<{ page: Page; viewer: Viewer }> {
  const viewer = await startViewer({ file, bin: bridge().patched });
  viewers.push(viewer);
  const page = await browser.newPage({ viewport: { width: 1000, height: 800 }, deviceScaleFactor: 1 });
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  await page.goto(`${viewer.url}?${query}`);
  await page.evaluate(() => (window as unknown as { __viewer: { ready: Promise<void> } }).__viewer.ready);
  return { page, viewer };
}

const step = (page: Page, request: object) =>
  page.evaluate((r) => (window as unknown as { __viewer: { step(r: object): Promise<unknown> } }).__viewer.step(r), request);

/** Reads the WebGL canvas back (preserveDrawingBuffer is on). */
const shot = (page: Page): Promise<Shot> =>
  page.evaluate(() => {
    const c = document.querySelector("#stage canvas") as HTMLCanvasElement;
    const t = document.createElement("canvas");
    t.width = c.width;
    t.height = c.height;
    const g = t.getContext("2d")!;
    g.drawImage(c, 0, 0);
    return { width: c.width, height: c.height, data: Array.from(g.getImageData(0, 0, c.width, c.height).data) };
  });

/** The IR's layers drawn back to front at their placements over white, in the page's 2D canvas. */
async function composite(page: Page, irPath: string): Promise<Shot> {
  const ir = JSON.parse(readFileSync(irPath, "utf8")) as CharacterIR;
  const layers = ir.layers.map((l) => ({ x: l.placement.x, y: l.placement.y, src: `data:image/png;base64,${readFileSync(join(dirname(irPath), l.artwork.path)).toString("base64")}` }));
  return page.evaluate(
    async ({ w, h, layers }) => {
      const t = document.createElement("canvas");
      t.width = w;
      t.height = h;
      const g = t.getContext("2d")!;
      g.fillStyle = "#ffffff";
      g.fillRect(0, 0, w, h);
      for (const l of layers) {
        const img = new Image();
        img.src = l.src;
        await img.decode();
        g.drawImage(img, l.x, l.y);
      }
      return { width: w, height: h, data: Array.from(g.getImageData(0, 0, w, h).data) };
    },
    { w: ir.canvas.width, h: ir.canvas.height, layers },
  );
}

/** Per-pixel largest channel difference. */
const diff = (a: Shot, b: Shot): number[] => {
  const d: number[] = [];
  for (let i = 0; i < a.data.length; i += 4) d.push(Math.max(...[0, 1, 2].map((c) => Math.abs(a.data[i + c]! - b.data[i + c]!))));
  return d;
};
const pixel = (s: Shot, x: number, y: number): Rgba => s.data.slice((y * s.width + x) * 4, (y * s.width + x) * 4 + 4);
const near = (a: Rgba, b: Rgba, tol = 12) => [0, 1, 2].every((c) => Math.abs(a[c]! - b[c]!) <= tol);

let chibi: string;

beforeAll(async () => {
  out = mkdtempSync(join(tmpdir(), "factory-viewer-"));
  const r = compileCharacter(CHIBI, { outDir: out, bridge: bridge() });
  if (!r.ok) throw new Error("chibi did not compile");
  chibi = r.puppetPath!;
  browser = await chromium.launch();
});

afterAll(async () => {
  await browser?.close();
  for (const v of viewers) await v.close();
});

describe("viewer: chibi fixture", () => {
  it("loads without errors and draws back to front, as the runtime orders it", async () => {
    const { page } = await open(chibi);
    const last = await page.evaluate(() => (window as unknown as { __viewer: { last: { order: string[] } } }).__viewer.last);
    expect(last.order).toEqual(["Body", "Shirt", "Head", "Left Eye", "Right Eye", "Eyebrows", "Nose", "Mouth", "Hair", "Badge"]);
    expect(await page.getByTestId("status").textContent()).toContain("82 vertices, 10 draw commands");
    expect(errors).toEqual([]);
  });

  it("the rest pose matches the IR's flattened artwork pixel for pixel", async () => {
    const { page } = await open(chibi, "auto=0&canvas=160x256&scale=1");
    const rendered = await shot(page);
    const expected = await composite(page, CHIBI);
    expect([rendered.width, rendered.height]).toEqual([160, 256]);
    const d = diff(rendered, expected);
    // Measured: largest channel difference 4/255 (texture filtering at texel centres).
    expect(Math.max(...d)).toBeLessThanOrEqual(8);
  });

  it("Head Angle moves the head's pixels and leaves the body's alone", async () => {
    const { page } = await open(chibi, "auto=0&canvas=160x256&scale=1");
    const rest = await shot(page);
    await step(page, { values: { "Head Angle": [1, 0] }, dt: 1 / 60, drivers: false });
    const turned = await shot(page);
    const d = diff(rest, turned);
    const changed = (y0: number, y1: number) => d.slice(y0 * 160, y1 * 160).filter((v) => v > 16).length;
    expect(changed(30, 120)).toBeGreaterThan(300); // head, face and hair rows
    expect(changed(190, 256)).toBe(0); // shirt and legs
  });

  it("the Idle animation breathes and the hair keeps moving through physics", async () => {
    const { page } = await open(chibi, "auto=0&canvas=160x256&scale=1");
    const rest = await shot(page);
    let hair = 0;
    for (let f = 0; f <= 60; f++) {
      const s = (await step(page, { animate: { index: 0, frame: f }, dt: 1 / 30, drivers: true })) as { params: Record<string, [number, number]> };
      hair = Math.max(hair, Math.abs(s.params["Hair Sway"]![0]));
    }
    const mid = await shot(page);
    expect(diff(rest, mid).filter((v) => v > 16).length).toBeGreaterThan(500);
    expect(hair).toBeGreaterThan(0.005);
  });

  it("the controls drive the runtime: a slider sets its parameter, Play runs the animation", async () => {
    const { page } = await open(chibi, "auto=1");
    await page.getByTestId("param-Head Angle-x").fill("1");
    await page.waitForFunction(() => (window as unknown as { __viewer: { last: { params: Record<string, number[]> } } }).__viewer.last.params["Head Angle"]![0] === 1);
    await page.getByTestId("animation").selectOption("0");
    await page.getByTestId("play").click();
    await page.waitForFunction(() => (window as unknown as { __viewer: { last: { params: Record<string, number[]> } } }).__viewer.last.params.Breath![0]! > 0.2);
    expect(await page.getByTestId("play").textContent()).toBe("Stop");
    expect(errors).toEqual([]);
  });
});

describe("viewer: face fixture (IR 0.2.0)", () => {
  it("the rest pose matches the IR's flattened artwork pixel for pixel", async () => {
    const FACE = fileURLToPath(new URL("../fixtures/characters/face/character.json", import.meta.url));
    const r = compileCharacter(FACE, { outDir: mkdtempSync(join(out, "face-")), bridge: bridge() });
    if (!r.ok) throw new Error("face did not compile");
    const { page } = await open(r.puppetPath!, "auto=0&canvas=200x280&scale=1");
    const d = diff(await shot(page), await composite(page, FACE));
    expect(Math.max(...d)).toBeLessThanOrEqual(8);
    expect(errors).toEqual([]);
  });
});

describe("viewer: masks", () => {
  it("clips a masked part to its source and cuts a dodged part out of it", async () => {
    const dir = mkdtempSync(join(out, "masks-"));
    const m = compileCharacter(MINIMAL, { outDir: dir, bridge: bridge() });
    if (!m.ok) throw new Error("minimal did not compile");
    const { animations: _a, parameters: _p, ...rest } = JSON.parse(readFileSync(join(dir, "minimal.plan.json"), "utf8")) as PuppetPlan;
    const quad = (hw: number, hh: number) => ({ vertices: [-hw, -hh, hw, -hh, hw, hh, -hw, hh], uvs: [0, 0, 1, 0, 1, 1, 0, 1], indices: [0, 1, 2, 2, 3, 0] });
    // Eye White: blue 8x12 at the origin. Iris: skin 6x6 at x+2, masked by
    // the eye white. Shine: skin 6x6 at the origin, dodged by the eye white
    // and masked by the iris (it shows only inside the iris, outside the white).
    const plan = (masks: boolean): PuppetPlan => ({
      ...rest,
      nodes: [
        { type: "Node", name: "Rig", translation: [0, 0] },
        { type: "Part", name: "Eye White", parent: 0, translation: [0, 0], zsort: 2, textures: [0], mesh: quad(4, 6) },
        { type: "Part", name: "Iris", parent: 0, translation: [2, 0], zsort: 1, textures: [1], mesh: quad(3, 3), ...(masks ? { masks: [{ source: 1, mode: "mask" as const }] } : {}) },
        { type: "Part", name: "Shine", parent: 0, translation: [-6, 0], zsort: 0, textures: [1], mesh: quad(1, 1), ...(masks ? { masks: [{ source: 1, mode: "dodge" as const }] } : {}) },
      ],
    });
    const files = [false, true].map((masks) => {
      writeFileSync(join(dir, `m${masks}.plan.json`), JSON.stringify(plan(masks)));
      const file = join(dir, `m${masks}.inp2`);
      const b = bridgeBuild(bridge().patched, join(dir, `m${masks}.plan.json`), file);
      if (b.status !== 0) throw new Error(b.stderr);
      return file;
    });
    const shots: Shot[] = [];
    for (const file of files) {
      const { page } = await open(file, "auto=0&canvas=20x20&scale=10");
      shots.push(await shot(page));
    }
    const [plain, masked] = shots as [Shot, Shot];
    const BLUE = [0x3a, 0x6e, 0xa5];
    const SKIN = [0xf2, 0xd0, 0xb5];
    const WHITE = [255, 255, 255];
    // Puppet x -> pixel (x + 10) * 10; sample pixel centres.
    const at = (s: Shot, x: number, y: number) => pixel(s, Math.floor((x + 10) * 10), Math.floor((y + 10) * 10));
    // Iris beyond the eye white's right edge (x 4..5): drawn without the mask, cut with it.
    expect(near(at(plain, 4.5, 0), SKIN)).toBe(true);
    expect(near(at(masked, 4.5, 0), WHITE)).toBe(true);
    // Iris inside the eye white: drawn either way.
    expect(near(at(masked, 0, 0), SKIN)).toBe(true);
    // Shine (x -7..-5) is dodged where it overlaps the eye white (x > -4: none), so it stays whole.
    expect(near(at(masked, -6, 0), SKIN)).toBe(true);
    // The eye white is not masked.
    expect(near(at(masked, -3.5, 5), BLUE)).toBe(true);
  });

  it("a dodge mask removes the part where its source is drawn", async () => {
    const dir = mkdtempSync(join(out, "dodge-"));
    const m = compileCharacter(MINIMAL, { outDir: dir, bridge: bridge() });
    if (!m.ok) throw new Error("minimal did not compile");
    const { animations: _a, parameters: _p, ...rest } = JSON.parse(readFileSync(join(dir, "minimal.plan.json"), "utf8")) as PuppetPlan;
    const quad = (hw: number, hh: number) => ({ vertices: [-hw, -hh, hw, -hh, hw, hh, -hw, hh], uvs: [0, 0, 1, 0, 1, 1, 0, 1], indices: [0, 1, 2, 2, 3, 0] });
    const plan: PuppetPlan = {
      ...rest,
      nodes: [
        { type: "Node", name: "Rig", translation: [0, 0] },
        { type: "Part", name: "Cutter", parent: 0, translation: [-3, 0], zsort: 2, textures: [0], mesh: quad(2, 2) },
        // Front-most skin quad over the left half: dodged by the cutter, it disappears there.
        { type: "Part", name: "Cover", parent: 0, translation: [0, 0], zsort: 0, textures: [1], mesh: quad(6, 3), masks: [{ source: 1, mode: "dodge" }] },
      ],
    };
    writeFileSync(join(dir, "dodge.plan.json"), JSON.stringify(plan));
    const file = join(dir, "dodge.inp2");
    const b = bridgeBuild(bridge().patched, join(dir, "dodge.plan.json"), file);
    if (b.status !== 0) throw new Error(b.stderr);
    const { page } = await open(file, "auto=0&canvas=20x20&scale=10");
    const s = await shot(page);
    const at = (x: number, y: number) => pixel(s, Math.floor((x + 10) * 10), Math.floor((y + 10) * 10));
    expect(near(at(-3, 0), [0x3a, 0x6e, 0xa5])).toBe(true); // cutter shows through the cover
    expect(near(at(3, 0), [0xf2, 0xd0, 0xb5])).toBe(true); // cover elsewhere
  });
});
