import { readFileSync } from "node:fs";
import { Ajv2020 } from "ajv/dist/2020.js";
import { IR_READABLE_VERSIONS, IR_VERSION, ROLES, type CharacterIR, type Landmark } from "./types.js";

export const IR_SCHEMA_PATH = new URL(`../../schemas/character-ir/${IR_VERSION}.schema.json`, import.meta.url);

const ajv = new Ajv2020({ allErrors: true, strict: true });
const validators = Object.fromEntries(
  IR_READABLE_VERSIONS.map((v) => [v, ajv.compile(JSON.parse(readFileSync(new URL(`../../schemas/character-ir/${v}.schema.json`, import.meta.url), "utf8")) as object)]),
);

export interface IRIssue {
  path: string;
  message: string;
}

export type IRValidation = { ok: true; ir: CharacterIR; migratedFrom?: string } | { ok: false; issues: IRIssue[] };

/**
 * 0.1.0 -> 0.2.0: every 0.1 role, field and value is valid in 0.2 with the
 * same meaning, so only the version changes (ADR-0016).
 */
function migrate(doc: Record<string, unknown>): CharacterIR {
  return { ...doc, irVersion: IR_VERSION } as unknown as CharacterIR;
}

/**
 * Validates a parsed IR document against its versioned JSON Schema plus the
 * rules JSON Schema cannot express, and migrates older readable versions to
 * the current one. Unknown versions are refused, never coerced.
 */
export function validateIR(doc: unknown): IRValidation {
  const version = typeof doc === "object" && doc !== null && "irVersion" in doc ? doc.irVersion : undefined;
  const validate = typeof version === "string" ? validators[version] : undefined;
  if (version !== undefined && !validate) {
    return { ok: false, issues: [{ path: "/irVersion", message: `unsupported IR version ${JSON.stringify(version)}; this build reads ${IR_READABLE_VERSIONS.join(", ")}` }] };
  }
  const check = validate ?? validators[IR_VERSION]!;
  if (!check(doc)) {
    return {
      ok: false,
      issues: (check.errors ?? []).map((e) => ({ path: e.instancePath || "/", message: `${e.message ?? "invalid"}${e.params ? ` ${JSON.stringify(e.params)}` : ""}` })),
    };
  }
  const ir = version === IR_VERSION ? (doc as CharacterIR) : migrate(doc as Record<string, unknown>);
  const issues = semanticIssues(ir);
  if (issues.length) return { ok: false, issues };
  return version === IR_VERSION ? { ok: true, ir } : { ok: true, ir, migratedFrom: version as string };
}

function semanticIssues(ir: CharacterIR): IRIssue[] {
  const issues: IRIssue[] = [];
  const seen = new Map<string, number>();
  const paired = new Map<string, number>();
  ir.layers.forEach((layer, i) => {
    const prev = seen.get(layer.id);
    if (prev !== undefined) issues.push({ path: `/layers/${i}/id`, message: `duplicate layer id ${JSON.stringify(layer.id)} (first used by /layers/${prev})` });
    else seen.set(layer.id, i);
    if (ROLES[layer.role].paired) {
      if (!layer.side) issues.push({ path: `/layers/${i}/side`, message: `role ${layer.role} is paired and needs a side` });
      else {
        const key = `${layer.role}:${layer.side}`;
        const first = paired.get(key);
        if (first !== undefined) issues.push({ path: `/layers/${i}`, message: `a second ${layer.side} ${layer.role} (first is /layers/${first})` });
        else paired.set(key, i);
      }
    }
  });

  // Front view: the character's left is on the image's right.
  for (const [key, li] of paired) {
    const [role, side] = key.split(":") as [string, string];
    if (side !== "left") continue;
    const ri = paired.get(`${role}:right`);
    if (ri === undefined) continue;
    if (!(ir.layers[li]!.placement.x > ir.layers[ri]!.placement.x))
      issues.push({ path: `/layers/${li}/side`, message: `left ${role} must be to the image's right of the right ${role} (front view)` });
  }

  const lm = ir.landmarks ?? {};
  for (const [name, p] of Object.entries(lm)) {
    if (p.x < 0 || p.y < 0 || p.x > ir.canvas.width || p.y > ir.canvas.height) issues.push({ path: `/landmarks/${name}`, message: "must lie inside the canvas" });
  }
  const order = (path: string, ok: boolean, message: string) => {
    if (!ok) issues.push({ path: `/landmarks/${path}`, message });
  };
  const has = (...names: Landmark[]) => names.every((n) => lm[n]);
  for (const [l, r] of [["eyeLeft", "eyeRight"], ["browLeft", "browRight"], ["mouthLeft", "mouthRight"], ["shoulderLeft", "shoulderRight"]] as const)
    if (has(l, r)) order(l, lm[l]!.x > lm[r]!.x, `${l} must be to the image's right of ${r} (front view)`);
  const eyeY = has("eyeLeft", "eyeRight") ? (lm.eyeLeft!.y + lm.eyeRight!.y) / 2 : undefined;
  if (eyeY !== undefined && lm.mouthCenter) order("mouthCenter", lm.mouthCenter.y > eyeY, "mouth must be below the eyes");
  if (eyeY !== undefined && lm.noseTip && lm.mouthCenter) order("noseTip", lm.noseTip.y > eyeY && lm.noseTip.y < lm.mouthCenter.y, "nose tip must be between the eyes and the mouth");
  if (eyeY !== undefined && lm.headTop) order("headTop", lm.headTop.y < eyeY, "head top must be above the eyes");
  if (has("chin", "mouthCenter")) order("chin", lm.chin!.y > lm.mouthCenter!.y, "chin must be below the mouth");
  if (has("neck", "chin")) order("neck", lm.neck!.y >= lm.chin!.y, "neck must not be above the chin");
  if (has("hips", "neck")) order("hips", lm.hips!.y > lm.neck!.y, "hips must be below the neck");
  return issues;
}
