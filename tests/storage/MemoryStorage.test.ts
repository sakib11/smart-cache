import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { MemoryStorage } from "../../src/storage/MemoryStorage.js";

describe("MemoryStorage", () => {
  let storage: MemoryStorage;

  beforeEach(() => {
    storage = new MemoryStorage({ cleanupIntervalMs: 0 }); // no background sweep
  });

  afterEach(async () => {
    await storage.disconnect();
  });

  // -- Basic CRUD -----------------------------------------------------------

  it("should return null for a missing key", async () => {
    expect(await storage.get("nope")).toBeNull();
  });

  it("should store and retrieve a value", async () => {
    await storage.set("k1", "hello");
    expect(await storage.get("k1")).toBe("hello");
  });

  it("should overwrite an existing value", async () => {
    await storage.set("k1", "a");
    await storage.set("k1", "b");
    expect(await storage.get("k1")).toBe("b");
  });

  it("should delete a key and return true", async () => {
    await storage.set("k1", "a");
    expect(await storage.delete("k1")).toBe(true);
    expect(await storage.get("k1")).toBeNull();
  });

  it("should return false when deleting a non-existent key", async () => {
    expect(await storage.delete("nope")).toBe(false);
  });

  it("should report has() correctly", async () => {
    expect(await storage.has("k1")).toBe(false);
    await storage.set("k1", "v");
    expect(await storage.has("k1")).toBe(true);
  });

  it("should clear all entries", async () => {
    await storage.set("a", "1");
    await storage.set("b", "2");
    await storage.clear();
    expect(await storage.size()).toBe(0);
  });

  it("should return correct size", async () => {
    expect(await storage.size()).toBe(0);
    await storage.set("a", "1");
    await storage.set("b", "2");
    expect(await storage.size()).toBe(2);
  });

  // -- Keys with pattern ----------------------------------------------------

  it("should return all keys when no pattern is given", async () => {
    await storage.set("user:1", "a");
    await storage.set("user:2", "b");
    await storage.set("post:1", "c");
    const keys = await storage.keys();
    expect(keys.sort()).toEqual(["post:1", "user:1", "user:2"]);
  });

  it("should filter keys by glob pattern", async () => {
    await storage.set("user:1", "a");
    await storage.set("user:2", "b");
    await storage.set("post:1", "c");
    const keys = await storage.keys("user:*");
    expect(keys.sort()).toEqual(["user:1", "user:2"]);
  });

  // -- TTL ------------------------------------------------------------------

  it("should expire entries after TTL", async () => {
    vi.useFakeTimers();
    try {
      await storage.set("k1", "val", 1); // 1-second TTL
      expect(await storage.get("k1")).toBe("val");

      vi.advanceTimersByTime(1100);
      expect(await storage.get("k1")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("should not expire entries with ttl=0", async () => {
    vi.useFakeTimers();
    try {
      await storage.set("k1", "forever", 0);
      vi.advanceTimersByTime(999_999);
      expect(await storage.get("k1")).toBe("forever");
    } finally {
      vi.useRealTimers();
    }
  });

  // -- LRU eviction ---------------------------------------------------------

  it("should evict least-recently-used entry when maxEntries is reached", async () => {
    const lru = new MemoryStorage({ maxEntries: 2, cleanupIntervalMs: 0 });
    await lru.set("a", "1");
    await lru.set("b", "2");
    await lru.set("c", "3"); // "a" should be evicted

    expect(await lru.get("a")).toBeNull();
    expect(await lru.get("b")).toBe("2");
    expect(await lru.get("c")).toBe("3");
    await lru.disconnect();
  });

  it("should refresh LRU position on get()", async () => {
    const lru = new MemoryStorage({ maxEntries: 2, cleanupIntervalMs: 0 });
    await lru.set("a", "1");
    await lru.set("b", "2");

    // Access "a" to make it recently used
    await lru.get("a");

    // Insert "c" — "b" should be evicted (it's now least-recently-used)
    await lru.set("c", "3");

    expect(await lru.get("a")).toBe("1");
    expect(await lru.get("b")).toBeNull();
    expect(await lru.get("c")).toBe("3");
    await lru.disconnect();
  });

  it("should call onEvict callback when evicting", async () => {
    const lru = new MemoryStorage({ maxEntries: 1, cleanupIntervalMs: 0 });
    const evictions: Array<{ key: string; reason: string }> = [];
    lru.onEvict = (key, reason) => evictions.push({ key, reason });

    await lru.set("a", "1");
    await lru.set("b", "2"); // "a" should be evicted

    expect(evictions).toEqual([{ key: "a", reason: "lru" }]);
    await lru.disconnect();
  });
});
