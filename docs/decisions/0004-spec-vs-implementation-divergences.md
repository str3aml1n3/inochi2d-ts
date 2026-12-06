# 0004. Follow the official implementation where it disagrees with the INP2 docs

Status: Accepted (2026-12-05)

## Context

`tech-docs/inp2.md` and `tech-docs/inp2-puppet.md` (at the pinned commit)
disagree with the official code in two places:

1. **Texture field name.** `inp2-puppet.md` says `TEX_SECT` entries are
   `{format, data}`. No official code reads `format`: `Puppet.loadTextures`
   (`source/inochi2d/puppet.d:203-206`) requires `encoding` and skips entries
   without it, and the INP1→DataNode upgrade path writes `encoding`
   (`modules/inp/.../inp1/reader.d:92`).
2. **Padding after strings, keys and blobs.** The docs say "padded with null
   to 32 bits". The writer pads to `nu_alignup(pos, 4)`, and numem's
   `nu_alignup` returns `pos + 4` when `pos` is already aligned
   (`numem/core/math.d:25`). So the padding is always **1 to 4** bytes, never
   0 (e.g. `"abcd"` is followed by 4 zero bytes). The reader realigns the same
   way, so this is the real on-disk format: a stream padded "to 32 bits" with 0
   bytes would be misread by the official reader.

## Decision

- Emit `encoding` (u32, PNG = 0), never `format`, and never both. The registry
  entry records the conflict.
- Pad 1 to 4 bytes, matching the official writer byte for byte (checked by the
  golden fixtures in `factory/test/fixtures/official-writer`).
- The strict decoder accepts only that layout.

## Consequences

- If upstream "fixes" `nu_alignup` or the docs win, the format changes silently
  for anyone not pinned. The golden byte tests will catch it on the next pin bump.

Note (2026-12-06): since 0005 the official writer produces every byte, and
TEX_SECT entries are built in `factory/native/source/compiler.d`. The rules
above still apply there and in the strict decoder.
