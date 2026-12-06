import { readFileSync } from "node:fs";
import { Ajv2020 } from "ajv/dist/2020.js";
import { PLAN_VERSION, type PuppetPlan } from "./types.js";

export const PLAN_SCHEMA_PATH = new URL(`../../schemas/puppet-plan/${PLAN_VERSION}.schema.json`, import.meta.url);

const validateSchema = new Ajv2020({ allErrors: true, strict: true }).compile(JSON.parse(readFileSync(PLAN_SCHEMA_PATH, "utf8")) as object);

/** Schema check plus the cross-references JSON Schema can't express. Returns problems; empty means valid. */
export function planProblems(plan: unknown): string[] {
  if (!validateSchema(plan)) return (validateSchema.errors ?? []).map((e) => `${e.instancePath || "/"} ${e.message ?? "invalid"}`);
  const p = plan as PuppetPlan;
  const problems: string[] = [];
  p.nodes.forEach((n, i) => {
    if (n.parent !== undefined && n.parent >= i) problems.push(`/nodes/${i}/parent must reference an earlier node`);
    if (n.type !== "Part") return;
    const { vertices, uvs, indices } = n.mesh;
    if (vertices.length % 2 || uvs.length % 2) problems.push(`/nodes/${i}/mesh vertices and uvs must be x,y pairs`);
    if (vertices.length !== uvs.length) problems.push(`/nodes/${i}/mesh has ${vertices.length / 2} vertices but ${uvs.length / 2} uvs`);
    if (indices.length % 3) problems.push(`/nodes/${i}/mesh indices must be whole triangles`);
    if (indices.some((x) => x >= vertices.length / 2)) problems.push(`/nodes/${i}/mesh has an index out of range`);
    if (n.textures.some((t) => t >= p.textures.length)) problems.push(`/nodes/${i}/textures references a missing texture`);
  });
  return problems;
}
