/** TypeScript view of schemas/character-ir/0.2.0.schema.json. Keep in sync; a test checks the fixtures against both. */
export const IR_VERSION = "0.2.0" as const;
/** Older IR versions that are read and migrated (ADR-0016). */
export const IR_READABLE_VERSIONS = ["0.1.0", "0.2.0"] as const;

/** Every role, with the body region it rigs with and how it behaves (ADR-0016). */
export const ROLES = {
  // Body region: rigs with the body group (hips pivot).
  body: { region: "body", paired: false },
  torso: { region: "body", paired: false },
  neck: { region: "body", paired: false },
  "arm-upper": { region: "body", paired: true },
  "arm-lower": { region: "body", paired: true },
  hand: { region: "body", paired: true },
  leg: { region: "body", paired: true },
  clothing: { region: "body", paired: false },
  "clothing-top": { region: "body", paired: false },
  "clothing-bottom": { region: "body", paired: false },
  // Head region: rigs with the head group (neck pivot).
  head: { region: "head", paired: false },
  face: { region: "head", paired: false },
  ear: { region: "head", paired: true },
  "cheek-blush": { region: "head", paired: true },
  eye: { region: "head", paired: false },
  "eye-white": { region: "head", paired: true },
  iris: { region: "head", paired: true },
  "eye-highlight": { region: "head", paired: true },
  "eyelash-upper": { region: "head", paired: true },
  "eyelash-lower": { region: "head", paired: true },
  "eye-closed": { region: "head", paired: true },
  eyebrow: { region: "head", paired: false },
  nose: { region: "head", paired: false },
  mouth: { region: "head", paired: false },
  "mouth-interior": { region: "head", paired: false },
  teeth: { region: "head", paired: false },
  tongue: { region: "head", paired: false },
  "lip-upper": { region: "head", paired: false },
  "lip-lower": { region: "head", paired: false },
  hair: { region: "head", paired: false },
  "hair-front": { region: "head", paired: false },
  "hair-side": { region: "head", paired: true },
  "hair-back": { region: "head", paired: false },
  // Not rigged by region.
  accessory: { region: "none", paired: false },
  other: { region: "none", paired: false },
} as const satisfies Record<string, { region: "body" | "head" | "none"; paired: boolean }>;

export type LayerRole = keyof typeof ROLES;
export type Side = "left" | "right";

export const LANDMARKS = [
  "eyeLeft",
  "eyeRight",
  "browLeft",
  "browRight",
  "noseTip",
  "mouthLeft",
  "mouthRight",
  "mouthCenter",
  "chin",
  "neck",
  "shoulderLeft",
  "shoulderRight",
  "hips",
  "headTop",
] as const;
export type Landmark = (typeof LANDMARKS)[number];
export interface Point {
  x: number;
  y: number;
}

export interface CharacterIR {
  irVersion: typeof IR_VERSION;
  character: { id: string; name: string };
  canvas: { width: number; height: number };
  /** Canvas pixels; the character's left appears on the image's right in a front view. */
  landmarks?: Partial<Record<Landmark, Point>>;
  layers: LayerIR[];
}

export interface LayerIR {
  id: string;
  name: string;
  role: LayerRole;
  /** The character's own side, for paired roles. */
  side?: Side;
  /** Parallax depth hint: -1 back, 0 face plane, 1 front. */
  depth?: number;
  artwork: { path: string; mediaType: "image/png"; sha256: string };
  placement: { x: number; y: number };
}
