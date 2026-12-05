/**
 * Runtime loading check against the official INP2 reader (factory/oracle).
 *
 * The oracle prints the DataNode tree the official reader produced, in the same
 * canonical form as src/inp2/canonical.ts. A model "loads" when the official
 * reader returns exactly the tree the factory meant to write.
 *
 * Two builds are checked (docs/decisions/0003):
 *   pristine: official reader exactly at the pinned commit
 *   patched:  same reader with factory/oracle/patches applied
 */
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { fileURLToPath } from "node:url";
import type { Canonical } from "../inp2/canonical.js";

export const DEFAULT_ORACLE_DIR = fileURLToPath(new URL("../../oracle/.work/bin", import.meta.url));

export interface OracleBinaries {
  pristine: string;
  patched: string;
}

export function findOracle(dir = process.env.INP2_ORACLE_DIR ?? DEFAULT_ORACLE_DIR): OracleBinaries | null {
  const pristine = `${dir}/inp2-oracle-pristine`;
  const patched = `${dir}/inp2-oracle-patched`;
  return existsSync(pristine) && existsSync(patched) ? { pristine, patched } : null;
}

export type OracleRead =
  | { ok: true; format: number; root: Canonical }
  | { ok: false; exitCode: number | null; signal: string | null; stderr: string };

export function readWithOracle(binary: string, file: string): OracleRead {
  const res = spawnSync(binary, ["read", file], { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  if (res.status !== 0) return { ok: false, exitCode: res.status, signal: res.signal, stderr: res.stderr.trim() };
  const parsed = JSON.parse(res.stdout) as { format: number; root: Canonical };
  return { ok: true, format: parsed.format, root: parsed.root };
}

export type ReaderVerdict = "loaded-identical" | "loaded-different" | "rejected";

export interface ReaderResult {
  verdict: ReaderVerdict;
  /** INPFileFormat reported by the official detector: 2 means INP2. */
  detectedFormat?: number;
  error?: string;
  /** Top-level keys the official reader returned, to make data loss visible. */
  rootKeys?: string[];
}

export interface RuntimeLoadReport {
  /** pass: the pinned official reader loads the file exactly.
   *  blocked-by-upstream-defect: only the patched reader loads it exactly (see ADR-0003).
   *  fail: not even the patched reader loads it exactly. */
  status: "pass" | "blocked-by-upstream-defect" | "fail";
  pristine: ReaderResult;
  patched: ReaderResult;
}

function judge(read: OracleRead, expected: Canonical): ReaderResult {
  if (!read.ok) return { verdict: "rejected", error: read.stderr || `exit ${read.exitCode ?? read.signal}` };
  const rootKeys = typeof read.root === "object" && read.root !== null && "$object" in read.root ? read.root.$object.map(([k]) => k) : [];
  const identical = read.format === 2 && isDeepStrictEqual(read.root, expected);
  return { verdict: identical ? "loaded-identical" : "loaded-different", detectedFormat: read.format, rootKeys };
}

export function runtimeLoad(file: string, expected: Canonical, oracle: OracleBinaries): RuntimeLoadReport {
  const pristine = judge(readWithOracle(oracle.pristine, file), expected);
  const patched = judge(readWithOracle(oracle.patched, file), expected);
  const status =
    pristine.verdict === "loaded-identical" ? "pass" : patched.verdict === "loaded-identical" ? "blocked-by-upstream-defect" : "fail";
  return { status, pristine, patched };
}
