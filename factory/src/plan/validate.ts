import { readFileSync } from "node:fs";
import { Ajv2020 } from "ajv/dist/2020.js";
import { NODE_PROPERTIES, PART_PROPERTIES, PLAN_VERSION, type PuppetPlan } from "./types.js";

export const PLAN_SCHEMA_PATH = new URL(`../../schemas/puppet-plan/${PLAN_VERSION}.schema.json`, import.meta.url);

const validateSchema = new Ajv2020({ allErrors: true, strict: true }).compile(JSON.parse(readFileSync(PLAN_SCHEMA_PATH, "utf8")) as object);

/** Schema check plus the cross-references JSON Schema can't express. Returns problems; empty means valid. */
export function planProblems(plan: unknown): string[] {
  if (!validateSchema(plan)) return (validateSchema.errors ?? []).map((e) => `${e.instancePath || "/"} ${e.message ?? "invalid"}`);
  const p = plan as PuppetPlan;
  const problems: string[] = [];
  p.nodes.forEach((n, i) => {
    if (n.parent !== undefined && n.parent >= i) problems.push(`/nodes/${i}/parent must reference an earlier node`);
    if (n.type === "MeshDeformer") {
      const { vertices, indices } = n.mesh;
      if (vertices.length % 2) problems.push(`/nodes/${i}/mesh vertices must be x,y pairs`);
      if (indices.length % 3) problems.push(`/nodes/${i}/mesh indices must be whole triangles`);
      if (indices.some((x) => x >= vertices.length / 2)) problems.push(`/nodes/${i}/mesh has an index out of range`);
      return;
    }
    if (n.type !== "Part") return;
    const sources = new Set<number>();
    (n.masks ?? []).forEach((m, k) => {
      const at = `/nodes/${i}/masks/${k}`;
      if (m.source >= i || p.nodes[m.source]?.type !== "Part") problems.push(`${at}/source must reference an earlier Part`);
      if (sources.has(m.source)) problems.push(`${at}/source duplicates another mask`);
      sources.add(m.source);
    });
    const { vertices, uvs, indices } = n.mesh;
    if (vertices.length % 2 || uvs.length % 2) problems.push(`/nodes/${i}/mesh vertices and uvs must be x,y pairs`);
    if (vertices.length !== uvs.length) problems.push(`/nodes/${i}/mesh has ${vertices.length / 2} vertices but ${uvs.length / 2} uvs`);
    if (indices.length % 3) problems.push(`/nodes/${i}/mesh indices must be whole triangles`);
    if (indices.some((x) => x >= vertices.length / 2)) problems.push(`/nodes/${i}/mesh has an index out of range`);
    if (n.textures.some((t) => t >= p.textures.length)) problems.push(`/nodes/${i}/textures references a missing texture`);
  });
  const driven = new Map<number, number>();
  p.nodes.forEach((n, i) => {
    if (n.type !== "SimplePhysics") return;
    if (!p.parameters?.[n.parameter]) problems.push(`/nodes/${i}/parameter references a missing parameter`);
    else if (driven.has(n.parameter)) problems.push(`/nodes/${i}/parameter is already driven by node ${driven.get(n.parameter)}`);
    driven.set(n.parameter, i);
  });
  const names = new Set<string>();
  (p.parameters ?? []).forEach((param, i) => {
    const at = `/parameters/${i}`;
    if (names.has(param.name)) problems.push(`${at}/name duplicates another parameter`);
    names.add(param.name);
    const axes = param.isVec2 ? [0, 1] : [0];
    param.axisPoints.forEach((points, a) => {
      const rising = points.every((v, k) => k === 0 || v > points[k - 1]!);
      if (points[0] !== 0 || points[points.length - 1] !== 1 || !rising)
        problems.push(`${at}/axisPoints/${a} must rise strictly from 0 to 1`);
    });
    if (!param.isVec2 && (param.axisPoints[1].length !== 2))
      problems.push(`${at}/axisPoints/1 must be [0, 1] for a 1D parameter`);
    for (const a of axes) {
      if (!(param.min[a]! < param.max[a]!)) problems.push(`${at} min must be below max on axis ${a}`);
      if (param.defaults[a]! < param.min[a]! || param.defaults[a]! > param.max[a]!)
        problems.push(`${at}/defaults must lie within min..max on axis ${a}`);
    }
    const xCount = param.axisPoints[0].length;
    const yCount = param.axisPoints[1].length;
    const seen = new Set<string>();
    param.bindings.forEach((b, j) => {
      const bat = `${at}/bindings/${j}`;
      const node = p.nodes[b.node];
      if (!node) {
        problems.push(`${bat}/node references a missing node`);
        return;
      }
      const key = `${b.node}:${b.property}`;
      if (seen.has(key)) problems.push(`${bat} duplicates a binding on the same node and property`);
      seen.add(key);
      const isDeform = b.property === "deform";
      const partOnly = (PART_PROPERTIES as readonly string[]).includes(b.property);
      if (isDeform && node.type !== "Part" && node.type !== "MeshDeformer") problems.push(`${bat}/property deform needs a Part or MeshDeformer`);
      else if (partOnly && node.type !== "Part") problems.push(`${bat}/property ${b.property} needs a Part`);
      else if (!isDeform && !partOnly && !(NODE_PROPERTIES as readonly string[]).includes(b.property))
        problems.push(`${bat}/property ${b.property} is not bindable`);
      if (b.values.length !== xCount || b.values.some((col) => col.length !== yCount)) {
        problems.push(`${bat}/values must be a ${xCount}x${yCount} grid (X by Y axis points)`);
        return;
      }
      let set = 0;
      b.values.forEach((col, x) =>
        col.forEach((v, y) => {
          if (v === null) return;
          set++;
          const vat = `${bat}/values/${x}/${y}`;
          if (isDeform) {
            const vertexCount = node.type === "Part" || node.type === "MeshDeformer" ? node.mesh.vertices.length : 0;
            if (!Array.isArray(v) || v.length !== vertexCount) problems.push(`${vat} needs one x,y offset per mesh vertex`);
          } else if (typeof v !== "number") problems.push(`${vat} must be a number`);
        }),
      );
      if (set === 0) problems.push(`${bat}/values sets no keypoint`);
    });
  });
  const animationNames = new Set<string>();
  (p.animations ?? []).forEach((anim, i) => {
    const at = `/animations/${i}`;
    if (animationNames.has(anim.name)) problems.push(`${at}/name duplicates another animation`);
    animationNames.add(anim.name);
    for (const key of ["leadIn", "leadOut"] as const) {
      const v = anim[key];
      if (v !== undefined && v >= anim.length) problems.push(`${at}/${key} must be below length`);
    }
    if (anim.leadIn !== undefined && anim.leadOut !== undefined && anim.leadIn > 0 && anim.leadOut > 0 && anim.leadIn >= anim.leadOut)
      problems.push(`${at} leadIn must come before leadOut`);
    const lanes = new Set<string>();
    anim.lanes.forEach((lane, j) => {
      const lat = `${at}/lanes/${j}`;
      const param = p.parameters?.[lane.parameter];
      if (!param) {
        problems.push(`${lat}/parameter references a missing parameter`);
        return;
      }
      if (lane.axis === 1 && !param.isVec2) problems.push(`${lat}/axis 1 needs a 2D parameter`);
      if (driven.has(lane.parameter)) problems.push(`${lat}/parameter is driven by physics node ${driven.get(lane.parameter)}, which overwrites it`);
      const key = `${lane.parameter}:${lane.axis}`;
      if (lanes.has(key)) problems.push(`${lat} duplicates another lane on the same parameter axis`);
      lanes.add(key);
      lane.keyframes.forEach((k, n) => {
        const kat = `${lat}/keyframes/${n}`;
        if (n > 0 && k.frame <= lane.keyframes[n - 1]!.frame) problems.push(`${kat}/frame must be after the previous keyframe`);
        if (k.frame > anim.length) problems.push(`${kat}/frame must not be after length`);
        if (k.value < param.min[lane.axis]! || k.value > param.max[lane.axis]!) problems.push(`${kat}/value must lie within the parameter's min..max`);
      });
    });
  });
  return problems;
}
