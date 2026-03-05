import type {
  StorageAdapter,
  SmartCacheConfig,
  CacheEntry,
  CacheStats,
  CacheEventName,
  CacheEventHandler,
  CacheEventMap,
  SetOptions,
  WrapOptions,
  Serializer,
  Logger,
} from "./types.js";
import { DEFAULT_CONFIG } from "./defaults.js";
import { StorageError } from "./errors.js";
import { MemoryStorage } from "./storage/MemoryStorage.js";
import { jsonSerializer } from "./utils/serializer.js";
import { generateCacheKey, buildKey } from "./utils/key-generator.js";
import { createLogger } from "./utils/logger.js";

/**
 * SmartCache — the main entry point.
 *
 * Wraps any async function so its return values are transparently cached.
 * Supports multiple pluggable storage backends, stale-while-revalidate,
 * statistics, event hooks, batch operations, and more.
 */
export class SmartCache {
  // -- Config ---------------------------------------------------------------
  private readonly storage: StorageAdapter;
  private readonly serializer: Serializer;
  private readonly logger: Logger;
  private readonly prefix: string;
  private readonly defaultTTL: number;
  private readonly defaultSWR: number;
  private readonly graceful: boolean;

  // -- Stats ----------------------------------------------------------------
  private _hits = 0;
  private _misses = 0;
  private _staleHits = 0;
  private _errors = 0;

  // -- Events ---------------------------------------------------------------
  private readonly listeners = new Map<
    CacheEventName,
    Set<CacheEventHandler<CacheEventName>>
  >();

  // -- In-flight dedup ------------------------------------------------------
  private readonly pending = new Map<string, Promise<unknown>>();

  // -- SWR background refresh tracking (separate from dedup) ----------------
  private readonly refreshing = new Set<string>();

  constructor(config: SmartCacheConfig = {}) {
    this.defaultTTL = config.defaultTTL ?? DEFAULT_CONFIG.defaultTTL;
    this.defaultSWR =
      config.staleWhileRevalidate ?? DEFAULT_CONFIG.staleWhileRevalidate;
    this.prefix = config.prefix ?? DEFAULT_CONFIG.prefix;
    this.graceful =
      config.gracefulDegradation ?? DEFAULT_CONFIG.gracefulDegradation;
    this.serializer = config.serializer ?? jsonSerializer;
    this.logger =
      config.logger ??
      createLogger(config.logLevel ?? DEFAULT_CONFIG.logLevel);

    // Storage — default to in-memory.
    this.storage = config.storage ?? new MemoryStorage();

    // Wire up the MemoryStorage evict callback so we can emit events.
    if (this.storage instanceof MemoryStorage) {
      this.storage.onEvict = (key, reason) => {
        this.emit("evict", { key, reason });
      };
    }

    // Register inline event hooks from config.
    if (config.onHit) this.on("hit", config.onHit);
    if (config.onMiss) this.on("miss", config.onMiss);
    if (config.onSet) this.on("set", config.onSet);
    if (config.onDelete) this.on("delete", config.onDelete);
    if (config.onStale) this.on("stale", config.onStale);
    if (config.onError) this.on("error", config.onError);
    if (config.onEvict) this.on("evict", config.onEvict);
  }

  // =========================================================================
  // Public API — manual get / set / delete / has / keys / clear
  // =========================================================================

  /**
   * Retrieve a cached value by key.
   *
   * Returns `undefined` on a miss (not `null`) so callers can cache literal
   * `null` values without ambiguity.
   */
  async get<T = unknown>(key: string): Promise<T | undefined> {
    const fullKey = buildKey(this.prefix, key);
    const start = Date.now();

    try {
      const raw = await this.storage.get(fullKey);
      if (raw === null) {
        this._misses++;
        this.logger.debug("MISS", { key: fullKey });
        this.emit("miss", { key: fullKey });
        return undefined;
      }

      const envelope = this.serializer.deserialize<CacheEntry<T>>(raw);
      this._hits++;
      this.logger.debug("HIT", { key: fullKey, latencyMs: Date.now() - start });
      this.emit("hit", { key: fullKey, latencyMs: Date.now() - start });
      return envelope.value;
    } catch (err) {
      return this.handleError<T | undefined>("get", fullKey, err, undefined);
    }
  }

