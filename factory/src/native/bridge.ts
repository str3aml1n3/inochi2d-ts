/**
 * Runs the native bridge (factory/native): the official Inochi2D SDK at the
 * pinned commit. Two builds exist (docs/decisions/0005, 0007):
 *   patched:  pinned SDK + factory/native/patches. Used to build and load.
 *   pristine: pinned SDK unchanged. Used to report upstream defects.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import type { Canonical } from "../inp2/canonical.js";

export const DEFAULT_BRIDGE_DIR = fileURLToPath(new URL("../../native/.work/bin", import.meta.url));
export const NATIVE_DIR = fileURLToPath(new URL("../../native", import.meta.url));

export interface Bridge {
  patched: string;
  pristine: string;
}

export function findBridge(dir = process.env.INOCHI_BRIDGE_DIR ?? DEFAULT_BRIDGE_DIR): Bridge | null {
  const patched = `${dir}/inochi-bridge-patched`;
  const pristine = `${dir}/inochi-bridge-pristine`;
  return existsSync(patched) && existsSync(pristine) ? { patched, pristine } : null;
}

/** The SDK pin, read from native/pins.env so there is a single source of truth. */
export function sdkPin(): { repository: string; commit: string; ldc: string; patches: { file: string; sha256: string }[] } {
  const env = readFileSync(`${NATIVE_DIR}/pins.env`, "utf8");
  const sdk = /INOCHI2D_SDK="[^|]+\|([^|]+)\|([0-9a-f]{40})"/.exec(env);
  const ldc = /LDC_VERSION="([^"]+)"/.exec(env);
  if (!sdk || !ldc) throw new Error("native/pins.env is malformed");
  const patches = (readdirSync(`${NATIVE_DIR}/patches`, { recursive: true }) as string[])
    .filter((f) => f.endsWith(".patch"))
    .sort()
    .map((file) => ({ file, sha256: createHash("sha256").update(readFileSync(`${NATIVE_DIR}/patches/${file}`)).digest("hex") }));
  return { repository: sdk[1]!, commit: sdk[2]!, ldc: ldc[1]!, patches };
}

export interface RunResult {
  status: number | null;
  stdout: string;
  stderr: string;
}

function run(binary: string, args: string[]): RunResult {
  const r = spawnSync(binary, args, { encoding: "utf8", maxBuffer: 512 * 1024 * 1024 });
  return { status: r.status ?? (r.signal ? 128 : null), stdout: r.stdout, stderr: r.stderr.trim() || (r.signal ? `killed by ${r.signal}` : "") };
}

export const bridgeBuild = (bin: string, plan: string, out: string): RunResult => run(bin, ["build", plan, out]);

export type DumpResult = { ok: true; format: number; root: Canonical } | { ok: false; error: string };
export function bridgeDump(bin: string, file: string): DumpResult {
  const r = run(bin, ["dump", file]);
  if (r.status !== 0) return { ok: false, error: r.stderr || `exit ${r.status}` };
  const parsed = JSON.parse(r.stdout) as { format: number; root: Canonical };
  return { ok: true, ...parsed };
}

export interface InspectedNode {
  type: string;
  name: string;
  depth: number;
  translation: [number, number];
  zsort?: number;
  mesh?: { vertices: number; triangles: number };
  textureSlots?: number[];
  /** Masks as the runtime resolved them; source is null when its GUID did not resolve. */
  masks?: { source: string | null; mode: string }[];
  physics?: {
    parameter: string | null;
    model: string;
    mapMode: string;
    gravity: number;
    length: number;
    frequency: number;
    angleDamping: number;
    lengthDamping: number;
    outputScale: [number, number];
    localOnly: boolean;
  };
  children: InspectedNode[];
}

export interface InspectedParameter {
  name: string;
  isVec2: boolean;
  min: [number, number];
  max: [number, number];
  defaults: [number, number];
  axisPoints: [number[], number[]];
  /** node is the bound node's name, or null when the runtime could not resolve it. */
  bindings: { node: string | null; property: string; setCount: number }[];
}

export interface InspectedAnimation {
  timestep: number;
  length: number;
  leadIn: number;
  leadOut: number;
  additive: boolean;
  weight: number;
  /** parameter is the lane's parameter name, or null when the runtime could not resolve it. */
  lanes: { parameter: string | null; axis: number; interpolation: string; mergeMode: string; keyframes: number }[];
}

export interface Inspection {
  loaded: true;
  name: string;
  textures: ({ width: number; height: number; channels: number } | null)[];
  root: InspectedNode;
  parameters: InspectedParameter[];
  animations: InspectedAnimation[];
  messages: string[];
  reserialized: Canonical;
}

