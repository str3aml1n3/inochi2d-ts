/**
 * Viewer server (roadmap B2, ADR-0015). Serves the Three.js viewer page and
 * answers its per-frame requests from a resident bridge session (ADR-0014),
 * so every vertex the page draws comes from the official runtime.
 *
 *   GET  /                    viewer page (factory/viewer/index.html)
 *   GET  /viewer.js           viewer module
 *   GET  /vendor/three/*      Three.js build (factory/node_modules/three/build)
 *   GET  /api/puppet          parameters, animations, parts, texture count
 *   GET  /api/texture/<slot>  PNG bytes of a texture, read from the file's TEX_SECT
 *   POST /api/frame           {values?, animate?: {index, frame}, dt?, drivers?, reset?}
 *                             -> the official DrawList for that frame
 *
 * Binds to 127.0.0.1 only. Requests are serialized: the bridge is one process.
 */
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFileSync } from "node:fs";
import { extname, join, normalize, sep } from "node:path";
import { fileURLToPath } from "node:url";
import type { AddressInfo } from "node:net";
import { DataObject, decodeINP2 } from "../inp2/index.js";
import { BridgeSession, type LoadedPuppet } from "../native/session.js";

const VIEWER_DIR = fileURLToPath(new URL("../../viewer", import.meta.url));
const THREE_DIR = fileURLToPath(new URL("../../node_modules/three/build", import.meta.url));
const TYPES: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".png": "image/png" };

export interface FrameRequest {
  values?: Record<string, number | [number, number]>;
  animate?: { index: number; frame: number };
  dt?: number;
  drivers?: boolean;
  reset?: boolean;
}

export interface Viewer {
  url: string;
  puppet: LoadedPuppet;
  close(): Promise<void>;
}

/** PNG bytes of every TEX_SECT entry, in slot order, via the strict TS decoder. */
export function texturesOf(file: string): Uint8Array[] {
  const root = decodeINP2(readFileSync(file));
  if (!(root instanceof DataObject)) throw new Error("INP2 root is not an object");
  const tex = root.get("TEX_SECT");
  if (!Array.isArray(tex)) throw new Error("INP2 has no TEX_SECT array");
  return tex.map((entry, i) => {
    const data = entry instanceof DataObject ? entry.get("data") : undefined;
    if (!(data instanceof Uint8Array)) throw new Error(`texture ${i} has no data blob`);
    return data;
  });
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let body = "";
    req.setEncoding("utf8");
    req.on("data", (c: string) => {
      body += c;
      if (body.length > 1 << 20) reject(new Error("request too large"));
    });
    req.on("end", () => resolve(body));
    req.on("error", reject);
  });
}

function send(res: ServerResponse, status: number, type: string, body: string | Uint8Array): void {
  res.writeHead(status, { "content-type": type, "cache-control": "no-store" });
  res.end(body);
}

function serveFile(res: ServerResponse, root: string, rel: string): void {
  const path = normalize(join(root, rel));
  if (!path.startsWith(root + sep)) return send(res, 403, "text/plain", "forbidden");
  try {
    send(res, 200, TYPES[extname(path)] ?? "application/octet-stream", readFileSync(path));
  } catch {
    send(res, 404, "text/plain", "not found");
  }
}

export async function startViewer(options: { file: string; bin: string; port?: number }): Promise<Viewer> {
  const textures = texturesOf(options.file);
  const session = new BridgeSession(options.bin);
  const puppet = await session.load(options.file);
  let queue: Promise<unknown> = Promise.resolve();
  const serial = <T>(f: () => Promise<T>): Promise<T> => {
    const next = queue.then(f, f);
    queue = next.catch(() => undefined);
    return next;
  };

  const server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    const path = url.pathname;
    if (req.method === "GET" && path === "/") return serveFile(res, VIEWER_DIR, "index.html");
    if (req.method === "GET" && path === "/viewer.js") return serveFile(res, VIEWER_DIR, "viewer.js");
    if (req.method === "GET" && path.startsWith("/vendor/three/")) return serveFile(res, THREE_DIR, path.slice("/vendor/three/".length));
    if (req.method === "GET" && path === "/api/puppet") return send(res, 200, "application/json", JSON.stringify(puppet));
    const tex = /^\/api\/texture\/(\d+)$/.exec(path);
    if (req.method === "GET" && tex) {
      const bytes = textures[Number(tex[1])];
      return bytes ? send(res, 200, "image/png", bytes) : send(res, 404, "text/plain", "no such texture");
    }
    if (req.method === "POST" && path === "/api/frame") {
      readBody(req)
        .then((body) =>
          serial(async () => {
            const r = (body ? JSON.parse(body) : {}) as FrameRequest;
            if (r.reset) await session.reset();
            if (r.values && Object.keys(r.values).length) await session.set(r.values);
            if (r.animate) await session.animate(r.animate.index, r.animate.frame);
            await session.update(r.dt ?? 1 / 60, r.drivers ?? true);
            return session.frame();
          }),
        )
        .then((frame) => send(res, 200, "application/json", JSON.stringify(frame)))
        .catch((e: Error) => send(res, 400, "application/json", JSON.stringify({ error: e.message })));
      return;
    }
    send(res, 404, "text/plain", "not found");
  });

  await new Promise<void>((resolve) => server.listen(options.port ?? 0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}/`,
    puppet,
    close: async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await session.close();
    },
  };
}