  /**
   * Store a value manually.
   */
  async set<T = unknown>(
    key: string,
    value: T,
    options?: SetOptions,
  ): Promise<void> {
    const fullKey = buildKey(this.prefix, key);
    const ttl = options?.ttl ?? this.defaultTTL;

    try {
      const envelope: CacheEntry<T> = {
        value,
        createdAt: Date.now(),
        ttl,
        swr: this.defaultSWR,
      };
      const serialized = this.serializer.serialize(envelope);
      await this.storage.set(fullKey, serialized, this.effectiveTTL(ttl));
      this.logger.debug("SET", { key: fullKey, ttl });
      this.emit("set", { key: fullKey, ttl });
    } catch (err) {
      this.handleError("set", fullKey, err, undefined);
    }
  }

  /**
   * Delete a single key.  Returns `true` if the key existed.
   */
  async delete(key: string): Promise<boolean> {
    const fullKey = buildKey(this.prefix, key);
    try {
      const existed = await this.storage.delete(fullKey);
      if (existed) {
        this.logger.debug("DELETE", { key: fullKey });
        this.emit("delete", { key: fullKey });
      }
      return existed;
    } catch (err) {
      return this.handleError("delete", fullKey, err, false);
    }
  }

  /**
   * Check whether a key exists (and is not expired).
   */
  async has(key: string): Promise<boolean> {
    const fullKey = buildKey(this.prefix, key);
    try {
      return await this.storage.has(fullKey);
    } catch (err) {
      return this.handleError("has", fullKey, err, false);
    }
  }

  /**
   * Delete all keys matching a glob pattern.
   *
   * ```ts
   * await cache.invalidate("user:*");
   * ```
   */
  async invalidate(pattern: string): Promise<number> {
    const fullPattern = buildKey(this.prefix, pattern);
    try {
      const keys = await this.storage.keys(fullPattern);
      let deleted = 0;
      for (const key of keys) {
        const ok = await this.storage.delete(key);
        if (ok) {
          deleted++;
          this.emit("delete", { key });
        }
      }
      this.logger.info("INVALIDATE", { pattern: fullPattern, deleted });
      return deleted;
    } catch (err) {
      return this.handleError("invalidate", fullPattern, err, 0);
    }
  }

  /**
   * List all keys (optionally filtered by glob pattern).
   */
  async keys(pattern?: string): Promise<string[]> {
    const fullPattern = pattern ? buildKey(this.prefix, pattern) : undefined;
    try {
      return await this.storage.keys(fullPattern);
    } catch (err) {
      return this.handleError("keys", fullPattern ?? "*", err, []);
    }
  }

  /**
   * Remove all entries from the cache.
   */
  async clear(): Promise<void> {
    try {
      await this.storage.clear();
      this.logger.info("CLEAR");
    } catch (err) {
      this.handleError("clear", "*", err, undefined);
    }
  }

  /**
   * Return the number of entries currently stored.
   */
  async size(): Promise<number> {
    try {
      return await this.storage.size();
    } catch (err) {
      return this.handleError("size", "*", err, 0);
    }
  }

  // =========================================================================
  // Batch operations
  // =========================================================================

  /**
   * Retrieve multiple keys at once.
   */
  async getMany<T = unknown>(keys: string[]): Promise<Map<string, T | undefined>> {
    const result = new Map<string, T | undefined>();
    // Parallelize all gets.
    const entries = await Promise.all(keys.map((k) => this.get<T>(k).then((v) => [k, v] as const)));
    for (const [k, v] of entries) {
      result.set(k, v);
    }
    return result;
  }

  /**
   * Store multiple key-value pairs at once.
   */
  async setMany<T = unknown>(
    entries: Array<{ key: string; value: T; ttl?: number }>,
  ): Promise<void> {
    await Promise.all(
      entries.map((e) => this.set(e.key, e.value, { ttl: e.ttl })),
    );
  }

  /**
   * Delete multiple keys at once.  Returns the number of keys deleted.
   */
  async deleteMany(keys: string[]): Promise<number> {
    const results = await Promise.all(keys.map((k) => this.delete(k)));
    return results.filter(Boolean).length;
  }

  // =========================================================================
  // wrap()  — the star of the show
  // =========================================================================