export type InspectResult = { ok: true; inspection: Inspection } | { ok: false; error: string };
export function bridgeInspect(bin: string, file: string): InspectResult {
  const r = run(bin, ["inspect", file]);
  if (r.status !== 0) {
    let error = r.stderr || `exit ${r.status}`;
    try {
      const parsed = JSON.parse(r.stdout) as { error?: string };
      if (parsed.error) error = parsed.error;
    } catch {
      /* not JSON: keep stderr */
    }
    return { ok: false, error };
  }
  return { ok: true, inspection: JSON.parse(r.stdout) as Inspection };
}

export interface PosedPart {
  name: string;
  /** Transform offset written by value bindings this frame. */
  offset: { translation: [number, number]; rotation: number };
  /** Deformed world-space vertices after update, flat x,y pairs (what the SDK's DrawList receives). */
  vertices: number[];
}

export type PoseResult = { ok: true; parts: PosedPart[] } | { ok: false; error: string };
/** Loads `file`, sets the given parameter values, runs one update, and reports every Part's geometry. */
export function bridgePose(bin: string, file: string, values: Record<string, number | [number, number]> = {}): PoseResult {
  const args = Object.entries(values).map(([name, v]) => `${name}=${Array.isArray(v) ? v.join(",") : v}`);
  const r = run(bin, ["pose", file, ...args]);
  if (r.status !== 0) return { ok: false, error: r.stderr || `exit ${r.status}` };
  return { ok: true, parts: (JSON.parse(r.stdout) as { parts: PosedPart[] }).parts };
}

export interface SimulatedFrame {
  params: Record<string, [number, number]>;
  /** Vertex centroid of each Part, by name. */
  parts: Record<string, [number, number]>;
}

export type SimulateResult = { ok: true; frames: SimulatedFrame[] } | { ok: false; error: string };
/**
 * Runs the puppet over time with physics drivers on: frame 0 at rest, then
 * `values` held as a step input for `frames` updates of `dt` seconds.
 */
export function bridgeSimulate(bin: string, file: string, frames: number, dt: number, values: Record<string, number | [number, number]> = {}): SimulateResult {
  const args = Object.entries(values).map(([name, v]) => `${name}=${Array.isArray(v) ? v.join(",") : v}`);
  const r = run(bin, ["simulate", file, String(frames), String(dt), ...args]);
  if (r.status !== 0) return { ok: false, error: r.stderr || `exit ${r.status}` };
  return { ok: true, frames: (JSON.parse(r.stdout) as { frames: SimulatedFrame[] }).frames };
}

export interface AnimatedFrame extends SimulatedFrame {
  /** Fractional animation frame that was rendered. */
  frame: number;
}

export type AnimateResult = { ok: true; frames: AnimatedFrame[] } | { ok: false; error: string };
/**
 * Plays animation `index` (file order) with physics drivers on, the way the
 * SDK's AnimationPlayback renders lanes: `frames` updates of `dt` seconds
 * after the first frame at time 0.
 */
export function bridgeAnimate(bin: string, file: string, index: number, frames: number, dt: number, loop = false): AnimateResult {
  const r = run(bin, ["animate", file, String(index), String(frames), String(dt), ...(loop ? ["loop"] : [])]);
  if (r.status !== 0) return { ok: false, error: r.stderr || `exit ${r.status}` };
  return { ok: true, frames: (JSON.parse(r.stdout) as { frames: AnimatedFrame[] }).frames };
}

export interface DrawCommand {
  /** The Part whose mesh the command draws, or null for commands without a mesh. */
  part: string | null;
  state: "normal" | "defineMask" | "maskedDraw" | "compositeBegin" | "compositeEnd" | "compositeBlit" | "unknown";
  blend: number;
  mask: "none" | "mask" | "dodge" | "unknown";
  elements: number;
}

export type DrawResult = { ok: true; commands: DrawCommand[]; vertices: number; indices: number } | { ok: false; error: string };
/** Loads `file`, sets the values, runs one update and the official Puppet.draw, and returns the DrawList commands. */
export function bridgeDraw(bin: string, file: string, values: Record<string, number | [number, number]> = {}): DrawResult {
  const args = Object.entries(values).map(([name, v]) => `${name}=${Array.isArray(v) ? v.join(",") : v}`);
  const r = run(bin, ["draw", file, ...args]);
  if (r.status !== 0) return { ok: false, error: r.stderr || `exit ${r.status}` };
  return { ok: true, ...(JSON.parse(r.stdout) as { commands: DrawCommand[]; vertices: number; indices: number }) };
}
