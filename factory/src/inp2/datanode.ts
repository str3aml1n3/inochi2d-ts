/**
 * In-memory model of an INP2 DataNode tree.
 *
 * JavaScript numbers are ambiguous, so numeric values must be wrapped in an
 * explicit 32-bit type (Int32 / UInt32 / Float32). A bare `number` is rejected
 * by the encoder rather than guessed.
 */

export class Int32 {
  readonly value: number;
  constructor(value: number) {
    if (!Number.isInteger(value) || value < -0x80000000 || value > 0x7fffffff) {
      throw new RangeError(`Int32 out of range: ${value}`);
    }
    this.value = value;
  }
}

export class UInt32 {
  readonly value: number;
  constructor(value: number) {
    if (!Number.isInteger(value) || value < 0 || value > 0xffffffff) {
      throw new RangeError(`UInt32 out of range: ${value}`);
    }
    this.value = value;
  }
}

export class Float32 {
  /** The IEEE-754 single-precision bit pattern; the source of truth. */
  readonly bits: number;
  private constructor(bits: number) {
    this.bits = bits >>> 0;
  }
  /** Rounds a JS number to float32. */
  static of(value: number): Float32 {
    const view = new DataView(new ArrayBuffer(4));
    view.setFloat32(0, value, true);
    return new Float32(view.getUint32(0, true));
  }
  static fromBits(bits: number): Float32 {
    return new Float32(bits);
  }
  get value(): number {
    const view = new DataView(new ArrayBuffer(4));
    view.setUint32(0, this.bits, true);
    return view.getFloat32(0, true);
  }
}

/** An insertion-ordered object node. Keys are unique. */
export class DataObject {
  readonly #entries = new Map<string, DataNode>();

  constructor(entries: Iterable<readonly [string, DataNode]> = []) {
    for (const [key, value] of entries) {
      if (this.#entries.has(key)) throw new Error(`Duplicate key in DataObject: ${JSON.stringify(key)}`);
      this.#entries.set(key, value);
    }
  }

  get size(): number {
    return this.#entries.size;
  }
  has(key: string): boolean {
    return this.#entries.has(key);
  }
  get(key: string): DataNode | undefined {
    return this.#entries.get(key);
  }
  set(key: string, value: DataNode): this {
    this.#entries.set(key, value);
    return this;
  }
  keys(): IterableIterator<string> {
    return this.#entries.keys();
  }
  entries(): IterableIterator<[string, DataNode]> {
    return this.#entries.entries();
  }
}

export type DataNode =
  | null
  | boolean
  | string
  | Int32
  | UInt32
  | Float32
  | Uint8Array
  | DataNode[]
  | DataObject;

export const i32 = (value: number): Int32 => new Int32(value);
export const u32 = (value: number): UInt32 => new UInt32(value);
export const f32 = (value: number): Float32 => Float32.of(value);

const ARRAY_INDEX_LIKE = /^(0|[1-9][0-9]*)$/;

/**
 * Builds a DataObject from a record. Integer-like keys are refused because
 * JavaScript would silently reorder them ahead of the other keys.
 */
export function obj(record: Record<string, DataNode>): DataObject {
  for (const key of Object.keys(record)) {
    if (ARRAY_INDEX_LIKE.test(key)) {
      throw new Error(`obj(): key ${JSON.stringify(key)} would be reordered by JS; build a DataObject from entries instead`);
    }
  }
  return new DataObject(Object.entries(record));
}
