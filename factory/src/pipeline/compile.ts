/**
 * Step-one pipeline: character IR (0.1.0) -> native INP2 puppet container.
 *
 * Stages, each recorded in the build report:
 *   read-ir -> validate-ir -> load-artwork -> serialize-inp2 -> self-verify -> runtime-load
 *
 * Every failed stage writes <name>.diagnostics.json next to the outputs.
 * Reports contain no timestamps or absolute paths, so identical inputs give
 * byte-identical outputs (requirement 7).
 */
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { decodeINP2, encodeINP2, toCanonical } from "../inp2/index.js";
import { IR_SCHEMA_PATH, validateIR, type IRIssue } from "../ir/validate.js";
import { IR_VERSION, type CharacterIR } from "../ir/types.js";
import { buildPuppetContainer, unregisteredFields } from "../puppet/container.js";
import { SDK_PIN } from "../puppet/fields.js";
import { runtimeLoad, type OracleBinaries, type RuntimeLoadReport } from "../runtime/oracle.js";
import { sha256Hex } from "../util/hash.js";
import { readPngInfo } from "../util/png.js";

export const FACTORY_VERSION = "0.1.0";

export type StageName = "read-ir" | "validate-ir" | "load-artwork" | "serialize-inp2" | "self-verify" | "runtime-load";
export type StageStatus = "pass" | "fail" | "not-run" | "blocked-by-upstream-defect";

export interface StageRecord {
  stage: StageName;
  status: StageStatus;
  detail?: unknown;
}

export interface BuildReport {
  factoryVersion: string;
  irVersion: string;
  irSchemaSha256: string;
  sdk: typeof SDK_PIN;
  inputs: { ir: { sha256: string }; artwork: { layer: string; path: string; sha256: string; width: number; height: number }[] };
  output?: { file: string; bytes: number; sha256: string; textures: number };
  stages: StageRecord[];
  runtimeLoad?: RuntimeLoadReport;
}

export interface CompileOptions {
  outDir: string;
  /** When given, the runtime-load stage runs against the official oracle. */
  oracle?: OracleBinaries | null;
}

export interface CompileResult {
  ok: boolean;
  /** pass | fail | blocked-by-upstream-defect | not-run */
  runtimeStatus: StageStatus;
  report: BuildReport;
  puppetPath?: string;
  reportPath: string;
  diagnosticsPath?: string;
}

class StageFailure extends Error {
  constructor(
    readonly stage: StageName,
    message: string,
    readonly issues: IRIssue[] = [],
  ) {
    super(message);
  }
}

const stableJson = (v: unknown): string => `${JSON.stringify(v, null, 2)}\n`;

function loadArtwork(ir: CharacterIR, irDir: string): { bytes: Uint8Array[]; records: BuildReport["inputs"]["artwork"] } {
  const root = realpathSync(irDir);
  const bytes: Uint8Array[] = [];
  const records: BuildReport["inputs"]["artwork"] = [];
  const issues: IRIssue[] = [];
  ir.layers.forEach((layer, i) => {
    const at = `/layers/${i}/artwork`;
    let file: string;
    try {
      file = realpathSync(resolve(root, layer.artwork.path));
    } catch {
      issues.push({ path: `${at}/path`, message: `file not found: ${layer.artwork.path}` });
      return;
    }
    if (!file.startsWith(root + sep)) {
      issues.push({ path: `${at}/path`, message: "artwork resolves outside the IR directory" });
      return;
    }
    const data = new Uint8Array(readFileSync(file));
    const sha = sha256Hex(data);
    if (sha !== layer.artwork.sha256) {
      issues.push({ path: `${at}/sha256`, message: `sha256 mismatch: IR says ${layer.artwork.sha256}, file is ${sha}` });
      return;
    }
    let info;
    try {
      info = readPngInfo(data);
    } catch (e) {
      issues.push({ path: `${at}/path`, message: `invalid PNG: ${(e as Error).message}` });
      return;
    }
    const { x, y } = layer.placement;
    if (x < 0 || y < 0 || x + info.width > ir.canvas.width || y + info.height > ir.canvas.height) {
      issues.push({
        path: `/layers/${i}/placement`,
        message: `${info.width}x${info.height} layer at (${x},${y}) does not fit the ${ir.canvas.width}x${ir.canvas.height} canvas`,
      });
      return;
    }
    bytes.push(data);
    records.push({ layer: layer.id, path: layer.artwork.path, sha256: sha, width: info.width, height: info.height });
  });
  if (issues.length) throw new StageFailure("load-artwork", `${issues.length} artwork problem(s)`, issues);
  return { bytes, records };
}

