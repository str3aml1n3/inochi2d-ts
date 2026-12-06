/**
 * Client for the bridge's `serve` mode (native/source/server.d): one puppet
 * stays loaded in the official runtime and answers JSON-lines requests. Used
 * by the viewer and by QA that needs many frames; the one-shot commands in
 * bridge.ts reload the puppet on every call.
 */
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { createInterface, type Interface } from "node:readline";

export interface SessionParameter {
  name: string;
  isVec2: boolean;
  min: [number, number];
  max: [number, number];
  defaults: [number, number];
}

export interface SessionAnimation {
  timestep: number;
  length: number;
  leadIn: number;
  leadOut: number;
}

export interface LoadedPuppet {
  parameters: SessionParameter[];
  animations: SessionAnimation[];
  /** Part names in tree pre-order (the order Parts allocate draw-list meshes). */
  parts: string[];
  textures: number;
}

export interface FrameCommand {
  part: string | null;
  state: "normal" | "defineMask" | "maskedDraw" | "compositeBegin" | "compositeEnd" | "compositeBlit" | "unknown";
  mask: "none" | "mask" | "dodge" | "unknown";
  blend: number;
  /** Base vertex of the command's mesh in `vertices` (indices are relative to it). */
  vtxOffset: number;
  idxOffset: number;
  elements: number;
  /** Vertices in the command's mesh (0 when it draws no mesh). */
  vtxCount: number;
  /** Texture slots, as stored in the file's TEX_SECT order. */
  textures: number[];
  /** PartVars of a Part draw (normal or maskedDraw), with offsets applied. */
  opacity?: number;
  tint?: [number, number, number];
  screenTint?: [number, number, number];
}

/** One frame of the official draw list. */
export interface Frame {
  params: Record<string, [number, number]>;
  /** Interleaved x, y, u, v per vertex, puppet space (canvas centre at the origin, y down). */
  vertices: number[];
  indices: number[];
  commands: FrameCommand[];
}

type Reply = { ok: true } & Record<string, unknown>;

export class BridgeSession {
  private readonly proc: ChildProcessWithoutNullStreams;
  private readonly lines: Interface;
  private readonly waiting: { resolve: (v: Reply) => void; reject: (e: Error) => void }[] = [];
  private stderr = "";
  private closed = false;

  constructor(bin: string) {
    this.proc = spawn(bin, ["serve"], { stdio: ["pipe", "pipe", "pipe"] });
    this.proc.stderr.on("data", (d: Buffer) => (this.stderr += d.toString()));
    this.lines = createInterface({ input: this.proc.stdout, crlfDelay: Infinity });
    this.lines.on("line", (line) => {
      const w = this.waiting.shift();
      if (!w) return;
      let reply: { ok: boolean; error?: string };
      try {
        reply = JSON.parse(line) as { ok: boolean; error?: string };
      } catch {
        w.reject(new Error(`bridge sent invalid JSON: ${line.slice(0, 200)}`));
        return;
      }
      if (reply.ok) w.resolve(reply as Reply);
      else w.reject(new Error(reply.error ?? "bridge error"));
    });
    this.proc.on("exit", (code) => {
      this.closed = true;
      for (const w of this.waiting.splice(0)) w.reject(new Error(`bridge exited (${code}): ${this.stderr.trim()}`));
    });
  }

  request(req: Record<string, unknown>): Promise<Reply> {
    if (this.closed) return Promise.reject(new Error("bridge session is closed"));
    return new Promise((resolve, reject) => {
      this.waiting.push({ resolve, reject });
      this.proc.stdin.write(`${JSON.stringify(req)}\n`);
    });
  }

  async load(file: string): Promise<LoadedPuppet> {
    const r = await this.request({ op: "load", file });
    return { parameters: r.parameters, animations: r.animations, parts: r.parts, textures: r.textures } as LoadedPuppet;
  }

  async set(values: Record<string, number | [number, number]>): Promise<void> {
    await this.request({ op: "set", values: Object.entries(values).map(([name, v]) => [name, ...(Array.isArray(v) ? v : [v])]) });
  }

  /** Pushes animation `index`'s lanes at fractional `frame` (AnimationPlayback.render). */
  async animate(index: number, frame: number): Promise<void> {
    await this.request({ op: "animate", index, frame });
  }

  async update(dt: number, drivers = true): Promise<void> {
    await this.request({ op: "update", dt, drivers });
  }

  async reset(): Promise<void> {
    await this.request({ op: "reset" });
  }

  async frame(): Promise<Frame> {
    const r = await this.request({ op: "frame" });
    return { params: r.params, vertices: r.vertices, indices: r.indices, commands: r.commands } as Frame;
  }

  async close(): Promise<void> {
    if (this.closed) return;
    const exited = new Promise<void>((resolve) => this.proc.once("exit", () => resolve()));
    this.proc.stdin.write(`${JSON.stringify({ op: "quit" })}\n`);
    this.proc.stdin.end();
    await exited;
  }
}

/** World-space x,y vertices of the mesh a draw command draws. */
export function commandVertices(frame: Frame, command: FrameCommand, count = command.vtxCount): number[] {
  const out: number[] = [];
  for (let v = command.vtxOffset; v < command.vtxOffset + count; v++) out.push(frame.vertices[v * 4]!, frame.vertices[v * 4 + 1]!);
  return out;
}
