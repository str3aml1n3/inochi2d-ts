// Inochi Factory viewer (roadmap B2, ADR-0015).
//
// Draws the official Inochi2D runtime's DrawList with Three.js. The page
// never deforms, animates or simulates anything itself: every frame comes
// from POST /api/frame, which runs the patched pinned SDK (ADR-0014). This
// module only rasterizes: one mesh per draw command, in command order,
// with stencil masks for defineMask/maskedDraw.
//
// window.__viewer is the test hook used by Playwright:
//   ready            Promise, resolves when the first frame is drawn
//   step(request)    POST one frame request, draw it, resolve with its summary
//   setAuto(on)      start/stop the requestAnimationFrame loop
//   puppet, last     loaded puppet info, last frame summary
import * as THREE from "three";

const params = new URLSearchParams(location.search);
const stage = document.getElementById("stage");
const status = document.getElementById("status");

const renderer = new THREE.WebGLRenderer({ antialias: false, stencil: true, alpha: false, preserveDrawingBuffer: true });
renderer.setPixelRatio(window.devicePixelRatio || 1);
renderer.setClearColor(0xffffff, 1);
renderer.sortObjects = true;
stage.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, -10, 10);
// ?canvas=WxH&scale=S pins the view to the character's artwork canvas (centred
// on the origin) at S device pixels per puppet pixel, so a screenshot lines up
// pixel for pixel with the IR's flattened layers (used by the composite test).
const pinned = /^(\d+)x(\d+)$/.exec(params.get("canvas") ?? "");
const scale = Number(params.get("scale") ?? 1);
let bounds = pinned ? [-pinned[1] / 2, -pinned[2] / 2, pinned[1] / 2, pinned[2] / 2] : null; // puppet-space bounds
if (pinned) {
  renderer.setPixelRatio(1);
  stage.style.width = `${pinned[1] * scale}px`;
  stage.style.height = `${pinned[2] * scale}px`;
  stage.style.alignSelf = "start";
}
let textures = [];
let puppet = null;
let last = null;
let auto = params.get("auto") !== "0";
const dirty = {}; // slider values not yet sent
const animation = { index: -1, playing: false, time: 0 };
let drawn = 0;

function fit() {
  const w = pinned ? pinned[1] * scale : stage.clientWidth || 1;
  const h = pinned ? pinned[2] * scale : stage.clientHeight || 1;
  renderer.setSize(w, h, false);
  if (!bounds) return;
  const [minX, minY, maxX, maxY] = bounds;
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  let halfW = (maxX - minX) / 2;
  let halfH = (maxY - minY) / 2;
  if (halfW / halfH > w / h) halfH = halfW * (h / w);
  else halfW = halfH * (w / h);
  // Puppet space is y-down; Three.js is y-up, so y is negated.
  camera.left = cx - halfW;
  camera.right = cx + halfW;
  camera.top = -cy + halfH;
  camera.bottom = -cy - halfH;
  camera.updateProjectionMatrix();
}
window.addEventListener("resize", () => {
  fit();
  renderer.render(scene, camera);
});

function stencilClear(ref) {
  const m = new THREE.MeshBasicMaterial({
    colorWrite: false, depthTest: false, depthWrite: false, transparent: true,
    stencilWrite: true, stencilRef: ref, stencilFunc: THREE.AlwaysStencilFunc,
    stencilZPass: THREE.ReplaceStencilOp, stencilFail: THREE.ReplaceStencilOp, stencilZFail: THREE.ReplaceStencilOp,
  });
  return new THREE.Mesh(new THREE.PlaneGeometry(1e6, 1e6), m);
}

