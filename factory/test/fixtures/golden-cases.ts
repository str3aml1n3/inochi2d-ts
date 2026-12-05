/**
 * Mirrors goldenCase() in factory/oracle/source/app.d. The .inp2 files in
 * ./official-writer were produced by the OFFICIAL writer at the pinned commit:
 *   factory/oracle/.work/bin/inp2-oracle-pristine golden test/fixtures/official-writer
 */
import { DataObject, f32, i32, obj, u32, type DataNode } from "../../src/inp2/index.js";

const hello = new TextEncoder().encode("Hello, world!");

export const GOLDEN_CASES: Record<string, DataNode> = {
  scalars: obj({ i: i32(-42), u: u32(42), f: f32(1.5), s: "Hello, world!", s4: "abcd", e: "" }),
  blob: obj({ b: hello }),
  nested: obj({ a: [i32(1), [i32(2)], new DataObject()], b: obj({ c: "x" }), d: i32(3) }),
  bool: obj({ t: true, f: false }),
  nil: obj({ n: [null, i32(7)] }),
  unicode: obj({ "ключ": "日本語" }),
};
