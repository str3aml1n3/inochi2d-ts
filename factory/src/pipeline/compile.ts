/**
 * Headless compiler pipeline: character IR (0.2.0; 0.1.0 migrated on read) -> native INP2 puppet.
 *
 *   read-ir -> validate-ir -> load-artwork -> build-plan -> native-build
 *     -> verify-stream -> runtime-load -> draw-check -> pose-check -> physics-check -> animation-check
 *     -> upstream-check
 *
 * Construction, serialization and loading all happen in the official
 * Inochi2D SDK (factory/native, see docs/decisions/0005). TypeScript only
 * validates inputs, plans which SDK objects to build, and checks the result.
 *
 * Every failed stage writes <id>.diagnostics.json. Reports contain no
 * timestamps or absolute paths, so identical inputs give identical outputs.
 */
import { copyFileSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve, sep } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { decodeINP2, toCanonical, type Canonical, DataObject } from "../inp2/index.js";
import { IR_SCHEMA_PATH, validateIR, type IRIssue } from "../ir/validate.js";
import { IR_VERSION, type CharacterIR } from "../ir/types.js";
import { bridgeBuild, bridgeDump, bridgeInspect, bridgePose, bridgeSimulate, bridgeAnimate, bridgeDraw, sdkPin, type Bridge, type InspectedNode, type Inspection } from "../native/bridge.js";
import { planFromIR } from "../plan/from-ir.js";
import { PLAN_VERSION, type PuppetPlan } from "../plan/types.js";
import { PLAN_SCHEMA_PATH, planProblems } from "../plan/validate.js";
import { sha256Hex } from "../util/hash.js";
import { readPngInfo } from "../util/png.js";

export const FACTORY_VERSION = "0.11.0";

/** The SDK's serialized TypeId where it differs from the class name (meshdeformer.d: `@TypeId("MeshGroup")`). */
const SERIALIZED_TYPE: Record<string, string> = { MeshDeformer: "MeshGroup" };

export type StageName =
  | "read-ir"
  | "validate-ir"
  | "load-artwork"
  | "build-plan"
  | "native-build"
  | "verify-stream"
  | "runtime-load"
  | "draw-check"
  | "pose-check"
  | "physics-check"
  | "animation-check"
  | "upstream-check";
export type StageStatus = "pass" | "fail" | "known-upstream-defects";

export interface StageRecord {
  stage: StageName;
  status: StageStatus;
  detail?: unknown;
}

/**
 * Fields the SDK writes but does not read back. With the local patches at the
 * current pin (docs/decisions/0007) the round trip is lossless, so this is
 * empty. It stays as the single place to allow-list a loss, with a reason.
 */
export const KNOWN_ROUNDTRIP_LOSSES: RegExp[] = [];

export interface BuildReport {
  factoryVersion: string;
  irVersion: string;
  planVersion: string;
  schemas: { ir: string; plan: string };
  sdk: ReturnType<typeof sdkPin>;
  inputs: { ir: { sha256: string }; artwork: { layer: string; path: string; sha256: string; width: number; height: number }[] };
  outputs?: { puppet: { file: string; bytes: number; sha256: string }; plan: { file: string; sha256: string } };
  stages: StageRecord[];
}

export interface CompileOptions {
  outDir: string;
  bridge: Bridge | null;
}

export interface CompileResult {
  ok: boolean;
  report: BuildReport;
  puppetPath?: string;
  reportPath: string;
  runtimePath?: string;
  diagnosticsPath?: string;
  /** true when the unmodified pinned SDK cannot load the output (see ADR-0006). */
  needsPatchedSdk: boolean;
}

class StageFailure extends Error {
  constructor(
    readonly stage: StageName,
    message: string,
    readonly issues: unknown[] = [],
  ) {
    super(message);
  }
}

const stableJson = (v: unknown): string => `${JSON.stringify(v, null, 2)}\n`;

interface LoadedArtwork {
  file: string;
  width: number;
  height: number;
  sha256: string;
  bytes: Uint8Array;
}

