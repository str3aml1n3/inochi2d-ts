/**
 * inochi-factory CLI.
 *
 *   tsx src/cli.ts compile <character.json> --out <dir> [--bridge-dir <dir>]
 *
 * Exit codes: 0 success, loads in the unmodified pinned SDK;
 *             3 success, but loads only in the patched pinned SDK (ADR-0006);
 *             1 a stage failed (see <id>.diagnostics.json);
 *             64 usage error.
 */
import { findBridge } from "./native/bridge.js";
import { compileCharacter } from "./pipeline/compile.js";

function main(argv: string[]): number {
  const [cmd, irPath, ...rest] = argv;
  if (cmd !== "compile" || !irPath) {
    console.error("usage: inochi-factory compile <character.json> --out <dir> [--bridge-dir <dir>]");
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

process.exitCode = main(process.argv.slice(2));