  /**
   * Wrap an async function so its return value is automatically cached.
   *
   * ```ts
   * const getUser = cache.wrap(
   *   async (id: string) => db.users.findById(id),
   *   { ttl: 60, key: (id) => `user:${id}` },
   * );
   *
   * const user = await getUser("42"); // cache miss → calls db
   * const user = await getUser("42"); // cache hit  → instant
   * ```
   */
  wrap<TArgs extends unknown[], TReturn>(
    fn: (...args: TArgs) => Promise<TReturn>,
    options?: WrapOptions<TArgs>,
  ): (...args: TArgs) => Promise<TReturn> {
    const ttl = options?.ttl ?? this.defaultTTL;
    const swr = options?.staleWhileRevalidate ?? this.defaultSWR;
    const fnName = options?.name ?? (fn.name || "anonymous");

    // `wrapped` is intentionally NOT async — this ensures the dedup check
    // and `pending.set()` happen synchronously in the same microtask, so
    // concurrent calls (e.g. via Promise.all) see each other immediately.
    const wrapped = (...args: TArgs): Promise<TReturn> => {
      // -- Build cache key --------------------------------------------------
      const rawKey = options?.key
        ? options.key(...args)
        : generateCacheKey(fnName, args);
      const fullKey = buildKey(this.prefix, rawKey);

      // -- Deduplicate concurrent calls for the same key --------------------
      const inflight = this.pending.get(fullKey);
      if (inflight) {
        this.logger.debug("DEDUP", { key: fullKey });
        return inflight as Promise<TReturn>;
      }

      // Register the work promise synchronously so subsequent calls see it.
      const promise = this.resolveWrapped(fn, args, fullKey, ttl, swr);
      this.pending.set(fullKey, promise);

      // Clean up once resolved (success or failure).
      const cleanup = promise.finally(() => {
        this.pending.delete(fullKey);
      });

      return cleanup;
    };

    // Preserve the function name for debugging.
    Object.defineProperty(wrapped, "name", { value: `cached(${fnName})` });
    return wrapped;
  }

  /**
   * Internal async worker for `wrap()`.  Separated so the outer `wrapped`
   * function can remain synchronous for correct dedup behaviour.
   */
  private async resolveWrapped<TArgs extends unknown[], TReturn>(
    fn: (...args: TArgs) => Promise<TReturn>,
    args: TArgs,
    fullKey: string,
    ttl: number,
    swr: number,
  ): Promise<TReturn> {
    // -- Try cache ----------------------------------------------------------
    const start = Date.now();
    try {
      const raw = await this.storage.get(fullKey);

      if (raw !== null) {
        const envelope = this.serializer.deserialize<CacheEntry<TReturn>>(raw);
        const age = (Date.now() - envelope.createdAt) / 1000;

        // Fresh hit
        if (age <= envelope.ttl || envelope.ttl === 0) {
          this._hits++;
          this.logger.debug("HIT", { key: fullKey, latencyMs: Date.now() - start });
          this.emit("hit", { key: fullKey, latencyMs: Date.now() - start });
          return envelope.value;
        }

        // Stale-while-revalidate window
        if (swr > 0 && age <= envelope.ttl + swr) {
          this._staleHits++;
          this.logger.debug("STALE-HIT", { key: fullKey });
          this.emit("stale", { key: fullKey });

          // Fire-and-forget background refresh
          this.refreshInBackground(fn, args, fullKey, ttl, swr);

          return envelope.value;
        }

        // Past SWR window — treat as miss, fall through.
      }
    } catch (err) {
      // Storage read failed — if graceful, fall through to the function.
      if (!this.graceful) throw new StorageError("get", fullKey, err);
      this._errors++;
      this.logger.error("Storage read failed, falling through", {
        key: fullKey,
        error: String(err),
      });
      this.emit("error", { key: fullKey, error: err });
    }

    // -- Cache miss — call the function -------------------------------------
    this._misses++;
    this.logger.debug("MISS", { key: fullKey });
    this.emit("miss", { key: fullKey });

    const result = await fn(...args);

    // Store the result
    try {
      const envelope: CacheEntry<TReturn> = {
        value: result,
        createdAt: Date.now(),
        ttl,
        swr,
      };
      const serialized = this.serializer.serialize(envelope);
      await this.storage.set(fullKey, serialized, this.effectiveTTL(ttl, swr));
      this.emit("set", { key: fullKey, ttl });
    } catch (err) {
      // Storage write failed — still return the computed result.
      if (!this.graceful) throw new StorageError("set", fullKey, err);
      this._errors++;
      this.logger.error("Storage write failed", {
        key: fullKey,
        error: String(err),
      });
      this.emit("error", { key: fullKey, error: err });
    }

    return result;
  }

  // =========================================================================
  // Statistics
  // =========================================================================