function loadArtwork(ir: CharacterIR, irDir: string): LoadedArtwork[] {
  const root = realpathSync(irDir);
  const out: LoadedArtwork[] = [];
  const issues: IRIssue[] = [];
  ir.layers.forEach((layer, i) => {
    const at = `/layers/${i}/artwork`;
    let file: string;
    try {
      file = realpathSync(resolve(root, layer.artwork.path));
    } catch {
      issues.push({ path: `${at}/path`, message: `file not found: ${layer.artwork.path}` });
      return;
    }
    if (!file.startsWith(root + sep)) {
      issues.push({ path: `${at}/path`, message: "artwork resolves outside the IR directory" });
      return;
    }
    const bytes = new Uint8Array(readFileSync(file));
    const sha = sha256Hex(bytes);
    if (sha !== layer.artwork.sha256) {
      issues.push({ path: `${at}/sha256`, message: `sha256 mismatch: IR says ${layer.artwork.sha256}, file is ${sha}` });
      return;
    }
    let info;
    try {
      info = readPngInfo(bytes);
    } catch (e) {
      issues.push({ path: `${at}/path`, message: `invalid PNG: ${(e as Error).message}` });
      return;
    }
    const { x, y } = layer.placement;
    if (x < 0 || y < 0 || x + info.width > ir.canvas.width || y + info.height > ir.canvas.height) {
      issues.push({
        path: `/layers/${i}/placement`,
        message: `${info.width}x${info.height} layer at (${x},${y}) does not fit the ${ir.canvas.width}x${ir.canvas.height} canvas`,
      });
      return;
    }
    out.push({ file, width: info.width, height: info.height, sha256: sha, bytes });
  });
  if (issues.length) throw new StageFailure("load-artwork", `${issues.length} artwork problem(s)`, issues);
  return out;
}

/** Paths (".a.b[0].c") where two canonical trees differ. */
export function canonicalDiff(a: Canonical, b: Canonical, path = ""): string[] {
  const isObj = (x: Canonical): x is { $object: [string, Canonical][] } => typeof x === "object" && x !== null && "$object" in x;
  if (isObj(a) && isObj(b)) {
    const out: string[] = [];
    const bm = new Map(b.$object);
    const keysA = a.$object.map(([k]) => k);
    const keysB = b.$object.map(([k]) => k);
    for (const k of keysA) if (!bm.has(k)) out.push(`${path}.${k}`);
    for (const k of keysB) if (!keysA.includes(k)) out.push(`${path}.${k}`);
    for (const [k, v] of a.$object) if (bm.has(k)) out.push(...canonicalDiff(v, bm.get(k)!, `${path}.${k}`));
    return out;
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return [path];
    return a.flatMap((v, i) => canonicalDiff(v, b[i]!, `${path}[${i}]`));
  }
  return isDeepStrictEqual(a, b) ? [] : [path];
}