export function compileCharacter(irPath: string, options: CompileOptions): CompileResult {
  mkdirSync(options.outDir, { recursive: true });
  const report: BuildReport = {
    factoryVersion: FACTORY_VERSION,
    irVersion: IR_VERSION,
    irSchemaSha256: sha256Hex(readFileSync(IR_SCHEMA_PATH)),
    sdk: SDK_PIN,
    inputs: { ir: { sha256: "" }, artwork: [] },
    stages: [],
  };
  let name = basename(irPath).replace(/\.json$/, "");
  const pass = (stage: StageName, detail?: unknown) => report.stages.push(detail === undefined ? { stage, status: "pass" } : { stage, status: "pass", detail });

  try {
    // read-ir
    let irBytes: Buffer;
    let doc: unknown;
    try {
      irBytes = readFileSync(irPath);
      report.inputs.ir.sha256 = sha256Hex(irBytes);
      doc = JSON.parse(irBytes.toString("utf8"));
    } catch (e) {
      throw new StageFailure("read-ir", (e as Error).message);
    }
    pass("read-ir");

    // validate-ir
    const v = validateIR(doc);
    if (!v.ok) throw new StageFailure("validate-ir", `${v.issues.length} schema issue(s)`, v.issues);
    const ir = v.ir;
    name = ir.character.id;
    pass("validate-ir");

    // load-artwork
    const art = loadArtwork(ir, dirname(irPath));
    report.inputs.artwork = art.records;
    pass("load-artwork", { layers: art.records.length });

    // serialize-inp2
    const container = buildPuppetContainer({
      name: ir.character.name,
      textures: art.bytes.map((data) => ({ encoding: "PNG" as const, data })),
    });
    const unknown = unregisteredFields(container);
    if (unknown.length) throw new StageFailure("serialize-inp2", `refusing to emit unregistered fields: ${unknown.join(", ")}`);
    const bytes = encodeINP2(container);
    const puppetFile = `${name}.inp2`;
    const puppetPath = join(options.outDir, puppetFile);
    writeFileSync(puppetPath, bytes);
    report.output = { file: puppetFile, bytes: bytes.length, sha256: sha256Hex(bytes), textures: art.bytes.length };
    pass("serialize-inp2");

    // self-verify: strict re-decode and deterministic re-encode.
    const expected = toCanonical(container);
    let decoded;
    try {
      decoded = decodeINP2(bytes);
    } catch (e) {
      throw new StageFailure("self-verify", `strict decoder rejected our own output: ${(e as Error).message}`);
    }
    if (!isDeepStrictEqual(toCanonical(decoded), expected)) throw new StageFailure("self-verify", "decoded tree differs from the tree we encoded");
    if (sha256Hex(encodeINP2(container)) !== report.output.sha256) throw new StageFailure("self-verify", "encoding is not deterministic");
    pass("self-verify");

    // runtime-load
    let runtimeStatus: StageStatus = "not-run";
    if (options.oracle) {
      const rl = runtimeLoad(puppetPath, expected, options.oracle);
      report.runtimeLoad = rl;
      runtimeStatus = rl.status;
      report.stages.push({ stage: "runtime-load", status: rl.status });
      if (rl.status === "fail") throw new StageFailure("runtime-load", "the official reader (even patched) does not load this puppet exactly");
    } else {
      report.stages.push({ stage: "runtime-load", status: "not-run", detail: "official oracle not available; run npm run oracle:build" });
    }

    const reportPath = join(options.outDir, `${name}.build-report.json`);
    writeFileSync(reportPath, stableJson(report));
    return { ok: true, runtimeStatus, report, puppetPath, reportPath };
  } catch (e) {
    if (!(e instanceof StageFailure)) throw e;
    report.stages.push({ stage: e.stage, status: "fail", detail: { message: e.message, issues: e.issues } });
    const reportPath = join(options.outDir, `${name}.build-report.json`);
    const diagnosticsPath = join(options.outDir, `${name}.diagnostics.json`);
    writeFileSync(reportPath, stableJson(report));
    writeFileSync(
      diagnosticsPath,
      stableJson({ failedStage: e.stage, message: e.message, issues: e.issues, irFile: relative(options.outDir, irPath).split(sep).join("/"), report }),
    );
    return { ok: false, runtimeStatus: e.stage === "runtime-load" ? "fail" : "not-run", report, reportPath, diagnosticsPath };
  }
}
