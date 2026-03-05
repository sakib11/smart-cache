import type { StorageAdapter, MemoryStorageOptions } from "../types.js";
import { matchesPattern } from "../utils/key-generator.js";

interface MemoryEntry {
  value: string;
  expiresAt: number; // unix-ms, 0 = never
}

/**
 * In-memory storage with LRU eviction and background TTL cleanup.
 *
 * Entries are stored in a `Map` whose iteration order reflects insertion /
 * access order (most-recently-used last). When `maxEntries` is reached the
 * **first** entry (least-recently-used) is evicted.
 */
export class MemoryStorage implements StorageAdapter {
  private readonly store = new Map<string, MemoryEntry>();
  private readonly maxEntries: number;
  private cleanupTimer: ReturnType<typeof setInterval> | null = null;

  /** Optional callback invoked when a key is evicted (used by SmartCache for stats). */
  public onEvict?: (key: string, reason: "lru" | "expired") => void;

  constructor(options: MemoryStorageOptions = {}) {
    this.maxEntries = options.maxEntries ?? 0;

    const interval = options.cleanupIntervalMs ?? 60_000;
    if (interval > 0) {
      this.cleanupTimer = setInterval(() => this.evictExpired(), interval);
      // Allow the Node.js process to exit even if the timer is still active.
      if (this.cleanupTimer && typeof this.cleanupTimer === "object" && "unref" in this.cleanupTimer) {
        this.cleanupTimer.unref();
      }
    }
  }

  // ---- StorageAdapter implementation --------------------------------------

  async get(key: string): Promise<string | null> {
    const entry = this.store.get(key);
    if (!entry) return null;

    if (this.isExpired(entry)) {
      this.store.delete(key);
      this.onEvict?.(key, "expired");
      return null;
    }

    // Refresh LRU position: delete + re-insert moves the key to the end.
    this.store.delete(key);
    this.store.set(key, entry);

    return entry.value;
  }

  async set(key: string, value: string, ttl = 0): Promise<void> {
    // If the key already exists, delete first to refresh LRU position.
    if (this.store.has(key)) {
      this.store.delete(key);
    }

    // Evict LRU entries if we're at capacity.
    if (this.maxEntries > 0) {
      while (this.store.size >= this.maxEntries) {
        const oldest = this.store.keys().next().value;
        if (oldest !== undefined) {
          this.store.delete(oldest);
          this.onEvict?.(oldest, "lru");
        }
      }
    }

    const expiresAt = ttl > 0 ? Date.now() + ttl * 1000 : 0;
    this.store.set(key, { value, expiresAt });
  }

  async delete(key: string): Promise<boolean> {
    return this.store.delete(key);
  }

  async has(key: string): Promise<boolean> {
    const entry = this.store.get(key);
    if (!entry) return false;
    if (this.isExpired(entry)) {
      this.store.delete(key);
      this.onEvict?.(key, "expired");
      return false;
    }
    return true;
  }

  async keys(pattern?: string): Promise<string[]> {
    const result: string[] = [];
    for (const [key, entry] of this.store) {
      if (this.isExpired(entry)) {
        this.store.delete(key);
        this.onEvict?.(key, "expired");
        continue;
      }
      if (!pattern || matchesPattern(key, pattern)) {
        result.push(key);
      }
    }
    return result;
  }

  async clear(): Promise<void> {
    this.store.clear();
  }

  async size(): Promise<number> {
    // Lazily clean expired entries so the count is accurate.
    this.evictExpired();
    return this.store.size;
  }

  async disconnect(): Promise<void> {
    if (this.cleanupTimer) {
      clearInterval(this.cleanupTimer);
      this.cleanupTimer = null;
    }
    this.store.clear();
  }

  // ---- Internal -----------------------------------------------------------

  /**
   * Returns the raw entry including metadata.
   * Used internally by SmartCache for stale-while-revalidate checks.
   */
  getRawEntry(key: string): MemoryEntry | undefined {
    return this.store.get(key);
  }

  private isExpired(entry: MemoryEntry): boolean {
    return entry.expiresAt > 0 && Date.now() > entry.expiresAt;
  }

  private evictExpired(): void {
    for (const [key, entry] of this.store) {
      if (this.isExpired(entry)) {
        this.store.delete(key);
        this.onEvict?.(key, "expired");
      }
    }
  }
}