/** Compares what the official runtime constructed against the plan. Returns mismatches. */
export function structureMismatches(plan: PuppetPlan, art: { width: number; height: number }[], ins: Inspection): string[] {
  const problems: string[] = [];
  if (ins.name !== plan.puppet.name) problems.push(`puppet name ${JSON.stringify(ins.name)} != ${JSON.stringify(plan.puppet.name)}`);
  if (ins.textures.length !== art.length) problems.push(`${ins.textures.length} textures loaded, expected ${art.length}`);
  art.forEach((a, i) => {
    const t = ins.textures[i];
    if (!t || t.width !== a.width || t.height !== a.height) problems.push(`texture ${i} is ${t ? `${t.width}x${t.height}` : "missing"}, expected ${a.width}x${a.height}`);
  });

  // Flatten the runtime tree in plan order (depth-first, children in order).
  const flat: { node: InspectedNode; parent: InspectedNode | null }[] = [];
  const walk = (n: InspectedNode, parent: InspectedNode | null) => {
    flat.push({ node: n, parent });
    n.children.forEach((c) => walk(c, n));
  };
  ins.root.children.forEach((c) => walk(c, ins.root));
  if (flat.length !== plan.nodes.length) problems.push(`${flat.length} nodes loaded, expected ${plan.nodes.length}`);
  const close = (a: number, b: number) => Math.abs(a - b) <= 1e-4;
  plan.nodes.forEach((p, i) => {
    const got = flat[i];
    if (!got) return;
    const where = `node ${i} (${p.name})`;
    if (got.node.type !== (SERIALIZED_TYPE[p.type] ?? p.type)) problems.push(`${where}: type ${got.node.type}`);
    if (got.node.name !== p.name) problems.push(`${where}: name ${JSON.stringify(got.node.name)}`);
    const expectedParent = p.parent === undefined ? ins.root : flat[p.parent]?.node;
    if (got.parent !== expectedParent) problems.push(`${where}: wrong parent`);
    const [tx, ty] = p.translation ?? [0, 0];
    if (!close(got.node.translation[0], tx) || !close(got.node.translation[1], ty)) problems.push(`${where}: translation ${got.node.translation.join(",")}`);
    if (p.type === "SimplePhysics") {
      const ph = got.node.physics;
      const expected = {
        parameter: plan.parameters?.[p.parameter]?.name ?? null,
        model: p.model,
        mapMode: p.mapMode,
        gravity: p.gravity,
        length: p.length,
        frequency: p.frequency,
        angleDamping: p.angleDamping,
        lengthDamping: p.lengthDamping,
        outputScale: p.outputScale,
        localOnly: p.localOnly,
      };
      const near = (a: unknown, b: unknown): boolean =>
        typeof a === "number" && typeof b === "number" ? close(a, b) : Array.isArray(a) && Array.isArray(b) ? a.length === b.length && a.every((v, k) => near(v, b[k])) : a === b;
      if (!ph || !Object.entries(expected).every(([k, v]) => near((ph as Record<string, unknown>)[k], v))) problems.push(`${where}: physics ${JSON.stringify(ph)}`);
    }
    if (p.type === "MeshDeformer" && (got.node.mesh?.vertices !== p.mesh.vertices.length / 2 || got.node.mesh?.triangles !== p.mesh.indices.length / 3))
      problems.push(`${where}: deformer mesh ${JSON.stringify(got.node.mesh)}`);
    if (p.type === "Part") {
      if (got.node.zsort !== p.zsort) problems.push(`${where}: zsort ${got.node.zsort}`);
      if (got.node.mesh?.vertices !== p.mesh.vertices.length / 2 || got.node.mesh?.triangles !== p.mesh.indices.length / 3)
        problems.push(`${where}: mesh ${JSON.stringify(got.node.mesh)}`);
      if (!isDeepStrictEqual(got.node.textureSlots, p.textures)) problems.push(`${where}: texture slots ${JSON.stringify(got.node.textureSlots)}`);
      const masks = (p.masks ?? []).map((m) => ({ source: plan.nodes[m.source]?.name ?? null, mode: m.mode }));
      if (!isDeepStrictEqual(got.node.masks ?? [], masks)) problems.push(`${where}: masks ${JSON.stringify(got.node.masks)}`);
    }
  });

  const params = plan.parameters ?? [];
  if (ins.parameters.length !== params.length) problems.push(`${ins.parameters.length} parameters loaded, expected ${params.length}`);
  params.forEach((p, i) => {
    const got = ins.parameters[i];
    if (!got) return;
    const where = `parameter ${i} (${p.name})`;
    if (got.name !== p.name) problems.push(`${where}: name ${JSON.stringify(got.name)}`);
    if (got.isVec2 !== p.isVec2) problems.push(`${where}: isVec2 ${got.isVec2}`);
    for (const key of ["min", "max", "defaults"] as const)
      if (!got[key].every((v, a) => close(v, p[key][a]!))) problems.push(`${where}: ${key} ${got[key].join(",")}`);
    if (!isDeepStrictEqual(got.axisPoints.map((ax) => ax.map((v) => Math.round(v * 1e6))), p.axisPoints.map((ax) => ax.map((v) => Math.round(v * 1e6)))))
      problems.push(`${where}: axis points ${JSON.stringify(got.axisPoints)}`);
    // Bindings whose node GUID does not resolve are dropped by Parameter.finalize,
    // so a count or target mismatch means node references were lost.
    if (got.bindings.length !== p.bindings.length) problems.push(`${where}: ${got.bindings.length} bindings loaded, expected ${p.bindings.length}`);
    p.bindings.forEach((b, j) => {
      const gb = got.bindings[j];
      if (!gb) return;
      const expectedNode = plan.nodes[b.node]?.name;
      if (gb.node !== expectedNode || gb.property !== b.property)
        problems.push(`${where}: binding ${j} targets ${gb.node}.${gb.property}, expected ${expectedNode}.${b.property}`);
    });
  });

  // Animations carry no name in the file (ADR-0011): compare by index.
  const anims = plan.animations ?? [];
  if ((ins.animations ?? []).length !== anims.length) problems.push(`${(ins.animations ?? []).length} animations loaded, expected ${anims.length}`);
  anims.forEach((a, i) => {
    const got = ins.animations?.[i];
    if (!got) return;
    const where = `animation ${i} (${a.name})`;
    if (!close(got.timestep, a.timestep) || got.length !== a.length) problems.push(`${where}: timestep ${got.timestep}, length ${got.length}`);
    if (got.leadIn !== (a.leadIn ?? -1) || got.leadOut !== (a.leadOut ?? -1)) problems.push(`${where}: lead-in/out ${got.leadIn}/${got.leadOut}`);
    if (got.additive !== (a.additive ?? false) || !close(got.weight, a.weight ?? 1)) problems.push(`${where}: additive ${got.additive}, weight ${got.weight}`);
    if (got.lanes.length !== a.lanes.length) problems.push(`${where}: ${got.lanes.length} lanes loaded, expected ${a.lanes.length}`);
    a.lanes.forEach((l, j) => {
      const gl = got.lanes[j];
      if (!gl) return;
      const expected = { parameter: params[l.parameter]?.name ?? null, axis: l.axis, interpolation: l.interpolation, mergeMode: l.mergeMode ?? "forced", keyframes: l.keyframes.length };
      if (!isDeepStrictEqual(gl, expected)) problems.push(`${where}: lane ${j} is ${JSON.stringify(gl)}, expected ${JSON.stringify(expected)}`);
    });
  });
  return problems;
}

