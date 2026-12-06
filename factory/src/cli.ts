/**
 * inochi-factory CLI.
 *
 *   tsx src/cli.ts compile <character.json> --out <dir> [--bridge-dir <dir>]
 *   tsx src/cli.ts view <puppet.inp2> [--port <n>] [--bridge-dir <dir>]
 *       Serves the Three.js viewer (ADR-0015) on 127.0.0.1 until interrupted.
 *
 * Exit codes: 0 success, loads in the unmodified pinned SDK;
 *             3 success, but loads only in the patched pinned SDK (ADR-0006);
 *             1 a stage failed (see <id>.diagnostics.json);
 *             64 usage error.
 */
import { findBridge } from "./native/bridge.js";
import { compileCharacter } from "./pipeline/compile.js";
import { startViewer } from "./viewer/server.js";

async function view(file: string, rest: string[]): Promise<number> {
  let port = 0;
  let bridgeDir: string | undefined;
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i];
    if (arg === "--port") port = Number(rest[++i]);
    else if (arg === "--bridge-dir") bridgeDir = rest[++i];
    else {
      console.error(`unknown argument: ${arg}`);
      return 64;
    }
  }
  const bridge = findBridge(bridgeDir);
  if (!bridge) {
    console.error("native bridge not built: run `npm run native:build`");
    return 1;
  }
  const viewer = await startViewer({ file, bin: bridge.patched, port });
  console.log(`viewer: ${viewer.url}  (Ctrl+C to stop)`);
  await new Promise<void>((resolve) => process.once("SIGINT", () => resolve()));
  await viewer.close();
  return 0;
}

function main(argv: string[]): number | Promise<number> {
  const [cmd, irPath, ...rest] = argv;
  if (cmd === "view" && irPath) return view(irPath, rest);
  if (cmd !== "compile" || !irPath) {
    console.error("usage: inochi-factory compile <character.json> --out <dir> [--bridge-dir <dir>]\n       inochi-factory view <puppet.inp2> [--port <n>] [--bridge-dir <dir>]");
    return 64;
  }
  let outDir = "out";
  let bridgeDir: string | undefined;
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i];
    if (arg === "--out") outDir = rest[++i] ?? outDir;
    else if (arg === "--bridge-dir") bridgeDir = rest[++i];
    else {
      console.error(`unknown argument: ${arg}`);
      return 64;
    }
  }

  const result = compileCharacter(irPath, { outDir, bridge: findBridge(bridgeDir) });
  for (const s of result.report.stages) console.log(`${s.status.padEnd(24)} ${s.stage}`);
  if (!result.ok) {
    console.error(`failed, see ${result.diagnosticsPath}`);
    return 1;
  }
  console.log(`wrote ${result.puppetPath} (${result.report.outputs?.puppet.bytes} bytes, sha256 ${result.report.outputs?.puppet.sha256})`);
  console.log(`report ${result.reportPath}`);
  return result.needsPatchedSdk ? 3 : 0;
}

void Promise.resolve(main(process.argv.slice(2))).then((code) => (process.exitCode = code));
