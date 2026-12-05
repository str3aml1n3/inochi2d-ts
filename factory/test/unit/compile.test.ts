import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { compileCharacter } from "../../src/pipeline/compile.js";
import { minimalFixture } from "../../scripts/make-minimal-fixture.js";

const FIXTURE_DIR = fileURLToPath(new URL("../fixtures/characters/minimal", import.meta.url));
const tmp = () => mkdtempSync(join(tmpdir(), "factory-"));

function fixtureCopy(): string {
  const dir = tmp();
  cpSync(FIXTURE_DIR, dir, { recursive: true });
  return dir;
}

describe("compile pipeline (IR -> INP2)", () => {
  it("committed fixture equals the generator's output", () => {
    const { files, ir } = minimalFixture();
    expect(JSON.parse(readFileSync(join(FIXTURE_DIR, "character.json"), "utf8"))).toEqual(ir);
    for (const [rel, data] of Object.entries(files)) expect(Buffer.from(readFileSync(join(FIXTURE_DIR, rel))).equals(Buffer.from(data))).toBe(true);
  });

  it("compiles the minimal character and records every stage", () => {
    const out = tmp();
    const r = compileCharacter(join(FIXTURE_DIR, "character.json"), { outDir: out, oracle: null });
    expect(r.ok).toBe(true);
    expect(r.report.stages.map((s) => `${s.stage}:${s.status}`)).toEqual([
      "read-ir:pass",
      "validate-ir:pass",
      "load-artwork:pass",
      "serialize-inp2:pass",
      "self-verify:pass",
      "runtime-load:not-run",
    ]);
    expect(r.report.output?.textures).toBe(2);
    expect(readFileSync(r.puppetPath!).subarray(0, 8).toString("latin1")).toBe("TRNSRTS2");
  });

  it("is reproducible: same inputs give byte-identical puppet and report", () => {
    const a = compileCharacter(join(FIXTURE_DIR, "character.json"), { outDir: tmp(), oracle: null });
    const b = compileCharacter(join(fixtureCopy(), "character.json"), { outDir: tmp(), oracle: null });
    expect(readFileSync(a.puppetPath!).equals(readFileSync(b.puppetPath!))).toBe(true);
    expect(readFileSync(a.reportPath, "utf8")).toBe(readFileSync(b.reportPath, "utf8"));
  });

  const failures: [string, (dir: string) => void, string, RegExp][] = [
    ["invalid JSON", (d) => writeFileSync(join(d, "character.json"), "{"), "read-ir", /JSON/],
    ["schema violation", (d) => edit(d, (ir) => (ir.irVersion = "9.9.9")), "validate-ir", /schema issue/],
    ["artwork hash mismatch", (d) => writeFileSync(join(d, "layers/head.png"), "tampered"), "load-artwork", /artwork problem/],
    ["missing artwork", (d) => edit(d, (ir) => (ir.layers[0].artwork.path = "layers/nope.png")), "load-artwork", /artwork problem/],
    ["layer outside canvas", (d) => edit(d, (ir) => (ir.layers[0].placement.x = 12)), "load-artwork", /artwork problem/],
  ];
  function edit(dir: string, f: (ir: any) => void) {
    const p = join(dir, "character.json");
    const ir = JSON.parse(readFileSync(p, "utf8"));
    f(ir);
    writeFileSync(p, JSON.stringify(ir));
  }
  for (const [name, breakIt, stage, msg] of failures) {
    it(`writes diagnostics when it fails: ${name}`, () => {
      const dir = fixtureCopy();
      breakIt(dir);
      const r = compileCharacter(join(dir, "character.json"), { outDir: tmp(), oracle: null });
      expect(r.ok).toBe(false);
      expect(r.puppetPath).toBeUndefined();
      const diag = JSON.parse(readFileSync(r.diagnosticsPath!, "utf8"));
      expect(diag.failedStage).toBe(stage);
      expect(diag.message).toMatch(msg);
    });
  }
});