export interface DrawCheckDetail {
  /** Parts in the order the runtime draws them (back to front). */
  order: string[];
  masked: string[];
  commands: number;
}

/**
 * Runs the official Puppet.draw at rest and checks the DrawList against the
 * plan: every Part is drawn exactly once, with its whole index range; Parts
 * are drawn from the highest effective zsort (sum along the parent chain) to
 * the lowest; a masked Part is drawn in maskedDraw state right after one
 * defineMask command per mask, naming the plan's sources and modes in order;
 * an unmasked Part is drawn in normal state.
 */
export function drawCheck(bin: string, file: string, plan: PuppetPlan): { problems: string[]; detail: DrawCheckDetail } {
  const problems: string[] = [];
  const r = bridgeDraw(bin, file);
  if (!r.ok) return { problems: [`draw failed: ${r.error}`], detail: { order: [], masked: [], commands: 0 } };
  const parts = plan.nodes.flatMap((n, i) => (n.type === "Part" ? [{ n, i }] : []));
  const zsort = (i: number): number => {
    const n = plan.nodes[i]!;
    return (n.type === "Part" ? n.zsort : 0) + (n.parent === undefined ? 0 : zsort(n.parent));
  };
  const drawn = r.commands.filter((c) => c.state === "normal" || c.state === "maskedDraw");
  const order = drawn.map((c) => c.part ?? "?");
  for (const { n } of parts) {
    const count = order.filter((name) => name === n.name).length;
    if (count !== 1) problems.push(`${n.name} is drawn ${count} times`);
  }
  if (drawn.length !== parts.length) problems.push(`${drawn.length} draws for ${parts.length} parts`);
  const byName = new Map(parts.map(({ n, i }) => [n.name, { n, i, z: zsort(i) }]));
  drawn.forEach((c, k) => {
    const part = c.part === null ? undefined : byName.get(c.part);
    if (!part) return;
    if (c.elements !== part.n.mesh.indices.length) problems.push(`${part.n.name} draws ${c.elements} indices, its mesh has ${part.n.mesh.indices.length}`);
    const prev = k > 0 && drawn[k - 1]!.part !== null ? byName.get(drawn[k - 1]!.part!) : undefined;
    if (prev && prev.z < part.z) problems.push(`${part.n.name} (zsort ${part.z}) is drawn after ${prev.n.name} (zsort ${prev.z})`);
    const masks = part.n.masks ?? [];
    if (c.state !== (masks.length ? "maskedDraw" : "normal")) problems.push(`${part.n.name} is drawn in ${c.state} state`);
    if (masks.length) {
      const at = r.commands.indexOf(c);
      const defs = r.commands.slice(at - masks.length, at);
      const expected = masks.map((m) => ({ part: plan.nodes[m.source]!.name, state: "defineMask", mask: m.mode }));
      const got = defs.map((d) => ({ part: d.part, state: d.state, mask: d.mask }));
      if (!isDeepStrictEqual(got, expected)) problems.push(`${part.n.name} mask definitions are ${JSON.stringify(got)}, expected ${JSON.stringify(expected)}`);
    }
  });
  const masked = parts.filter(({ n }) => n.masks?.length).map(({ n }) => n.name);
  return { problems, detail: { order, masked, commands: r.commands.length } };
}

export interface PoseCheckDetail {
  parameter: string;
  moved: string[];
  /** Largest vertex displacement from rest, in puppet pixels, over all probes. */
  maxShift: number;
}

/**
 * Loads the puppet in the official runtime, poses each parameter at the min and
 * max of each of its axes (others at their defaults), and compares every Part's
 * deformed world-space vertices with the rest pose. A Part must move under a
 * parameter exactly when it, or one of its ancestors, is bound to it.
 */
