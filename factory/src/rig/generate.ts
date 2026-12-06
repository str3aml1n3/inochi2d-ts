/**
 * IR -> build plan with a generated rig. Pure: no I/O, no randomness.
 *
 * Layers are grouped by role (docs/decisions/0008):
 *   body group  (body, clothing)                           pivot: bottom centre (hips)
 *   head group  (head, face, eye, eyebrow, mouth, nose, hair) pivot: bottom centre (neck),
 *               child of the body group when there is one
 *   anything else (accessory, other) stays under the character node, unrigged.
 *
 * Parameters, generated only when their group exists:
 *   Head Angle (2D)  head group translation, extra parallax for facial features,
 *                    and a bulge deform on head/face meshes toward the turn
 *   Body Angle (1D)  body group rotation about the hips
 *   Breath (1D)      body meshes stretch upward from the hips; the head rides along
 *   Hair Sway (1D)   one per hair layer, driven by a SimplePhysics pendulum hung
 *                    from the top of the hair: the lower hair swings opposite
 *                    to the head's motion and settles
 *
 * Animations (ADR-0011), generated when their parameters exist:
 *   Idle             seamless loop: one breath, a slow body sway, the head
 *                    lagging the body; hair physics reacts on its own
 *
 * Coordinates: puppet pixels, canvas centre at the origin, y down. A node's
 * translation is relative to its parent. Layers are listed back to front in
 * the IR; Inochi2D draws higher zsort first, so zsort = layerCount - 1 - index.
 * Plan node order is the depth-first order of the tree the SDK builds.
 */
import { ROLES, type CharacterIR, type LayerIR, type LayerRole } from "../ir/types.js";
import { PLAN_VERSION, type KeypointValue, type PlanAnimation, type PlanAnimationLane, type PlanBinding, type PlanNode, type PlanParameter, type PlanPart, type PlanPhysics, type PuppetPlan } from "../plan/types.js";
import { gridMesh, round } from "./mesh.js";

export interface LayerSize {
  width: number;
  height: number;
}

const rolesIn = (region: "body" | "head") => (Object.keys(ROLES) as LayerRole[]).filter((r) => ROLES[r].region === region);
export const BODY_ROLES: readonly LayerRole[] = rolesIn("body");
export const HEAD_ROLES: readonly LayerRole[] = rolesIn("head");
/** Roles that sit in front of the face plane and move further when the head turns (depth 1 unless the IR says otherwise). */
export const FEATURE_ROLES: readonly LayerRole[] = [
  "eye", "eye-white", "iris", "eye-highlight", "eyelash-upper", "eyelash-lower", "eye-closed", "eyebrow",
  "nose", "mouth", "mouth-interior", "teeth", "tongue", "lip-upper", "lip-lower", "cheek-blush", "hair-front",
];
/** Default parallax depth of roles behind the face plane: they shift against a head turn. */
export const BACK_DEPTH: Partial<Record<LayerRole, number>> = { "hair-back": -0.5, ear: -0.3 };
/** Hair roles; each hair layer gets its own pendulum (ADR-0009). */
export const HAIR_ROLES: readonly LayerRole[] = ["hair", "hair-front", "hair-side", "hair-back"];
/** Parallax depth of a layer: the IR's hint, else 1 for features, the BACK_DEPTH default, or 0. */
export const depthOf = (l: LayerIR): number => l.depth ?? (FEATURE_ROLES.includes(l.role) ? 1 : (BACK_DEPTH[l.role] ?? 0));
/** Roles whose mesh bulges toward a head turn. */
export const HEAD_SURFACE_ROLES: readonly LayerRole[] = ["head", "face"];

/** Motion amounts, as fractions of the group's size (or radians). */
export const RIG = {
  headTurn: 0.08, // head group shift per unit of Head Angle X, x head width
  headNod: 0.05, // per unit of Head Angle Y, x head height
  featureParallax: 0.5, // extra feature shift, x the head shift
  headBulge: 0.5, // centre-vertex deform, x the head shift
  bodyLean: 0.06, // radians at Body Angle = +-1
  breath: 0.02, // top-of-body rise at Breath = 1, x body height
  hairSwing: 0.5, // bottom-edge shift at Hair Sway = +-1 (a half turn), x hair width
} as const;