  /**
   * Return a snapshot of cache statistics.
   */
  getStats(): CacheStats {
    const total = this._hits + this._misses;
    return {
      hits: this._hits,
      misses: this._misses,
      hitRate: total === 0 ? 0 : this._hits / total,
      entries: 0, // will be filled async — use getStatsAsync() for accuracy
      staleHits: this._staleHits,
      errors: this._errors,
    };
  }

  /**
   * Like `getStats()` but also queries the storage for the current entry
   * count (async operation).
   */
  async getStatsAsync(): Promise<CacheStats> {
    const stats = this.getStats();
    try {
      stats.entries = await this.storage.size();
    } catch {
      // Ignore — entries stays 0.
    }
    return stats;
  }

  /**
   * Reset all counters to zero.
   */
  resetStats(): void {
    this._hits = 0;
    this._misses = 0;
    this._staleHits = 0;
    this._errors = 0;
  }

  // =========================================================================
  // Events
  // =========================================================================

  /**
   * Register an event listener.
   */
  on<E extends CacheEventName>(
    event: E,
    handler: CacheEventHandler<E>,
  ): this {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set();
      this.listeners.set(event, set);
    }
    set.add(handler as CacheEventHandler<CacheEventName>);
    return this;
  }

  /**
   * Remove an event listener.
   */
  off<E extends CacheEventName>(
    event: E,
    handler: CacheEventHandler<E>,
  ): this {
    this.listeners.get(event)?.delete(handler as CacheEventHandler<CacheEventName>);
    return this;
  }

  // =========================================================================
  // Lifecycle
  // =========================================================================

  /**
   * Gracefully shut down the cache (stop timers, close connections).
   */
  async disconnect(): Promise<void> {
    if (this.storage.disconnect) {
      await this.storage.disconnect();
    }
  }

  /**
   * Return the underlying storage adapter (useful for advanced usage).
   */
  getStorage(): StorageAdapter {
    return this.storage;
  }

  // =========================================================================
  // Internals
  // =========================================================================

  /**
   * The actual TTL passed to the storage backend.
   * When SWR is enabled we extend the storage TTL so the entry remains
   * readable during the revalidation window.
   */
  private effectiveTTL(ttl: number, swr?: number): number {
    if (ttl === 0) return 0;
    return ttl + (swr ?? this.defaultSWR);
  }

  /**
   * Fire-and-forget background refresh for stale-while-revalidate.
   */
  private refreshInBackground<TArgs extends unknown[], TReturn>(
    fn: (...args: TArgs) => Promise<TReturn>,
    args: TArgs,
    fullKey: string,
    ttl: number,
    swr: number,
  ): void {
    // Avoid duplicate background refreshes (uses a separate set so it
    // doesn't conflict with the dedup map used by wrap()).
    if (this.refreshing.has(fullKey)) return;
    this.refreshing.add(fullKey);

    fn(...args)
      .then(async (result) => {
        const envelope: CacheEntry<TReturn> = {
          value: result,
          createdAt: Date.now(),
          ttl,
          swr,
        };
        const serialized = this.serializer.serialize(envelope);
        await this.storage.set(fullKey, serialized, this.effectiveTTL(ttl, swr));
        this.logger.debug("SWR-REFRESH", { key: fullKey });
        this.emit("set", { key: fullKey, ttl });
      })
      .catch((err) => {
        this._errors++;
        this.logger.error("SWR background refresh failed", {
          key: fullKey,
          error: String(err),
        });
        this.emit("error", { key: fullKey, error: err });
      })
      .finally(() => {
        this.refreshing.delete(fullKey);
      });
  }

  /**
   * Centralised error handler. When graceful degradation is on, logs the
   * error and returns the fallback value. Otherwise re-throws.
   */
  private handleError<T>(
    operation: string,
    key: string,
    err: unknown,
    fallback: T,
  ): T {
    this._errors++;
    this.emit("error", { key, error: err });
    this.logger.error(`Storage ${operation} failed`, {
      key,
      error: String(err),
    });

    if (this.graceful) return fallback;
    throw new StorageError(operation, key, err);
  }

  /**
   * Emit an event to all registered listeners.
   */
  private emit<E extends CacheEventName>(
    event: E,
    payload: CacheEventMap[E],
  ): void {
    const handlers = this.listeners.get(event);
    if (!handlers) return;
    for (const handler of handlers) {
      try {
        (handler as CacheEventHandler<E>)(payload);
      } catch {
        // Never let a listener error break cache operations.
      }
    }
  }
}