export function poseCheck(bin: string, file: string, plan: PuppetPlan): { problems: string[]; detail: PoseCheckDetail[] } {
  const problems: string[] = [];
  const detail: PoseCheckDetail[] = [];
  const rest = bridgePose(bin, file);
  if (!rest.ok) return { problems: [`rest pose failed: ${rest.error}`], detail };
  const partNodes = plan.nodes.flatMap((n, i) => (n.type === "Part" ? [i] : []));
  if (rest.parts.length !== partNodes.length) return { problems: [`${rest.parts.length} parts posed, expected ${partNodes.length}`], detail };
  const finite = (parts: { vertices: number[] }[]) => parts.every((p) => p.vertices.every(Number.isFinite));
  if (!finite(rest.parts)) problems.push("rest pose has non-finite vertices");
  const isUnder = (node: number, ancestors: Set<number>): boolean => {
    for (let n: number | undefined = node; n !== undefined; n = plan.nodes[n]!.parent) if (ancestors.has(n)) return true;
    return false;
  };

  for (const param of plan.parameters ?? []) {
    const bound = new Set(param.bindings.map((b) => b.node));
    const expected = partNodes.filter((n) => isUnder(n, bound));
    const shift = new Map<number, number>();
    for (const axis of param.isVec2 ? [0, 1] : [0])
      for (const end of [param.min[axis]!, param.max[axis]!]) {
        const value: [number, number] = [...param.defaults];
        value[axis] = end;
        const r = bridgePose(bin, file, { [param.name]: param.isVec2 ? value : value[0] });
        if (!r.ok) {
          problems.push(`${param.name} = ${value.join(",")}: pose failed: ${r.error}`);
          continue;
        }
        if (!finite(r.parts)) problems.push(`${param.name} = ${value.join(",")}: non-finite vertices`);
        r.parts.forEach((p, k) => {
          const d = Math.max(0, ...p.vertices.map((v, j) => Math.abs(v - rest.parts[k]!.vertices[j]!)));
          shift.set(partNodes[k]!, Math.max(shift.get(partNodes[k]!) ?? 0, d));
        });
      }
    const moved = partNodes.filter((n) => (shift.get(n) ?? 0) > 1e-3);
    const name = (n: number) => plan.nodes[n]!.name;
    if (!isDeepStrictEqual(moved, expected))
      problems.push(`${param.name} moved [${moved.map(name).join(", ")}], expected [${expected.map(name).join(", ")}]`);
    detail.push({ parameter: param.name, moved: moved.map(name), maxShift: Math.round(Math.max(0, ...shift.values()) * 1000) / 1000 });
  }
  return { problems, detail };
}

export interface PhysicsCheckDetail {
  driver: string;
  parameter: string;
  /** The parameter stepped to move the driver's anchor, or null if none does. */
  input: string | null;
  /** Largest swing of the driven parameter (X) after the step. */
  peak: number;
  /** Driven value (X) on the last frame. */
  final: number;
}

/** Seconds simulated and frame time for physics-check. */
export const PHYSICS_CHECK = { frames: 240, dt: 1 / 60, minPeak: 0.005, settled: 0.002 } as const;

/**
 * For each SimplePhysics node: step a parameter that moves one of its
 * ancestors to its max (axis X) and run the official runtime with physics on.
 * The driven parameter must swing (peak above minPeak) and settle (its last
 * 30 frames vary less than `settled`), with finite values throughout.
 */
export function physicsCheck(bin: string, file: string, plan: PuppetPlan): { problems: string[]; detail: PhysicsCheckDetail[] } {
  const problems: string[] = [];
  const detail: PhysicsCheckDetail[] = [];
  const params = plan.parameters ?? [];
  plan.nodes.forEach((n, i) => {
    if (n.type !== "SimplePhysics") return;
    const driven = params[n.parameter]!;
    const ancestors = new Set<number>();
    for (let a = n.parent; a !== undefined; a = plan.nodes[a]!.parent) ancestors.add(a);
    const input = params.find((p) => p !== driven && p.bindings.some((b) => ancestors.has(b.node) && b.property.startsWith("transform.t")));
    if (!input) {
      detail.push({ driver: n.name, parameter: driven.name, input: null, peak: 0, final: 0 });
      return;
    }
    const value: [number, number] = [input.max[0], input.defaults[1]];
    const r = bridgeSimulate(bin, file, PHYSICS_CHECK.frames, PHYSICS_CHECK.dt, { [input.name]: input.isVec2 ? value : value[0] });
    if (!r.ok) {
      problems.push(`${n.name}: simulation failed: ${r.error}`);
      return;
    }
    const xs = r.frames.map((f) => f.params[driven.name]?.[0] ?? Number.NaN);
    if (!xs.every(Number.isFinite) || !r.frames.every((f) => Object.values(f.parts).flat().every(Number.isFinite)))
      problems.push(`${n.name}: non-finite values during simulation`);
    const rest = xs[0]!;
    const peak = Math.max(...xs.map((x) => Math.abs(x - rest)));
    const tail = xs.slice(-30);
    const final = xs.at(-1)!;
    if (!(peak > PHYSICS_CHECK.minPeak)) problems.push(`${n.name}: ${driven.name} barely moved (peak ${peak}) when ${input.name} stepped`);
    if (!(Math.max(...tail) - Math.min(...tail) < PHYSICS_CHECK.settled)) problems.push(`${n.name}: ${driven.name} has not settled after ${PHYSICS_CHECK.frames} frames`);
    const r3 = (v: number) => Math.round(v * 1000) / 1000;
    detail.push({ driver: n.name, parameter: driven.name, input: input.name, peak: r3(peak), final: r3(final) });
    void i;
  });
  return { problems, detail };
}