function commandMesh(frame, cmd) {
  const n = cmd.vtxCount;
  const pos = new Float32Array(n * 3);
  const uv = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    const v = (cmd.vtxOffset + i) * 4;
    pos[i * 3] = frame.vertices[v];
    pos[i * 3 + 1] = -frame.vertices[v + 1];
    uv[i * 2] = frame.vertices[v + 2];
    uv[i * 2 + 1] = frame.vertices[v + 3];
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  geometry.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  geometry.setIndex(frame.indices.slice(cmd.idxOffset, cmd.idxOffset + cmd.elements));
  const material = new THREE.MeshBasicMaterial({
    map: textures[cmd.textures[0]] ?? null,
    transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide,
  });
  if (cmd.tint) material.color.setRGB(cmd.tint[0], cmd.tint[1], cmd.tint[2], THREE.SRGBColorSpace);
  if (cmd.opacity !== undefined) material.opacity = cmd.opacity;
  if (cmd.state === "defineMask") {
    // Mask sources only write the stencil where they are opaque enough.
    Object.assign(material, {
      colorWrite: false, alphaTest: 0.5, stencilWrite: true,
      stencilRef: cmd.mask === "dodge" ? 0 : 1, stencilFunc: THREE.AlwaysStencilFunc,
      stencilZPass: THREE.ReplaceStencilOp,
    });
  } else if (cmd.state === "maskedDraw") {
    Object.assign(material, {
      stencilWrite: true, stencilRef: 1, stencilFunc: THREE.EqualStencilFunc,
      stencilZPass: THREE.KeepStencilOp, stencilFail: THREE.KeepStencilOp, stencilZFail: THREE.KeepStencilOp,
    });
  }
  return new THREE.Mesh(geometry, material);
}

function draw(frame) {
  for (const child of [...scene.children]) {
    scene.remove(child);
    child.geometry.dispose();
    child.material.dispose();
  }
  if (!bounds) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (let v = 0; v < frame.vertices.length; v += 4) {
      minX = Math.min(minX, frame.vertices[v]); maxX = Math.max(maxX, frame.vertices[v]);
      minY = Math.min(minY, frame.vertices[v + 1]); maxY = Math.max(maxY, frame.vertices[v + 1]);
    }
    const pad = 0.05 * Math.max(maxX - minX, maxY - minY);
    bounds = [minX - pad, minY - pad, maxX + pad, maxY + pad];
    fit();
  }
  let order = 0;
  frame.commands.forEach((cmd, k) => {
    if (!cmd.elements || !cmd.vtxCount) return;
    if (cmd.state === "defineMask" && frame.commands[k - 1]?.state !== "defineMask") {
      // A new mask group: with any "mask" source, start from nothing (0) and
      // let sources add; with only dodge sources, start from everything (1).
      let hasMask = false;
      for (let j = k; j < frame.commands.length && frame.commands[j].state === "defineMask"; j++) hasMask ||= frame.commands[j].mask === "mask";
      const clear = stencilClear(hasMask ? 0 : 1);
      clear.renderOrder = order++;
      scene.add(clear);
    }
    const mesh = commandMesh(frame, cmd);
    mesh.renderOrder = order++;
    mesh.userData.part = cmd.part;
    scene.add(mesh);
  });
  renderer.render(scene, camera);
  drawn++;
}

function summary(frame) {
  return {
    params: frame.params,
    order: frame.commands.filter((c) => c.state === "normal" || c.state === "maskedDraw").map((c) => c.part),
    commands: frame.commands.length,
    vertices: frame.vertices.length / 4,
    drawn,
  };
}

async function step(request = {}) {
  const res = await fetch("/api/frame", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(request) });
  const frame = await res.json();
  if (!res.ok) throw new Error(frame.error);
  draw(frame);
  syncSliders(frame.params);
  last = summary(frame);
  return last;
}

const sliders = {};
function syncSliders(values) {
  for (const [name, v] of Object.entries(values)) {
    const s = sliders[name];
    if (!s) continue;
    s.forEach((input, axis) => {
      if (document.activeElement !== input) input.value = String(v[axis]);
      input.nextElementSibling.textContent = v[axis].toFixed(3);
    });
  }
}