/**
 * Idle loop timing and amounts (parameter units). One loop is one breath
 * cycle; the sway completes one period per loop. A keyframe at `length` is the
 * loop seam: playback wraps there to frame 0, which holds the same value.
 */
export const IDLE = {
  fps: 30,
  seconds: 4,
  breath: 1,
  bodySway: 0.35,
  headSway: 0.25, // Head Angle X, lagging the body by a quarter loop
  headNod: 0.15, // Head Angle Y, down on the exhale
} as const;

/** Pendulum settings for hair; the length is the hair layer's height. */
export const HAIR_PHYSICS = {
  model: "pendulum",
  mapMode: "angle_length",
  gravity: 1,
  frequency: 1,
  angleDamping: 0.5,
  lengthDamping: 0.5,
  outputScale: [1, 1],
  localOnly: false,
} as const;

export const GROUP_NAMES = { body: "Body Group", head: "Head Group" } as const;
export const PARAM_NAMES = { headAngle: "Head Angle", bodyAngle: "Body Angle", breath: "Breath", hairSway: "Hair Sway" } as const;

interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}
const hairLayers = (ir: CharacterIR) => ir.layers.filter((l) => HAIR_ROLES.includes(l.role));
const union = (rs: Rect[]): Rect => ({
  left: Math.min(...rs.map((r) => r.left)),
  top: Math.min(...rs.map((r) => r.top)),
  right: Math.max(...rs.map((r) => r.right)),
  bottom: Math.max(...rs.map((r) => r.bottom)),
});

