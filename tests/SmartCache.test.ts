import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { SmartCache } from "../src/SmartCache.js";
import { MemoryStorage } from "../src/storage/MemoryStorage.js";

describe("SmartCache", () => {
  let cache: SmartCache;

  beforeEach(() => {
    cache = new SmartCache({
      defaultTTL: 60,
      prefix: "test",
    });
  });

  afterEach(async () => {
    await cache.disconnect();
  });

  // =========================================================================
  // Manual get / set / delete
  // =========================================================================

  describe("manual operations", () => {
    it("should return undefined for a missing key", async () => {
      expect(await cache.get("nope")).toBeUndefined();
    });

    it("should set and get a value", async () => {
      await cache.set("k1", { name: "Alice" });
      expect(await cache.get("k1")).toEqual({ name: "Alice" });
    });

    it("should delete a key", async () => {
      await cache.set("k1", "val");
      expect(await cache.delete("k1")).toBe(true);
      expect(await cache.get("k1")).toBeUndefined();
    });

    it("should report has() correctly", async () => {
      expect(await cache.has("k1")).toBe(false);
      await cache.set("k1", "v");
      expect(await cache.has("k1")).toBe(true);
    });

    it("should return size", async () => {
      await cache.set("a", 1);
      await cache.set("b", 2);
      expect(await cache.size()).toBe(2);
    });

    it("should clear all entries", async () => {
      await cache.set("a", 1);
      await cache.set("b", 2);
      await cache.clear();
      expect(await cache.size()).toBe(0);
    });

    it("should list keys", async () => {
      await cache.set("x", 1);
      await cache.set("y", 2);
      const keys = await cache.keys();
      expect(keys.length).toBe(2);
    });
  });

  // =========================================================================
  // Invalidation
  // =========================================================================

  describe("invalidation", () => {
    it("should invalidate keys by pattern", async () => {
      await cache.set("user:1", "a");
      await cache.set("user:2", "b");
      await cache.set("post:1", "c");
      const deleted = await cache.invalidate("user:*");
      expect(deleted).toBe(2);
      expect(await cache.get("post:1")).toBe("c");
    });
  });

  // =========================================================================
  // Batch operations
  // =========================================================================

  describe("batch operations", () => {
    it("should getMany keys", async () => {
      await cache.set("a", 1);
      await cache.set("b", 2);
      const result = await cache.getMany<number>(["a", "b", "c"]);
      expect(result.get("a")).toBe(1);
      expect(result.get("b")).toBe(2);
      expect(result.get("c")).toBeUndefined();
    });

    it("should setMany key-value pairs", async () => {
      await cache.setMany([
        { key: "x", value: 10 },
        { key: "y", value: 20 },
      ]);
      expect(await cache.get("x")).toBe(10);
      expect(await cache.get("y")).toBe(20);
    });

    it("should deleteMany keys", async () => {
      await cache.set("a", 1);
      await cache.set("b", 2);
      await cache.set("c", 3);
      const count = await cache.deleteMany(["a", "c"]);
      expect(count).toBe(2);
      expect(await cache.get("b")).toBe(2);
    });
  });

  // =========================================================================
  // wrap()
  // =========================================================================

  describe("wrap()", () => {
    it("should cache the result of an async function", async () => {
      const fn = vi.fn(async (id: string) => ({ id, name: "User " + id }));
      const cached = cache.wrap(fn, { key: (id) => `user:${id}` });

      const r1 = await cached("42");
      const r2 = await cached("42");

      expect(r1).toEqual({ id: "42", name: "User 42" });
      expect(r2).toEqual(r1);
      expect(fn).toHaveBeenCalledTimes(1); // only called once
    });

    it("should differentiate by arguments", async () => {
      const fn = vi.fn(async (n: number) => n * 2);
      const cached = cache.wrap(fn, { name: "double" });

      expect(await cached(5)).toBe(10);
      expect(await cached(7)).toBe(14);
      expect(fn).toHaveBeenCalledTimes(2);

      // Repeated call — should be cached
      expect(await cached(5)).toBe(10);
      expect(fn).toHaveBeenCalledTimes(2);
    });

    it("should not cache errors", async () => {
      let calls = 0;
      const fn = async () => {
        calls++;
        throw new Error("fail");
      };
      const cached = cache.wrap(fn, { name: "failing" });

      await expect(cached()).rejects.toThrow("fail");
      await expect(cached()).rejects.toThrow("fail");
      expect(calls).toBe(2); // retried — error was not cached
    });

    it("should deduplicate concurrent calls for the same key", async () => {
      let calls = 0;
      const fn = async (id: string) => {
        calls++;
        await new Promise((r) => setTimeout(r, 50));
        return `result-${id}`;
      };
      const cached = cache.wrap(fn, { key: (id) => `dedup:${id}` });

      const [r1, r2, r3] = await Promise.all([
        cached("1"),
        cached("1"),
        cached("1"),
      ]);

      expect(r1).toBe("result-1");
      expect(r2).toBe("result-1");
      expect(r3).toBe("result-1");
      expect(calls).toBe(1); // only one actual call
    });

    it("should respect per-wrap TTL", async () => {
      vi.useFakeTimers();
      try {
        const fn = vi.fn(async () => "value");
        const cached = cache.wrap(fn, { ttl: 1, name: "short-ttl" });

        await cached();
        expect(fn).toHaveBeenCalledTimes(1);

        // Still cached
        await cached();
        expect(fn).toHaveBeenCalledTimes(1);

        // TTL expired (advance past ttl + default swr window stored in storage)
        vi.advanceTimersByTime(1100);
        await cached();
        expect(fn).toHaveBeenCalledTimes(2);
      } finally {
        vi.useRealTimers();
      }
    });
  });

  // =========================================================================
  // Stale-while-revalidate
  // =========================================================================

  describe("stale-while-revalidate", () => {
    it("should return stale data and refresh in background", async () => {
      vi.useFakeTimers();
      try {
        let counter = 0;
        const fn = vi.fn(async () => {
          counter++;
          return `v${counter}`;
        });

        const swr = new SmartCache({
          defaultTTL: 1,
          staleWhileRevalidate: 5,
          prefix: "swr",
        });

        const cached = swr.wrap(fn, { name: "swr-fn" });

        // First call — miss
        const r1 = await cached();
        expect(r1).toBe("v1");
        expect(fn).toHaveBeenCalledTimes(1);

        // Move past TTL but within SWR window
        vi.advanceTimersByTime(1500);

        // Should return stale "v1" immediately
        const r2 = await cached();
        expect(r2).toBe("v1");

        // Let the background refresh complete.  The refresh is a chain of
        // microtasks (fn resolves → serialize → storage.set), so we flush
        // the microtask queue by chaining several awaits.
        for (let i = 0; i < 10; i++) {
          await Promise.resolve();
        }

        expect(fn).toHaveBeenCalledTimes(2);

        // Next call should get the refreshed value
        const r3 = await cached();
        expect(r3).toBe("v2");

        await swr.disconnect();
      } finally {
        vi.useRealTimers();
      }
    });
  });

  // =========================================================================
  // Statistics
  // =========================================================================

  describe("statistics", () => {
    it("should track hits and misses", async () => {
      await cache.get("miss1");
      await cache.set("k1", "v");
      await cache.get("k1");
      await cache.get("k1");
      await cache.get("miss2");

      const stats = cache.getStats();
      expect(stats.hits).toBe(2);
      expect(stats.misses).toBe(2);
      expect(stats.hitRate).toBe(0.5);
    });

    it("should reset stats", async () => {
      await cache.get("miss");
      cache.resetStats();
      const stats = cache.getStats();
      expect(stats.hits).toBe(0);
      expect(stats.misses).toBe(0);
    });

    it("should return entry count via getStatsAsync", async () => {
      await cache.set("a", 1);
      await cache.set("b", 2);
      const stats = await cache.getStatsAsync();
      expect(stats.entries).toBe(2);
    });
  });

  // =========================================================================
  // Events
  // =========================================================================

  describe("events", () => {
    it("should fire onHit and onMiss events", async () => {
      const hits: string[] = [];
      const misses: string[] = [];

      cache.on("hit", ({ key }) => hits.push(key));
      cache.on("miss", ({ key }) => misses.push(key));

      await cache.set("k1", "v");
      await cache.get("k1");
      await cache.get("nope");

      expect(hits.length).toBe(1);
      expect(misses.length).toBe(1);
    });

    it("should fire onSet and onDelete events", async () => {
      const sets: string[] = [];
      const deletes: string[] = [];

      cache.on("set", ({ key }) => sets.push(key));
      cache.on("delete", ({ key }) => deletes.push(key));

      await cache.set("k1", "v");
      await cache.delete("k1");

      expect(sets.length).toBe(1);
      expect(deletes.length).toBe(1);
    });

    it("should support off() to remove listeners", async () => {
      const calls: string[] = [];
      const handler = ({ key }: { key: string }) => calls.push(key);

      cache.on("miss", handler);
      await cache.get("a");
      cache.off("miss", handler);
      await cache.get("b");

      expect(calls).toEqual(["test:a"]);
    });
  });

  // =========================================================================
  // Graceful degradation
  // =========================================================================

  describe("graceful degradation", () => {
    it("should fallback when storage fails and graceful=true", async () => {
      const failingStorage = new MemoryStorage();
      // Sabotage the get method
      vi.spyOn(failingStorage, "get").mockRejectedValue(new Error("boom"));

      const gc = new SmartCache({
        storage: failingStorage,
        gracefulDegradation: true,
      });

      // get() should return undefined instead of throwing
      expect(await gc.get("key")).toBeUndefined();
      await gc.disconnect();
    });

    it("should throw when storage fails and graceful=false", async () => {
      const failingStorage = new MemoryStorage();
      vi.spyOn(failingStorage, "get").mockRejectedValue(new Error("boom"));

      const gc = new SmartCache({
        storage: failingStorage,
        gracefulDegradation: false,
      });

      await expect(gc.get("key")).rejects.toThrow();
      await gc.disconnect();
    });
  });

  // =========================================================================
  // Custom storage adapter
  // =========================================================================

  describe("custom storage adapter", () => {
    it("should work with any object implementing StorageAdapter", async () => {
      const data = new Map<string, string>();
      const custom = {
        get: async (k: string) => data.get(k) ?? null,
        set: async (k: string, v: string) => { data.set(k, v); },
        delete: async (k: string) => data.delete(k),
        has: async (k: string) => data.has(k),
        keys: async () => Array.from(data.keys()),
        clear: async () => { data.clear(); },
        size: async () => data.size,
      };

      const c = new SmartCache({ storage: custom, prefix: "" });
      await c.set("hello", "world");
      expect(await c.get("hello")).toBe("world");
      await c.disconnect();
    });
  });
});
