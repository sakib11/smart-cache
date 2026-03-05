import { describe, it, expect } from "vitest";
import { jsonSerializer } from "../../src/utils/serializer.js";

describe("jsonSerializer", () => {
  it("should round-trip primitives", () => {
    for (const val of [42, "hello", true, null]) {
      const raw = jsonSerializer.serialize(val);
      expect(jsonSerializer.deserialize(raw)).toEqual(val);
    }
  });

  it("should round-trip plain objects and arrays", () => {
    const obj = { a: 1, b: [2, 3], c: { nested: true } };
    const raw = jsonSerializer.serialize(obj);
    expect(jsonSerializer.deserialize(raw)).toEqual(obj);
  });

  it("should round-trip Date objects", () => {
    const date = new Date("2025-01-15T12:00:00Z");
    const raw = jsonSerializer.serialize(date);
    const result = jsonSerializer.deserialize<Date>(raw);
    expect(result).toBeInstanceOf(Date);
    expect(result.toISOString()).toBe(date.toISOString());
  });

  it("should round-trip Map objects", () => {
    const map = new Map([
      ["a", 1],
      ["b", 2],
    ]);
    const raw = jsonSerializer.serialize(map);
    const result = jsonSerializer.deserialize<Map<string, number>>(raw);
    expect(result).toBeInstanceOf(Map);
    expect(result.get("a")).toBe(1);
    expect(result.get("b")).toBe(2);
  });

  it("should round-trip Set objects", () => {
    const set = new Set([1, 2, 3]);
    const raw = jsonSerializer.serialize(set);
    const result = jsonSerializer.deserialize<Set<number>>(raw);
    expect(result).toBeInstanceOf(Set);
    expect(result.has(1)).toBe(true);
    expect(result.size).toBe(3);
  });

  it("should round-trip RegExp objects", () => {
    const regex = /foo.*bar/gi;
    const raw = jsonSerializer.serialize(regex);
    const result = jsonSerializer.deserialize<RegExp>(raw);
    expect(result).toBeInstanceOf(RegExp);
    expect(result.source).toBe("foo.*bar");
    expect(result.flags).toBe("gi");
  });

  it("should round-trip BigInt", () => {
    const big = BigInt("12345678901234567890");
    const raw = jsonSerializer.serialize(big);
    const result = jsonSerializer.deserialize<bigint>(raw);
    expect(result).toBe(big);
  });

  it("should round-trip Error objects", () => {
    const err = new TypeError("bad input");
    const raw = jsonSerializer.serialize(err);
    const result = jsonSerializer.deserialize<Error>(raw);
    expect(result).toBeInstanceOf(Error);
    expect(result.message).toBe("bad input");
    expect(result.name).toBe("TypeError");
  });

  it("should round-trip Uint8Array", () => {
    const arr = new Uint8Array([1, 2, 3, 4]);
    const raw = jsonSerializer.serialize(arr);
    const result = jsonSerializer.deserialize<Uint8Array>(raw);
    expect(result).toBeInstanceOf(Uint8Array);
    expect(Array.from(result)).toEqual([1, 2, 3, 4]);
  });

  it("should handle nested special types", () => {
    const obj = {
      date: new Date("2025-06-01"),
      items: new Set([1, 2]),
      meta: new Map([["key", "val"]]),
    };
    const raw = jsonSerializer.serialize(obj);
    const result = jsonSerializer.deserialize<typeof obj>(raw);
    expect(result.date).toBeInstanceOf(Date);
    expect(result.items).toBeInstanceOf(Set);
    expect(result.meta).toBeInstanceOf(Map);
  });
});