/** texturePaths[i] is the plan-relative path of layer i's PNG. */
export function planFromIR(ir: CharacterIR, sizes: LayerSize[], texturePaths: string[]): PuppetPlan {
  if (sizes.length !== ir.layers.length || texturePaths.length !== ir.layers.length) throw new Error("one size and one texture path per layer");

  const rects: Rect[] = ir.layers.map((l, i) => {
    const left = l.placement.x - ir.canvas.width / 2;
    const top = l.placement.y - ir.canvas.height / 2;
    return { left, top, right: left + sizes[i]!.width, bottom: top + sizes[i]!.height };
  });
  const indicesOf = (roles: readonly LayerRole[]) => ir.layers.flatMap((l, i) => (roles.includes(l.role) ? [i] : []));
  const bodyLayers = indicesOf(BODY_ROLES);
  const headLayers = indicesOf(HEAD_ROLES);
  const otherLayers = ir.layers.flatMap((l, i) => (BODY_ROLES.includes(l.role) || HEAD_ROLES.includes(l.role) ? [] : [i]));

  const nodes: PlanNode[] = [{ type: "Node", name: ir.character.name, translation: [0, 0] }];
  const partIndex = new Map<number, number>(); // layer index -> plan node index
  const worldOrigin: [number, number][] = [[0, 0]]; // per plan node

  const addPart = (layer: number, parent: number) => {
    const r = rects[layer]!;
    const { width, height } = sizes[layer]!;
    const centre: [number, number] = [(r.left + r.right) / 2, (r.top + r.bottom) / 2];
    const mesh = gridMesh(width, height);
    const part: PlanPart = {
      type: "Part",
      name: ir.layers[layer]!.name,
      parent,
      translation: [round(centre[0] - worldOrigin[parent]![0]), round(centre[1] - worldOrigin[parent]![1])],
      zsort: ir.layers.length - 1 - layer,
      textures: [layer],
      mesh: { vertices: mesh.vertices, uvs: mesh.uvs, indices: mesh.indices },
    };
    partIndex.set(layer, nodes.length);
    nodes.push(part);
    worldOrigin.push(centre);
  };
  const addGroup = (name: string, parent: number, pivot: [number, number]) => {
    nodes.push({ type: "Node", name, parent, translation: [round(pivot[0] - worldOrigin[parent]![0]), round(pivot[1] - worldOrigin[parent]![1])] });
    worldOrigin.push(pivot);
    return nodes.length - 1;
  };

  const hairPhysics = new Map<number, number>(); // hair layer index -> physics node index
  let bodyGroup: number | undefined;
  let headGroup: number | undefined;
  const bodyRect = bodyLayers.length ? union(bodyLayers.map((i) => rects[i]!)) : undefined;
  const headRect = headLayers.length ? union(headLayers.map((i) => rects[i]!)) : undefined;
  if (bodyRect) {
    bodyGroup = addGroup(GROUP_NAMES.body, 0, [round((bodyRect.left + bodyRect.right) / 2), bodyRect.bottom]);
    bodyLayers.forEach((i) => addPart(i, bodyGroup!));
  }
  if (headRect) {
    headGroup = addGroup(GROUP_NAMES.head, bodyGroup ?? 0, [round((headRect.left + headRect.right) / 2), headRect.bottom]);
    headLayers.forEach((i) => addPart(i, headGroup!));
    // One pendulum per hair layer, anchored at the top centre of the hair.
    for (const i of headLayers.filter((i) => HAIR_ROLES.includes(ir.layers[i]!.role))) {
      const r = rects[i]!;
      const anchor: [number, number] = [round((r.left + r.right) / 2), r.top];
      const name = hairLayers(ir).length > 1 ? `${ir.layers[i]!.name} Physics` : "Hair Physics";
      const node: PlanPhysics = {
        type: "SimplePhysics",
        name,
        parent: headGroup,
        translation: [round(anchor[0] - worldOrigin[headGroup]![0]), round(anchor[1] - worldOrigin[headGroup]![1])],
        parameter: -1, // linked once the parameter exists
        ...HAIR_PHYSICS,
        outputScale: [...HAIR_PHYSICS.outputScale],
        length: Math.max(1, sizes[i]!.height),
      };
      hairPhysics.set(i, nodes.length);
      nodes.push(node);
      worldOrigin.push(anchor);
    }
  }
  otherLayers.forEach((i) => addPart(i, 0));

  const parameters: PlanParameter[] = [];
  const AXIS3 = [0, 0.5, 1];
  const SIGN3 = [-1, 0, 1];

  if (headGroup !== undefined && headRect) {
    const a = round(RIG.headTurn * (headRect.right - headRect.left));
    const b = round(RIG.headNod * (headRect.bottom - headRect.top));
    const grid = (f: (sx: number, sy: number) => KeypointValue): KeypointValue[][] => SIGN3.map((sx) => SIGN3.map((sy) => f(sx, sy)));
    const bindings: PlanBinding[] = [
      { node: headGroup, property: "transform.t.x", values: grid((sx) => round(sx * a)) },
      { node: headGroup, property: "transform.t.y", values: grid((_, sy) => round(sy * b)) },
    ];
    for (const i of headLayers) {
      const role = ir.layers[i]!.role;
      const node = partIndex.get(i)!;
      const depth = depthOf(ir.layers[i]!);
      if (depth !== 0) {
        bindings.push({ node, property: "transform.t.x", values: grid((sx) => round(sx * a * RIG.featureParallax * depth)) });
        bindings.push({ node, property: "transform.t.y", values: grid((_, sy) => round(sy * b * RIG.featureParallax * depth)) });
      }
      if (HEAD_SURFACE_ROLES.includes(role)) {
        const { width, height } = sizes[i]!;
        const verts = (nodes[node] as PlanPart).mesh.vertices;
        const bulge: PlanBinding = {
          node,
          property: "deform",
          values: grid((sx, sy) =>
            verts.map((v, k) => {
              // Bulge: interior vertices move toward the turn, edges stay put.
              const t = k % 2 === 0 ? v / width : v / height; // -0.5..0.5
              const s = k % 2 === 0 ? sx * a : sy * b;
              return round(s * RIG.headBulge * (1 - 4 * t * t));
            }),
          ),
        };
        // A mesh without interior vertices has nothing to bulge.
        if (bulge.values.flat(2).some((v) => v !== 0)) bindings.push(bulge);
      }
    }
    parameters.push({ name: PARAM_NAMES.headAngle, isVec2: true, min: [-1, -1], max: [1, 1], defaults: [0, 0], axisPoints: [AXIS3, AXIS3], bindings });
  }

  if (bodyGroup !== undefined && bodyRect) {
    parameters.push({
      name: PARAM_NAMES.bodyAngle,
      isVec2: false,
      min: [-1, 0],
      max: [1, 0],
      defaults: [0, 0],
      axisPoints: [AXIS3, [0, 1]],
      bindings: [{ node: bodyGroup, property: "transform.r.z", values: SIGN3.map((s) => [round(s * RIG.bodyLean), null]) }],
    });

    const bodyHeight = bodyRect.bottom - bodyRect.top;
    const rise = round(RIG.breath * bodyHeight);
    const bindings: PlanBinding[] = bodyLayers.map((i) => {
      const node = partIndex.get(i)!;
      const part = nodes[node] as PlanPart;
      const [, ty] = part.translation!;
      // Group space has the hips at y = 0; the rise grows linearly to the top.
      const breathe = part.mesh.vertices.map((v, k) => (k % 2 === 0 ? 0 : round((-rise * -(ty + v)) / bodyHeight)));
      return { node, property: "deform" as const, values: [[part.mesh.vertices.map(() => 0), null], [breathe, null]] };
    });
    if (headGroup !== undefined) bindings.push({ node: headGroup, property: "transform.t.y", values: [[0, null], [-rise, null]] });
    parameters.push({ name: PARAM_NAMES.breath, isVec2: false, min: [0, 0], max: [1, 0], defaults: [0, 0], axisPoints: [[0, 1], [0, 1]], bindings });
  }

  for (const [layer, physicsNode] of hairPhysics) {
    const node = partIndex.get(layer)!;
    const part = nodes[node] as PlanPart;
    const { width, height } = sizes[layer]!;
    // Swing grows from the top edge (t = 0) to the bottom edge (t = 1).
    // Positive sway = the pendulum swung toward -x, so the hair moves to -x.
    const swing = (sign: number) => part.mesh.vertices.map((v, k) => (k % 2 === 0 ? round(-sign * RIG.hairSwing * width * (part.mesh.vertices[k + 1]! / height + 0.5)) : 0));
    const name = hairLayers(ir).length > 1 ? `${PARAM_NAMES.hairSway} (${ir.layers[layer]!.name})` : PARAM_NAMES.hairSway;
    (nodes[physicsNode] as PlanPhysics).parameter = parameters.length;
    parameters.push({
      name,
      isVec2: false,
      // The driver also writes the pendulum's relative length (about 1) into Y.
      min: [-1, 0],
      max: [1, 2],
      defaults: [0, 1],
      axisPoints: [AXIS3, [0, 1]],
      bindings: [{ node, property: "deform", values: [[swing(-1), null], [swing(0), null], [swing(1), null]] }],
    });
  }

  const animations = idleAnimation(parameters);
  return {
    planVersion: PLAN_VERSION,
    puppet: { name: ir.character.name },
    textures: texturePaths.map((path) => ({ path, encoding: "png" as const })),
    nodes,
    ...(parameters.length ? { parameters } : {}),
    ...(animations.length ? { animations } : {}),
  };
}

