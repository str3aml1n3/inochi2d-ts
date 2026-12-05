# Inochi Factory

A code-only pipeline that turns a character specification into a native
**Inochi2D INP2** puppet. No graphical editors are used at any stage.

This is **step one**: the serialization spine. It takes a versioned character
IR (layered PNG artwork) and writes a valid INP2 container, checked against the
official Inochi2D reader. It does not make meshes, rigs or physics yet, so its
output is not a usable character. See
[docs/decisions](../docs/decisions/README.md) for the reasoning.

## Pinned format reference

| | |
|---|---|
| Format | INP2 only (`TRNSRTS2`). INP1 input is refused. |
| SDK | Inochi2D/inochi2d@`08aa172c` ("v0.9.0", unreleased `main`) |
| Oracle compiler | LDC 1.41.0 (sha256-pinned) |

## Use

```sh
cd factory
npm ci
npm test                    # unit tests (no D toolchain needed)
npm run oracle:build        # builds the official reader from pinned sources (under a minute on Linux x86_64)
npm run test:runtime        # runtime loading tests against the official reader

npx tsx src/cli.ts compile test/fixtures/characters/minimal/character.json --out out
```

`compile` writes `out/<id>.inp2` and `out/<id>.build-report.json`, plus
`out/<id>.diagnostics.json` when a stage fails. Exit codes: `0` ok, `1` a stage
failed, `3` built but loads only in the patched official reader
([ADR-0003](../docs/decisions/0003-official-inp2-reader-defects.md)), `64` usage.

## Layout

| Path | What |
|---|---|
| `schemas/character-ir/0.1.0.schema.json` | Versioned character IR |
| `src/inp2/` | INP2 DataNode model, encoder, strict decoder, CRC-32 |
| `src/puppet/fields.ts` | Every field we may emit, with the official source line that defines it |
| `src/puppet/container.ts` | Builds the `INP_SECT` / `TEX_SECT` root |
| `src/pipeline/compile.ts` | IR → INP2 stages, build reports, diagnostics |
| `src/runtime/oracle.ts` | Runs the official reader and compares its result |
| `oracle/` | Pinned sources, build script and local patch for the official reader |
| `test/unit`, `test/runtime` | Tests for every stage |
| `test/fixtures/official-writer` | Streams written by the official writer (golden bytes) |

## Rules this package enforces

- Fields: `unregisteredFields()` fails the build on any key not in `FIELD_REGISTRY`.
- No silent downgrades: unknown IR versions, over-long keys, bare JS numbers and
  oversized containers throw instead of being coerced or truncated.
- Reproducible: artwork is checked by sha256, and reports have no timestamps or absolute paths.
- Diagnostics: every failed stage writes `<id>.diagnostics.json`.
