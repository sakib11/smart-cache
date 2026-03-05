import { describe, it, expect, vi, beforeEach } from "vitest";
import { RedisStorage } from "../../src/storage/RedisStorage.js";

/**
 * These tests use a mock ioredis client so they run without a real Redis
 * server.  Integration tests against a live Redis should be in a separate
 * suite gated behind a `REDIS_URL` env-var check.
 */

function createMockRedis() {
  const store = new Map<string, { value: string; expiresAt: number }>();

  return {
    get: vi.fn(async (key: string) => {
      const entry = store.get(key);
      if (!entry) return null;
      if (entry.expiresAt > 0 && Date.now() > entry.expiresAt) {
        store.delete(key);
        return null;
      }
      return entry.value;
    }),
    set: vi.fn(async (key: string, value: string, ...args: unknown[]) => {
      let expiresAt = 0;
      if (args[0] === "EX" && typeof args[1] === "number") {
        expiresAt = Date.now() + (args[1] as number) * 1000;
      }
      store.set(key, { value, expiresAt });
      return "OK";
    }),
    del: vi.fn(async (...keys: string[]) => {
      let count = 0;
      for (const k of keys) {
        if (store.delete(k)) count++;
      }
      return count;
    }),
    exists: vi.fn(async (...keys: string[]) => {
      return keys.filter((k) => store.has(k)).length;
    }),
    keys: vi.fn(async (pattern: string) => {
      const regex = new RegExp(
        "^" + pattern.replace(/\*/g, ".*").replace(/\?/g, ".") + "$",
      );
      return Array.from(store.keys()).filter((k) => regex.test(k));
    }),
    flushdb: vi.fn(async () => {
      store.clear();
      return "OK";
    }),
    dbsize: vi.fn(async () => store.size),
    quit: vi.fn(async () => "OK"),
    _store: store,
  };
}

describe("RedisStorage", () => {
  let mock: ReturnType<typeof createMockRedis>;
  let storage: RedisStorage;

  beforeEach(() => {
    mock = createMockRedis();
    storage = new RedisStorage({ client: mock });
  });

  it("should return null for a missing key", async () => {
    expect(await storage.get("nope")).toBeNull();
  });

  it("should store and retrieve a value", async () => {
    await storage.set("k1", "hello");
    expect(await storage.get("k1")).toBe("hello");
  });

  it("should store with TTL", async () => {
    await storage.set("k1", "val", 60);
    expect(mock.set).toHaveBeenCalledWith("k1", "val", "EX", 60);
  });

  it("should delete a key", async () => {
    await storage.set("k1", "val");
    expect(await storage.delete("k1")).toBe(true);
    expect(await storage.get("k1")).toBeNull();
  });

  it("should check existence", async () => {
    expect(await storage.has("k1")).toBe(false);
    await storage.set("k1", "val");
    expect(await storage.has("k1")).toBe(true);
  });

  it("should return keys matching a pattern", async () => {
    await storage.set("user:1", "a");
    await storage.set("user:2", "b");
    await storage.set("post:1", "c");
    const keys = (await storage.keys("user:*")).sort();
    expect(keys).toEqual(["user:1", "user:2"]);
  });

  it("should clear all entries", async () => {
    await storage.set("a", "1");
    await storage.set("b", "2");
    await storage.clear();
    expect(mock.flushdb).toHaveBeenCalled();
  });

  it("should return correct size", async () => {
    await storage.set("a", "1");
    await storage.set("b", "2");
    expect(await storage.size()).toBe(2);
  });

  // -- Key prefix -----------------------------------------------------------

  it("should prefix keys when keyPrefix is set", async () => {
    const prefixed = new RedisStorage({ client: mock, keyPrefix: "app:" });
    await prefixed.set("k1", "val");
    expect(mock.set).toHaveBeenCalledWith("app:k1", "val");
    expect(await prefixed.get("k1")).toBe("val");
  });

  it("should only clear prefixed keys when keyPrefix is set", async () => {
    // Add an entry without prefix
    mock._store.set("other:key", { value: "keep", expiresAt: 0 });

    const prefixed = new RedisStorage({ client: mock, keyPrefix: "app:" });
    await prefixed.set("k1", "val");
    await prefixed.clear();

    // "other:key" should still exist
    expect(mock._store.has("other:key")).toBe(true);
  });
});