/**
 * The Idle loop over the generated parameters. Cubic lanes through evenly
 * spaced keyframes; every lane ends on the value it starts with, so the loop
 * is seamless. Returns [] when there is nothing to animate.
 */
export function idleAnimation(parameters: PlanParameter[]): PlanAnimation[] {
  const length = IDLE.fps * IDLE.seconds;
  const q = length / 4;
  const index = (name: string) => parameters.findIndex((p) => p.name === name);
  const lanes: PlanAnimationLane[] = [];
  const lane = (name: string, axis: 0 | 1, values: number[]) => {
    const parameter = index(name);
    if (parameter < 0) return;
    const keyframes = values.map((value, k) => ({ frame: Math.round(k * q), value: round(value) }));
    lanes.push({ parameter, axis, interpolation: "cubic", keyframes });
  };
  // Quarter-loop keyframes: rest, peak, rest, trough, rest (seam at `length`).
  lane(PARAM_NAMES.breath, 0, [0, IDLE.breath / 2, IDLE.breath, IDLE.breath / 2, 0]);
  lane(PARAM_NAMES.bodyAngle, 0, [0, IDLE.bodySway, 0, -IDLE.bodySway, 0]);
  lane(PARAM_NAMES.headAngle, 0, [-IDLE.headSway, 0, IDLE.headSway, 0, -IDLE.headSway]);
  lane(PARAM_NAMES.headAngle, 1, [0, IDLE.headNod / 2, IDLE.headNod, IDLE.headNod / 2, 0]);
  if (!lanes.length) return [];
  return [{ name: "Idle", timestep: 1 / IDLE.fps, length, lanes }];
}
