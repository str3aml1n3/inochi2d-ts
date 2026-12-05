/**
 * Registry of every INP2 puppet field the factory is allowed to emit.
 *
 * Rule: never invent undocumented Inochi2D serialization fields. A key may only
 * be emitted if it is listed here with the official source that defines it at
 * the pinned commit (docs/decisions/0001). A unit test walks every container the
 * factory builds and fails on any key that is not registered.
 *
 * Paths: "$" is the stream root; "[]" is any array element.
 */
export const SDK_PIN = {
  repository: "https://github.com/Inochi2D/inochi2d",
  commit: "08aa172c65b2f908aa8393301ce6fa85415da4d7",
  version: "v0.9.0 (unreleased, main branch)",
  format: "INP2",
} as const;

export interface FieldSpec {
  /** Official locations that define this key, relative to the SDK repository at SDK_PIN.commit. */
  sources: string[];
  notes?: string;
}

export const FIELD_REGISTRY: Record<string, Record<string, FieldSpec>> = {
  $: {
    INP_SECT: {
      sources: ["tech-docs/inp2-puppet.md", "modules/inp/source/inp/format/package.d:34 (INP_TAG_PAYLOAD)", "source/inochi2d/puppet.d:450-451 (fromStream refuses a stream without it)"],
    },
    TEX_SECT: {
      sources: ["tech-docs/inp2-puppet.md", "modules/inp/source/inp/format/package.d:39 (INP_TAG_TEXTURES)", "source/inochi2d/puppet.d:195-230 (loadTextures)"],
    },
  },
  "$.TEX_SECT[]": {
    encoding: {
      sources: ["source/inochi2d/puppet.d:203-206 (loadTextures reads \"encoding\")", "modules/inp/source/inp/format/inp1/reader.d:92 (INP1 upgrade writes \"encoding\")"],
      notes: "tech-docs/inp2-puppet.md calls this field `format`, but no official code reads `format`. We follow the loader. See docs/decisions/0004.",
    },
    data: {
      sources: ["tech-docs/inp2-puppet.md", "source/inochi2d/puppet.d:203-207", "modules/inp/source/inp/format/inp1/reader.d:93"],
    },
  },
  "$.INP_SECT": {
    properties: {
      sources: ["source/inochi2d/puppet.d:238 (Puppet.onSerialize)", "source/inochi2d/puppet.d:254 (Puppet.onDeserialize)"],
    },
  },
  "$.INP_SECT.properties": {
    name: {
      sources: ["source/inochi2d/puppet.d:86 (PuppetProperties.onSerialize)", "source/inochi2d/puppet.d:107 (PuppetProperties.onDeserialize)"],
    },
  },
};

/** Texture encodings defined by the pinned SDK (modules/inp/source/inp/format/package.d:49-59). */
export const TextureEncoding = { PNG: 0, TGA: 1, BC7: 2 } as const;