function buildControls() {
  document.getElementById("title").textContent = `${puppet.parts.length} parts, ${puppet.parameters.length} parameters`;
  const box = document.getElementById("params");
  for (const p of puppet.parameters) {
    const axes = p.isVec2 ? [0, 1] : [0];
    sliders[p.name] = axes.map((axis) => {
      const label = document.createElement("label");
      label.textContent = p.isVec2 ? `${p.name} ${axis ? "Y" : "X"}` : p.name;
      const row = document.createElement("div");
      row.className = "row";
      const input = document.createElement("input");
      Object.assign(input, { type: "range", min: String(p.min[axis]), max: String(p.max[axis]), step: "0.001", value: String(p.defaults[axis]) });
      input.dataset.testid = `param-${p.name}-${axis ? "y" : "x"}`;
      const value = document.createElement("span");
      value.className = "value";
      input.addEventListener("input", () => {
        const current = dirty[p.name] ?? [...(last?.params[p.name] ?? p.defaults)];
        current[axis] = Number(input.value);
        dirty[p.name] = current;
      });
      row.append(input, value);
      box.append(label, row);
      return input;
    });
  }
  const select = document.getElementById("animation");
  puppet.animations.forEach((a, i) => {
    const o = document.createElement("option");
    o.value = String(i);
    o.textContent = `Animation ${i} (${(a.length * a.timestep).toFixed(1)} s)`;
    select.append(o);
  });
  document.getElementById("play").addEventListener("click", () => {
    animation.index = select.value === "" ? -1 : Number(select.value);
    animation.playing = animation.index >= 0 && !animation.playing;
    animation.time = 0;
    document.getElementById("play").textContent = animation.playing ? "Stop" : "Play";
  });
  document.getElementById("reset").addEventListener("click", () => {
    for (const p of puppet.parameters) dirty[p.name] = [...p.defaults];
    dirty.__reset = true;
  });
}

let previous = 0;
async function loop(now) {
  if (!auto) return;
  const dt = previous ? Math.min((now - previous) / 1000, 1 / 30) : 1 / 60;
  previous = now;
  const request = { dt, drivers: document.getElementById("physics").checked };
  const values = { ...dirty };
  const reset = Boolean(values.__reset);
  delete values.__reset;
  for (const k of Object.keys(dirty)) delete dirty[k];
  if (Object.keys(values).length) request.values = values;
  if (reset) request.reset = true;
  if (animation.playing) {
    const a = puppet.animations[animation.index];
    animation.time += dt;
    let frame = animation.time / a.timestep;
    // AnimationPlayback looping: wrap at the lead-out (or end) to the lead-in (or 0).
    const begin = a.leadIn > 0 && a.leadIn + 1 < a.length ? a.leadIn : 0;
    const end = a.leadOut > 0 && a.leadOut + 1 < a.length ? a.leadOut : a.length;
    if (Math.round(frame) >= end) {
      animation.time = begin * a.timestep;
      frame = begin;
    }
    request.animate = { index: animation.index, frame };
  }
  try {
    await step(request);
    status.textContent = `${last.vertices} vertices, ${last.commands} draw commands`;
  } catch (e) {
    status.textContent = `error: ${e.message}`;
  }
  requestAnimationFrame(loop);
}

async function start() {
  puppet = await (await fetch("/api/puppet")).json();
  const loader = new THREE.TextureLoader();
  textures = await Promise.all(
    Array.from({ length: puppet.textures }, (_, i) =>
      loader.loadAsync(`/api/texture/${i}`).then((t) => {
        t.flipY = false; // Inochi2D UV (0,0) is the image's top-left
        t.colorSpace = THREE.SRGBColorSpace;
        t.minFilter = THREE.LinearFilter;
        t.generateMipmaps = false;
        return t;
      }),
    ),
  );
  buildControls();
  fit();
  await step({ dt: 1 / 60, drivers: false });
  status.textContent = `${last.vertices} vertices, ${last.commands} draw commands`;
  if (auto) requestAnimationFrame(loop);
}

const ready = start();
window.__viewer = {
  ready,
  step,
  setAuto(on) {
    const was = auto;
    auto = on;
    previous = 0;
    if (on && !was) requestAnimationFrame(loop);
  },
  get puppet() { return puppet; },
  get last() { return last; },
};
