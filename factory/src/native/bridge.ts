/**
 * Runs the native bridge (factory/native): the official Inochi2D SDK at the
 * pinned commit. Two builds exist (docs/decisions/0005):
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
  const patches = readdirSync(`${NATIVE_DIR}/patches`)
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
  children: InspectedNode[];
}

export interface Inspection {
  loaded: true;
  name: string;
  textures: ({ width: number; height: number; channels: number } | null)[];
  root: InspectedNode;
  parameters: { name: string }[];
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