export interface AnimationCheckDetail {
  animation: string;
  framesPlayed: number;
  /** Largest Part centroid travel from the first frame, puppet pixels. */
  travel: number;
  /** Largest per-frame change of any animated parameter, and the change across the loop seam. */
  maxStep: number;
  seamStep: number | null;
}

/** Loops played per animation in animation-check, and tolerances. */
export const ANIMATION_CHECK = { loops: 2, keyTolerance: 1e-3, minTravel: 0.01, seamFactor: 2 } as const;

/**
 * Plays every animation in the official runtime (looping, physics on, one
 * update per animation frame) and checks that:
 *  - every value stays finite and every animated axis within its min..max;
 *  - at each keyframe frame the parameter has the keyframe's value (a stepped
 *    key is checked one frame later: AnimationLane.get returns the previous
 *    key until the time passes the key's frame, so on the frame itself the
 *    result depends on float rounding);
 *  - the animation moves at least one Part;
 *  - when every lane has a keyframe at `length` (a loop seam), the change
 *    across the wrap is no bigger than seamFactor x the largest change elsewhere.
 */
export function animationCheck(bin: string, file: string, plan: PuppetPlan): { problems: string[]; detail: AnimationCheckDetail[] } {
  const problems: string[] = [];
  const detail: AnimationCheckDetail[] = [];
  const params = plan.parameters ?? [];
  (plan.animations ?? []).forEach((anim, i) => {
    const frames = anim.length * ANIMATION_CHECK.loops;
    const r = bridgeAnimate(bin, file, i, frames, anim.timestep, true);
    if (!r.ok) {
      problems.push(`${anim.name}: playback failed: ${r.error}`);
      return;
    }
    if (!r.frames.every((f) => Object.values(f.params).flat().every(Number.isFinite) && Object.values(f.parts).flat().every(Number.isFinite)))
      problems.push(`${anim.name}: non-finite values during playback`);
    let maxStep = 0;
    let seamStep = 0;
    for (const lane of anim.lanes) {
      const param = params[lane.parameter]!;
      const range = param.max[lane.axis]! - param.min[lane.axis]!;
      const values = r.frames.map((f) => f.params[param.name]![lane.axis]!);
      if (values.some((v) => v < param.min[lane.axis]! - 1e-6 || v > param.max[lane.axis]! + 1e-6))
        problems.push(`${anim.name}: ${param.name} axis ${lane.axis} leaves its range`);
      const shift = lane.interpolation === "stepped" ? 1 : 0;
      const keys = new Map(lane.keyframes.map((k) => [k.frame + shift, k.value]));
      r.frames.forEach((f, n) => {
        const at = Math.round(f.frame);
        const expected = keys.get(at);
        if (expected !== undefined && Math.abs(f.frame - at) < 1e-3 && Math.abs(values[n]! - expected) > ANIMATION_CHECK.keyTolerance * range)
          problems.push(`${anim.name}: ${param.name} axis ${lane.axis} is ${values[n]} at frame ${at}, keyframe says ${expected}`);
      });
      r.frames.forEach((f, n) => {
        if (n === 0) return;
        const step = Math.abs(values[n]! - values[n - 1]!);
        if (f.frame < r.frames[n - 1]!.frame) seamStep = Math.max(seamStep, step);
        else maxStep = Math.max(maxStep, step);
      });
    }
    const first = r.frames[0]!.parts;
    const travel = Math.max(0, ...r.frames.flatMap((f) => Object.entries(f.parts).map(([name, c]) => Math.hypot(c[0] - first[name]![0], c[1] - first[name]![1]))));
    if (!(travel > ANIMATION_CHECK.minTravel)) problems.push(`${anim.name}: moves no part (travel ${travel})`);
    const seamed = anim.lanes.every((l) => l.keyframes.at(-1)!.frame === anim.length);
    if (seamed && seamStep > ANIMATION_CHECK.seamFactor * maxStep + 1e-6)
      problems.push(`${anim.name}: loop seam jumps ${seamStep}, largest step elsewhere ${maxStep}`);
    const r4 = (v: number) => Math.round(v * 10000) / 10000;
    detail.push({ animation: anim.name, framesPlayed: frames, travel: r4(travel), maxStep: r4(maxStep), seamStep: seamed ? r4(seamStep) : null });
  });
  return { problems, detail };
}

