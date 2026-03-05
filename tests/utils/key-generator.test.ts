import { describe, it, expect } from "vitest";
import {
  generateCacheKey,
  buildKey,
  matchesPattern,
} from "../../src/utils/key-generator.js";

describe("generateCacheKey", () => {
  it("should include the function name", () => {
    const key = generateCacheKey("getUser", []);
    expect(key).toBe("getUser");
  });

  it("should include serialized args", () => {
    const key = generateCacheKey("getUser", ["42"]);
    expect(key).toBe('getUser:["42"]');
  });

  it("should produce deterministic keys regardless of object key order", () => {
    const key1 = generateCacheKey("fn", [{ b: 2, a: 1 }]);
    const key2 = generateCacheKey("fn", [{ a: 1, b: 2 }]);
    expect(key1).toBe(key2);
  });

  it("should include prefix when provided", () => {
    const key = generateCacheKey("fn", ["arg"], "myapp");
    expect(key.startsWith("myapp:")).toBe(true);
  });

  it("should use 'anonymous' when function name is empty", () => {
    const key = generateCacheKey("", [1]);
    expect(key.startsWith("anonymous:")).toBe(true);
  });
});

describe("buildKey", () => {
  it("should join prefix and key", () => {
    expect(buildKey("app", "users:42")).toBe("app:users:42");
  });

  it("should return just the key when prefix is empty", () => {
    expect(buildKey("", "users:42")).toBe("users:42");
  });
});

describe("matchesPattern", () => {
  it("should match exact strings", () => {
    expect(matchesPattern("foo", "foo")).toBe(true);
    expect(matchesPattern("foo", "bar")).toBe(false);
  });

  it("should support * wildcard", () => {
    expect(matchesPattern("user:123", "user:*")).toBe(true);
    expect(matchesPattern("post:123", "user:*")).toBe(false);
  });

  it("should support ? wildcard", () => {
    expect(matchesPattern("user:1", "user:?")).toBe(true);
    expect(matchesPattern("user:12", "user:?")).toBe(false);
  });

  it("should escape regex special characters", () => {
    expect(matchesPattern("a.b", "a.b")).toBe(true);
    expect(matchesPattern("axb", "a.b")).toBe(false); // . is literal
  });
});
