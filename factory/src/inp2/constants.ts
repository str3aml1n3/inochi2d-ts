/**
 * INP2 stream constants.
 *
 * Source of truth (pinned, see docs/decisions/0005-reuse-official-sdk-headless.md):
 *   Inochi2D/inochi2d@9cd0be6c5c520e937a2065fff39bed1e5979aabd (format files identical at main 08aa172)
 *   - tech-docs/inp2.md
 *   - modules/inp/source/inp/format/inp2/package.d
 *
 * Nothing here is invented: every value is copied from those files.
 */

/** `INP2_MAGIC` ("Trans Rights 2: Electric Boogaloo"). */
export const INP2_MAGIC = "TRNSRTS2";

/** `INP1_MAGIC`. Only used to refuse INP1 input explicitly; The factory never produces INP1. */
export const INP1_MAGIC = "TRNSRTS\0";

export const TAG_MASK = 0x000000ff;
export const META_MASK = 0xffffff00;

export const Tag = {
  Nil: 0x00,
  Bool: 0x01,
  Int: 0x02,
  UInt: 0x03,
  Float: 0x04,
  String: 0x05,
  Blob: 0x06,
  ArrayBegin: 0x10,
  ArrayEnd: 0x11,
  ObjectBegin: 0x12,
  ObjectEnd: 0x13,
  Key: 0xf0,
} as const;

/** Strings and blobs longer than this store their length in an extra u32 (metadata = 0xFFFFFF). */
export const MAX_INLINE_LENGTH = 0x00fffffe;
/** Metadata value that marks an out-of-line length. */
export const EXTENDED_LENGTH_META = 0x00ffffff;
/** Keys are limited to 255 bytes (the official writer silently truncates; we refuse instead). */
export const MAX_KEY_BYTES = 255;
/** Array and object element counts live in the 24-bit tag metadata. */
export const MAX_CONTAINER_COUNT = 0x00ffffff;
