import { readFileSync } from "node:fs";
import { Ajv2020 } from "ajv/dist/2020.js";
import { IR_VERSION, type CharacterIR } from "./types.js";

export const IR_SCHEMA_PATH = new URL(`../../schemas/character-ir/${IR_VERSION}.schema.json`, import.meta.url);

const schema = JSON.parse(readFileSync(IR_SCHEMA_PATH, "utf8")) as object;
const ajv = new Ajv2020({ allErrors: true, strict: true });
const validateSchema = ajv.compile(schema);

export interface IRIssue {
  path: string;
  message: string;
}

export type IRValidation = { ok: true; ir: CharacterIR } | { ok: false; issues: IRIssue[] };

/**
 * Validates a parsed IR document against the versioned JSON Schema plus the
 * rules JSON Schema cannot express. Unknown IR versions are refused, never
 * coerced (no silent downgrades).
 */
export function validateIR(doc: unknown): IRValidation {
  if (typeof doc === "object" && doc !== null && "irVersion" in doc && doc.irVersion !== IR_VERSION) {
    return { ok: false, issues: [{ path: "/irVersion", message: `unsupported IR version ${JSON.stringify(doc.irVersion)}; this build supports ${IR_VERSION} only` }] };
  }
  if (!validateSchema(doc)) {
    return {
      ok: false,
      issues: (validateSchema.errors ?? []).map((e) => ({ path: e.instancePath || "/", message: `${e.message ?? "invalid"}${e.params ? ` ${JSON.stringify(e.params)}` : ""}` })),
    };
  }
  const ir = doc as CharacterIR;
  const issues: IRIssue[] = [];
  const seen = new Map<string, number>();
  ir.layers.forEach((layer, i) => {
    const prev = seen.get(layer.id);
    if (prev !== undefined) issues.push({ path: `/layers/${i}/id`, message: `duplicate layer id ${JSON.stringify(layer.id)} (first used by /layers/${prev})` });
    else seen.set(layer.id, i);
  });
  return issues.length ? { ok: false, issues } : { ok: true, ir };
}
