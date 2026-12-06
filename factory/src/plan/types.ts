/** TypeScript view of schemas/puppet-plan/0.5.0.schema.json. */
export const PLAN_VERSION = "0.5.0" as const;

export interface PlanTexture {
  path: string;
  encoding: "png";
}

export interface PlanNodeBase {
  name: string;
  parent?: number;
  translation?: [number, number];
}

export interface PlanGroupNode extends PlanNodeBase {
  type: "Node";
}

export interface PlanPart extends PlanNodeBase {
  type: "Part";
  zsort: number;
  textures: number[];
  mesh: { vertices: number[]; uvs: number[]; indices: number[] };
  /** Masks applied when drawing this Part; sources are earlier Parts (ADR-0012). */
  masks?: PlanMask[];
}

export interface PlanMask {
  source: number;
  /** mask: draw only where the source is drawn; dodge: only where it is not. */
  mode: "mask" | "dodge";
}

/** The SDK's SimplePhysics driver (a pendulum writing into a parameter). */
export interface PlanPhysics extends PlanNodeBase {
  type: "SimplePhysics";
  parameter: number;
  model: "pendulum" | "spring_pendulum";
  mapMode: "angle_length" | "length_angle" | "xy" | "yx";
  gravity: number;
  length: number;
  frequency: number;
  angleDamping: number;
  lengthDamping: number;
  outputScale: [number, number];
  localOnly: boolean;
}

/** The SDK's MeshDeformer: a control mesh that warps everything beneath it. */
export interface PlanDeformer extends PlanNodeBase {
  type: "MeshDeformer";
  mesh: { vertices: number[]; indices: number[] };
}

export type PlanNode = PlanGroupNode | PlanPart | PlanPhysics | PlanDeformer;

/** Properties the SDK's Node.setProperty accepts on any node. */
export const NODE_PROPERTIES = [
  "zSort",
  "transform.t.x",
  "transform.t.y",
  "transform.t.z",
  "transform.r.x",
  "transform.r.y",
  "transform.r.z",
  "transform.s.x",
  "transform.s.y",
] as const;

/** Extra properties Part.setProperty accepts. */
export const PART_PROPERTIES = [
  "opacity",
  "tint.r",
  "tint.g",
  "tint.b",
  "screenTint.r",
  "screenTint.g",
  "screenTint.b",
  "emissionStrength",
] as const;

export type BindingProperty = (typeof NODE_PROPERTIES)[number] | (typeof PART_PROPERTIES)[number] | "deform";

/** values[x][y]: a number (value binding), a flat x,y offset list (deform), or null for an unset keypoint. */
export type KeypointValue = number | number[] | null;

export interface PlanBinding {
  node: number;
  property: BindingProperty;
  values: KeypointValue[][];
  interpolation?: "linear" | "nearest";
}

export interface PlanParameter {
  name: string;
  isVec2: boolean;
  min: [number, number];
  max: [number, number];
  defaults: [number, number];
  /** Normalized keypoint positions per axis, strictly rising from 0 to 1. */
  axisPoints: [number[], number[]];
  bindings: PlanBinding[];
}

export interface PuppetPlan {
  planVersion: typeof PLAN_VERSION;
  puppet: { name: string };
  textures: PlanTexture[];
  nodes: PlanNode[];
  parameters?: PlanParameter[];
  animations?: PlanAnimation[];
}

export const INTERPOLATIONS = ["nearest", "linear", "stepped", "quadratic", "cubic"] as const;
export const MERGE_MODES = ["additive", "weighted", "multiplicative", "forced", "passthrough"] as const;

export interface PlanKeyframe {
  frame: number;
  value: number;
  /** Tension for quadratic interpolation (default 0.5). */
  tension?: number;
}

export interface PlanAnimationLane {
  /** Index into parameters. */
  parameter: number;
  axis: 0 | 1;
  interpolation: (typeof INTERPOLATIONS)[number];
  mergeMode?: (typeof MERGE_MODES)[number];
  keyframes: PlanKeyframe[];
}

/** An official Animation. The file stores no name; it is identified by index (ADR-0011). */
export interface PlanAnimation {
  name: string;
  /** Seconds per frame. */
  timestep: number;
  /** Length in frames. */
  length: number;
  leadIn?: number;
  leadOut?: number;
  additive?: boolean;
  weight?: number;
  lanes: PlanAnimationLane[];
}
