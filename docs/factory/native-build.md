# Native build

The factory's only native component is `factory/native` (`inochi-bridge`),
which links the official Inochi2D SDK.

## Requirements

| Dependency | Version | Notes |
|---|---|---|
| OS / arch | Linux x86_64 | Tested. macOS/Windows need LDC installed by hand (`--install-ldc` is Linux-only) |
| git | any recent | Fetches every pinned source by commit |
| curl, tar, xz, sha256sum | any | Used by `--install-ldc` |
| C linker (`cc`) | system | LDC links through the system linker |
| LDC | **1.43.0** | sha256-pinned in `native/pins.env`. 1.41.0 crashes on this SDK commit |
| dub | ships with LDC | Runs with a private `DUB_HOME`; never touches `~/.dub` |
| Node.js | ≥ 22 | For the TypeScript side |

No network access to code.dlang.org is needed. Sources come from GitHub
(Inochi2D, AuburnSounds) and GitLab (silly).

## Pinned sources (`native/pins.env`)

| Package | Commit | Version |
|---|---|---|
| Inochi2D/inochi2d | `38977d213749` | v0.9.0 dev, 2026-06-23 (last complete parameter system, ADR-0007) |
| Inochi2D/inochi2d (samples) | `9cd0be6c5c52` | only `examples/*.inx` for the load tests |
| nulib | `9fdbb91f6cd8` | 0.4.9 |
| numem | `4d01f80662ae` | 1.6.15 |
| nurt | `ccff7f16c7d7` | 0.2.3 |
| numath | `4b95176d2079` | 0.5.1 |
| intel-intrinsics | `c2615c2141ac` | 1.14.13 |
| gamut | `4f9d456aa426` | 3.5.2 |
| miniz | `563afe29eea8` | 0.0.4 |
| nusilly / silly | `5b819985e448` / `63219a6d7695` | test-only deps of the SDK |

## Build

```sh
cd factory
npm run native:build     # = bash native/build.sh --install-ldc  (~15 s after downloads)
```

It produces `native/.work/bin/inochi-bridge-pristine` (pinned SDK as is) and
`inochi-bridge-patched` (with `native/patches/*.patch`). Set `INOCHI_BRIDGE_DIR`
to use binaries elsewhere, and `INOCHI_NATIVE_WORK` to move the work directory.

## Bridge commands

```
inochi-bridge-patched build <plan.json> <out.inp2>
inochi-bridge-patched inspect <file.inp2|file.inx>
inochi-bridge-patched dump <file>
inochi-bridge-pristine golden <outdir>
```
