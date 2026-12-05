/** TypeScript view of schemas/character-ir/0.1.0.schema.json. Keep in sync; a test checks the fixtures against both. */
export const IR_VERSION = "0.1.0" as const;

export type LayerRole =
  | "body" | "head" | "face" | "eye" | "eyebrow" | "mouth" | "nose" | "hair" | "clothing" | "accessory" | "other";

export interface CharacterIR {
  irVersion: typeof IR_VERSION;
  character: { id: string; name: string };
  canvas: { width: number; height: number };
  layers: LayerIR[];
}

export interface LayerIR {
  id: string;
  name: string;
  role: LayerRole;
  artwork: { path: string; mediaType: "image/png"; sha256: string };
  placement: { x: number; y: number };
}
