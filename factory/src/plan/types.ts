/** TypeScript view of schemas/puppet-plan/0.1.0.schema.json. */
export const PLAN_VERSION = "0.1.0" as const;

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
}

export type PlanNode = PlanGroupNode | PlanPart;

export interface PuppetPlan {
  planVersion: typeof PLAN_VERSION;
  puppet: { name: string };
  textures: PlanTexture[];
  nodes: PlanNode[];
}