export function compileCharacter(irPath: string, options: CompileOptions): CompileResult {
  mkdirSync(options.outDir, { recursive: true });
  const report: BuildReport = {
    factoryVersion: FACTORY_VERSION,
    irVersion: IR_VERSION,
    planVersion: PLAN_VERSION,
    schemas: { ir: sha256Hex(readFileSync(IR_SCHEMA_PATH)), plan: sha256Hex(readFileSync(PLAN_SCHEMA_PATH)) },
    sdk: sdkPin(),
    inputs: { ir: { sha256: "" }, artwork: [] },
    stages: [],
  };
  let name = basename(irPath).replace(/\.json$/, "");
  let needsPatchedSdk = false;
  const pass = (stage: StageName, detail?: unknown) =>
    report.stages.push(detail === undefined ? { stage, status: "pass" } : { stage, status: "pass", detail });

  try {
    // read-ir
    let doc: unknown;
    try {
      const irBytes = readFileSync(irPath);
      report.inputs.ir.sha256 = sha256Hex(irBytes);
      doc = JSON.parse(irBytes.toString("utf8"));
    } catch (e) {
      throw new StageFailure("read-ir", (e as Error).message);
    }
    pass("read-ir");

    // validate-ir
    const v = validateIR(doc);
    if (!v.ok) throw new StageFailure("validate-ir", `${v.issues.length} schema issue(s)`, v.issues);
    const ir = v.ir;
    name = ir.character.id;
    pass("validate-ir", v.migratedFrom ? { migratedFrom: v.migratedFrom, to: IR_VERSION } : undefined);

    // load-artwork
    const art = loadArtwork(ir, dirname(irPath));
    report.inputs.artwork = art.map((a, i) => ({ layer: ir.layers[i]!.id, path: ir.layers[i]!.artwork.path, sha256: a.sha256, width: a.width, height: a.height }));
    pass("load-artwork", { layers: art.length });

    // build-plan: copy artwork next to the plan so outputs are self-contained.
    const texDirName = `${name}.textures`;
    const texDir = join(options.outDir, texDirName);
    rmSync(texDir, { recursive: true, force: true });
    mkdirSync(texDir, { recursive: true });
    const texPaths = ir.layers.map((layer, i) => {
      copyFileSync(art[i]!.file, join(texDir, `${layer.id}.png`));
      return `${texDirName}/${layer.id}.png`;
    });
    const plan = planFromIR(ir, art, texPaths);
    const problems = planProblems(plan);
    if (problems.length) throw new StageFailure("build-plan", "generated plan is invalid", problems);
    const planFile = `${name}.plan.json`;
    const planPath = join(options.outDir, planFile);
    const planText = stableJson(plan);
    writeFileSync(planPath, planText);
    pass("build-plan", { nodes: plan.nodes.length, textures: plan.textures.length });

    // native-build: official SDK constructs, serializes (Puppet.serialize) and writes (writeINP).
    if (!options.bridge) throw new StageFailure("native-build", "native bridge not built: run `npm run native:build`");
    const puppetFile = `${name}.inp2`;
    const puppetPath = join(options.outDir, puppetFile);
    rmSync(puppetPath, { force: true });
    const built = bridgeBuild(options.bridge.patched, planPath, puppetPath);
    if (built.status !== 0) throw new StageFailure("native-build", `official SDK build failed: ${built.stderr}`);
    const bytes = new Uint8Array(readFileSync(puppetPath));
    report.outputs = {
      puppet: { file: puppetFile, bytes: bytes.length, sha256: sha256Hex(bytes) },
      plan: { file: planFile, sha256: sha256Hex(planText) },
    };
    pass("native-build");

    // verify-stream: independent strict decoder; INP2 layout and textures intact.
    let root;
    try {
      root = decodeINP2(bytes);
    } catch (e) {
      throw new StageFailure("verify-stream", `strict INP2 decoder rejected the official output: ${(e as Error).message}`);
    }
    if (!(root instanceof DataObject) || !isDeepStrictEqual([...root.keys()], ["INP_SECT", "TEX_SECT"]))
      throw new StageFailure("verify-stream", "root must be an object with INP_SECT then TEX_SECT");
    const texSect = root.get("TEX_SECT");
    const expectedTex = art.map((a) => ({ $object: [["encoding", { $u32: 0 }], ["data", toCanonical(a.bytes)]] }));
    if (!isDeepStrictEqual(toCanonical(texSect ?? null), expectedTex)) throw new StageFailure("verify-stream", "TEX_SECT does not hold exactly the input PNGs");
    pass("verify-stream");

    // runtime-load: official Puppet.fromStream (patched SDK), structure + round trip.
    const loaded = bridgeInspect(options.bridge.patched, puppetPath);
    if (!loaded.ok) throw new StageFailure("runtime-load", `official runtime failed to load the puppet: ${loaded.error}`);
    const runtimeFile = `${name}.runtime-load.json`;
    const runtimePath = join(options.outDir, runtimeFile);
    writeFileSync(runtimePath, stableJson(loaded.inspection));
    const mismatches = structureMismatches(plan, art, loaded.inspection);
    const written = bridgeDump(options.bridge.patched, puppetPath);
    if (!written.ok) throw new StageFailure("runtime-load", `official reader failed: ${written.error}`);
    const writtenPayload = (written.root as { $object: [string, Canonical][] }).$object.find(([k]) => k === "INP_SECT")?.[1] ?? null;
    const reserialized = (loaded.inspection.reserialized as { $object: [string, Canonical][] }).$object.find(([k]) => k === "INP_SECT")?.[1] ?? null;
    const diff = canonicalDiff(writtenPayload, reserialized);
    const unexpected = diff.filter((p) => !KNOWN_ROUNDTRIP_LOSSES.some((re) => re.test(p)));
    if (mismatches.length || unexpected.length || loaded.inspection.messages.some((m) => m.startsWith("error")))
      throw new StageFailure("runtime-load", "official runtime loaded something different from the plan", [
        ...mismatches,
        ...unexpected.map((p) => `round trip changed ${p}`),
        ...loaded.inspection.messages,
      ]);
    pass("runtime-load", { sdk: "patched", knownRoundTripLosses: diff });

    // draw-check: the official Puppet.draw draws every part once, back to front, with its masks.
    const drawn = drawCheck(options.bridge.patched, puppetPath, plan);
    if (drawn.problems.length) throw new StageFailure("draw-check", "the runtime's draw list does not match the plan", drawn.problems);
    pass("draw-check", drawn.detail);

    // pose-check: every parameter moves exactly the parts it is bound to (or their descendants).
    const posed = poseCheck(options.bridge.patched, puppetPath, plan);
    if (posed.problems.length) throw new StageFailure("pose-check", "a parameter does not move what it is bound to", posed.problems);
    pass("pose-check", { parameters: posed.detail });

    // physics-check: every physics driver reacts when its anchor moves, and settles.
    const physics = physicsCheck(options.bridge.patched, puppetPath, plan);
    if (physics.problems.length) throw new StageFailure("physics-check", "a physics driver does not react or does not settle", physics.problems);
    pass("physics-check", { drivers: physics.detail });

    // animation-check: every animation plays in the runtime, hits its keyframes, moves the puppet and loops cleanly.
    const animated = animationCheck(options.bridge.patched, puppetPath, plan);
    if (animated.problems.length) throw new StageFailure("animation-check", "an animation does not play as planned", animated.problems);
    pass("animation-check", { animations: animated.detail });

    // upstream-check: what the unmodified pinned SDK does with the same file.
    const pristine = bridgeInspect(options.bridge.pristine, puppetPath);
    const pristineOk = pristine.ok && structureMismatches(plan, art, pristine.inspection).length === 0;
    needsPatchedSdk = !pristineOk;
    report.stages.push({
      stage: "upstream-check",
      status: pristineOk ? "pass" : "known-upstream-defects",
      detail: pristine.ok
        ? { loaded: true, nodes: pristine.inspection.root.children.length, textures: pristine.inspection.textures.length }
        : { loaded: false, error: pristine.error },
    });

    const reportPath = join(options.outDir, `${name}.build-report.json`);
    writeFileSync(reportPath, stableJson(report));
    return { ok: true, report, puppetPath, reportPath, runtimePath, needsPatchedSdk };
  } catch (e) {
    if (!(e instanceof StageFailure)) throw e;
    report.stages.push({ stage: e.stage, status: "fail", detail: { message: e.message, issues: e.issues } });
    const reportPath = join(options.outDir, `${name}.build-report.json`);
    const diagnosticsPath = join(options.outDir, `${name}.diagnostics.json`);
    writeFileSync(reportPath, stableJson(report));
    writeFileSync(diagnosticsPath, stableJson({ failedStage: e.stage, message: e.message, issues: e.issues, report }));
    return { ok: false, report, reportPath, diagnosticsPath, needsPatchedSdk };
  }
}
