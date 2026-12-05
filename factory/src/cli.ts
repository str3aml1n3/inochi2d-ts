/**
 * inochi-factory CLI.
 *
 *   tsx src/cli.ts compile <character.json> --out <dir> [--oracle-dir <dir>] [--no-runtime]
 *
 * Exit codes: 0 success; 1 a stage failed (see <id>.diagnostics.json);
 *             3 built, but only loads in the patched official reader (ADR-0003);
 *             64 usage error.
 */
import { compileCharacter } from "./pipeline/compile.js";
import { findOracle } from "./runtime/oracle.js";

function main(argv: string[]): number {
  const [cmd, irPath, ...rest] = argv;
  if (cmd !== "compile" || !irPath) {
    console.error("usage: inochi-factory compile <character.json> --out <dir> [--oracle-dir <dir>] [--no-runtime]");
    return 64;
  }
  let outDir = "out";
  let oracleDir: string | undefined;
  let runtime = true;
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i];
    if (arg === "--out") outDir = rest[++i] ?? outDir;
    else if (arg === "--oracle-dir") oracleDir = rest[++i];
    else if (arg === "--no-runtime") runtime = false;
    else {
      console.error(`unknown argument: ${arg}`);
      return 64;
    }
  }
  const oracle = runtime ? findOracle(oracleDir) : null;
  if (runtime && !oracle) console.error("warning: official oracle not found, runtime-load stage will not run (npm run oracle:build)");

  const result = compileCharacter(irPath, { outDir, oracle });
  for (const s of result.report.stages) console.log(`${s.status.padEnd(26)} ${s.stage}`);
  if (!result.ok) {
    console.error(`failed, see ${result.diagnosticsPath}`);
    return 1;
  }
  console.log(`wrote ${result.puppetPath} (${result.report.output?.bytes} bytes, sha256 ${result.report.output?.sha256})`);
  console.log(`report ${result.reportPath}`);
  return result.runtimeStatus === "blocked-by-upstream-defect" ? 3 : 0;
}

process.exitCode = main(process.argv.slice(2));
