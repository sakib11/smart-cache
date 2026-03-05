import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { rm } from "node:fs/promises";
import { FileStorage } from "../../src/storage/FileStorage.js";

const TEST_DIR = ".smart-cache-test";

describe("FileStorage", () => {
  let storage: FileStorage;

  beforeEach(async () => {
    // Clean up from any previous run.
    await rm(TEST_DIR, { recursive: true, force: true }).catch(() => {});
    storage = new FileStorage({ directory: TEST_DIR });
  });

  afterEach(async () => {
    await storage.disconnect();
    await rm(TEST_DIR, { recursive: true, force: true }).catch(() => {});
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
    await storage.set("k1", "val");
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
    await storage.set("user-1", "a");
    await storage.set("user-2", "b");
    await storage.set("post-1", "c");
    const keys = (await storage.keys()).sort();
    expect(keys).toEqual(["post-1", "user-1", "user-2"]);
  });

  it("should filter keys by glob pattern", async () => {
    await storage.set("user-1", "a");
    await storage.set("user-2", "b");
    await storage.set("post-1", "c");
    const keys = (await storage.keys("user*")).sort();
    expect(keys).toEqual(["user-1", "user-2"]);
  });

  // -- TTL ------------------------------------------------------------------

  it("should expire entries after TTL", async () => {
    vi.useFakeTimers();
    try {
      await storage.set("k1", "val", 1);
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

  // -- diskUsage ------------------------------------------------------------

  it("should return disk usage stats", async () => {
    await storage.set("a", "some data");
    const usage = await storage.diskUsage();
    expect(usage.files).toBe(1);
    expect(usage.bytes).toBeGreaterThan(0);
  });
});
