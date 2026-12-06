/** Pipeline stages that run before the official SDK. The full pipeline is tested in test/native. */
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { canonicalDiff, compileCharacter } from "../../src/pipeline/compile.js";
import { FIXTURES } from "../../scripts/make-fixtures.js";

const FIXTURE_DIR = fileURLToPath(new URL("../fixtures/characters/minimal", import.meta.url));
const tmp = () => mkdtempSync(join(tmpdir(), "factory-"));

function fixtureCopy(): string {
  const dir = tmp();
  cpSync(FIXTURE_DIR, dir, { recursive: true });
  return dir;
}

function edit(dir: string, f: (ir: any) => void) {
  const p = join(dir, "character.json");
  const ir = JSON.parse(readFileSync(p, "utf8"));
  f(ir);
  writeFileSync(p, JSON.stringify(ir));
}

describe("compile pipeline, pre-SDK stages", () => {
  for (const [name, make] of Object.entries(FIXTURES))
    it(`committed ${name} fixture equals the generator's output`, () => {
      const { files, ir } = make();
      const dir = join(FIXTURE_DIR, "..", name);
      expect(JSON.parse(readFileSync(join(dir, "character.json"), "utf8"))).toEqual(ir);
      for (const [rel, data] of Object.entries(files)) expect(Buffer.from(readFileSync(join(dir, rel))).equals(Buffer.from(data)), rel).toBe(true);
    });

  it("fails at native-build with diagnostics when the bridge is not built", () => {
    const r = compileCharacter(join(FIXTURE_DIR, "character.json"), { outDir: tmp(), bridge: null });
    expect(r.ok).toBe(false);
    expect(r.report.stages.map((s) => `${s.stage}:${s.status}`)).toEqual([
      "read-ir:pass",
      "validate-ir:pass",
      "load-artwork:pass",
      "build-plan:pass",
      "native-build:fail",
    ]);
    expect(JSON.parse(readFileSync(r.diagnosticsPath!, "utf8")).message).toMatch(/native:build/);
  });

  const failures: [string, (dir: string) => void, string, RegExp][] = [
    ["invalid JSON", (d) => writeFileSync(join(d, "character.json"), "{"), "read-ir", /JSON/],
    ["schema violation", (d) => edit(d, (ir) => (ir.irVersion = "9.9.9")), "validate-ir", /schema issue/],
    ["artwork hash mismatch", (d) => writeFileSync(join(d, "layers/head.png"), "tampered"), "load-artwork", /artwork problem/],
    ["missing artwork", (d) => edit(d, (ir) => (ir.layers[0].artwork.path = "layers/nope.png")), "load-artwork", /artwork problem/],
    ["layer outside canvas", (d) => edit(d, (ir) => (ir.layers[0].placement.x = 12)), "load-artwork", /artwork problem/],
  ];
  for (const [name, breakIt, stage, msg] of failures) {
    it(`writes diagnostics when it fails: ${name}`, () => {
      const dir = fixtureCopy();
      breakIt(dir);
      const r = compileCharacter(join(dir, "character.json"), { outDir: tmp(), bridge: null });
      expect(r.ok).toBe(false);
      expect(r.puppetPath).toBeUndefined();
      const diag = JSON.parse(readFileSync(r.diagnosticsPath!, "utf8"));
      expect(diag.failedStage).toBe(stage);
      expect(diag.message).toMatch(msg);
    });
  }
});

describe("canonicalDiff", () => {
  it("reports changed, added and removed paths", () => {
    const a = { $object: [["x", { $i32: 1 }], ["y", [true, "a"]], ["gone", null]] as [string, any][] };
    const b = { $object: [["x", { $i32: 2 }], ["y", [true, "b"]], ["new", null]] as [string, any][] };
    expect(canonicalDiff(a, b).sort()).toEqual([".gone", ".new", ".x", ".y[1]"]);
  });
});
