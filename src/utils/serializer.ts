import type { Serializer } from "../types.js";
import { SerializationError } from "../errors.js";

/**
 * Default JSON serializer.
 *
 * Handles `Date`, `undefined`, `BigInt`, `Map`, `Set`, `RegExp`, `Error`,
 * and typed arrays by wrapping them in a `{ __type, value }` envelope so
 * they survive a round-trip through JSON.
 *
 * Because `JSON.stringify` calls `toJSON()` on Date objects *before* passing
 * them to a replacer, we pre-walk the value tree with `prepare()` to wrap
 * special types in envelopes *before* stringify.
 */
export const jsonSerializer: Serializer = {
  serialize<T>(value: T): string {
    try {
      return JSON.stringify(prepare(value));
    } catch (err) {
      throw new SerializationError("serialize", err);
    }
  },

  deserialize<T>(raw: string): T {
    try {
      return JSON.parse(raw, reviver) as T;
    } catch (err) {
      throw new SerializationError("deserialize", err);
    }
  },
};

// ---- internal helpers -----------------------------------------------------

interface TypedEnvelope {
  __type: string;
  value: unknown;
}

function isTypedEnvelope(v: unknown): v is TypedEnvelope {
  return (
    typeof v === "object" &&
    v !== null &&
    "__type" in v &&
    "value" in v &&
    typeof (v as TypedEnvelope).__type === "string"
  );
}

/**
 * Recursively walk a value tree and replace special types with envelopes
 * *before* `JSON.stringify` so that `.toJSON()` doesn't erase them.
 */
function prepare(value: unknown): unknown {
  if (value === null || value === undefined) return value;

  if (value instanceof Date) {
    return { __type: "Date", value: value.toISOString() };
  }
  if (value instanceof RegExp) {
    return { __type: "RegExp", value: value.toString() };
  }
  if (value instanceof Map) {
    return {
      __type: "Map",
      value: Array.from(value.entries()).map(([k, v]) => [prepare(k), prepare(v)]),
    };
  }
  if (value instanceof Set) {
    return { __type: "Set", value: Array.from(value).map(prepare) };
  }
  if (value instanceof Error) {
    return {
      __type: "Error",
      value: { message: value.message, name: value.name, stack: value.stack },
    };
  }
  if (typeof value === "bigint") {
    return { __type: "BigInt", value: value.toString() };
  }
  if (ArrayBuffer.isView(value) && !(value instanceof DataView)) {
    return {
      __type: value.constructor.name,
      value: Array.from(value as Uint8Array),
    };
  }
  if (Array.isArray(value)) {
    return value.map(prepare);
  }
  if (typeof value === "object") {
    const result: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      result[k] = prepare(v);
    }
    return result;
  }
  return value;
}

function reviver(_key: string, value: unknown): unknown {
  if (!isTypedEnvelope(value)) return value;

  switch (value.__type) {
    case "Date":
      return new Date(value.value as string);
    case "RegExp": {
      const parts = (value.value as string).match(/^\/(.*)\/([gimsuy]*)$/);
      return parts ? new RegExp(parts[1]!, parts[2]) : value;
    }
    case "Map":
      return new Map(value.value as Array<[unknown, unknown]>);
    case "Set":
      return new Set(value.value as unknown[]);
    case "Error": {
      const e = value.value as {
        message: string;
        name: string;
        stack?: string;
      };
      const err = new Error(e.message);
      err.name = e.name;
      if (e.stack) err.stack = e.stack;
      return err;
    }
    case "BigInt":
      return BigInt(value.value as string);
    case "Uint8Array":
      return new Uint8Array(value.value as number[]);
    case "Int8Array":
      return new Int8Array(value.value as number[]);
    case "Uint16Array":
      return new Uint16Array(value.value as number[]);
    case "Int16Array":
      return new Int16Array(value.value as number[]);
    case "Uint32Array":
      return new Uint32Array(value.value as number[]);
    case "Int32Array":
      return new Int32Array(value.value as number[]);
    case "Float32Array":
      return new Float32Array(value.value as number[]);
    case "Float64Array":
      return new Float64Array(value.value as number[]);
    default:
      return value;
  }
}
