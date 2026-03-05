// ---------------------------------------------------------------------------
// Storage Adapter
// ---------------------------------------------------------------------------

/**
 * Interface every storage backend must implement.
 * All methods are async to support both local and remote stores uniformly.
 */
export interface StorageAdapter {
  /** Retrieve a raw string value by key. Returns `null` on miss. */
  get(key: string): Promise<string | null>;

  /** Store a raw string value. `ttl` is in **seconds** (0 = no expiry). */
  set(key: string, value: string, ttl?: number): Promise<void>;

  /** Delete a single key. Returns `true` if the key existed. */
  delete(key: string): Promise<boolean>;

  /** Check whether a key exists (and is not expired). */
  has(key: string): Promise<boolean>;

  /**
   * Return all keys matching a glob-style pattern.
   * Supports `*` and `?` wildcards.  If no pattern is given, return all keys.
   */
  keys(pattern?: string): Promise<string[]>;

  /** Remove **all** entries from this storage. */
  clear(): Promise<void>;

  /** Return the number of stored entries. */
  size(): Promise<number>;

  /** Optional cleanup hook (close connections, flush to disk, etc.). */
  disconnect?(): Promise<void>;
}

// ---------------------------------------------------------------------------
// Serializer
// ---------------------------------------------------------------------------

/** Pluggable serialization strategy. JSON is the default. */
export interface Serializer {
  serialize<T>(value: T): string;
  deserialize<T>(raw: string): T;
}

// ---------------------------------------------------------------------------
// Logger
// ---------------------------------------------------------------------------

export type LogLevel = "debug" | "info" | "warn" | "error" | "silent";

export interface Logger {
  debug(message: string, meta?: Record<string, unknown>): void;
  info(message: string, meta?: Record<string, unknown>): void;
  warn(message: string, meta?: Record<string, unknown>): void;
  error(message: string, meta?: Record<string, unknown>): void;
}

// ---------------------------------------------------------------------------
// Cache events / hooks
// ---------------------------------------------------------------------------

export interface CacheEventMap {
  hit: { key: string; latencyMs: number };
  miss: { key: string };
  set: { key: string; ttl?: number };
  delete: { key: string };
  stale: { key: string };
  error: { key: string; error: unknown };
  evict: { key: string; reason: "lru" | "expired" | "manual" };
}

export type CacheEventName = keyof CacheEventMap;
export type CacheEventHandler<E extends CacheEventName> = (
  payload: CacheEventMap[E],
) => void;

// ---------------------------------------------------------------------------
// Cache statistics
// ---------------------------------------------------------------------------

export interface CacheStats {
  /** Total cache hits since creation / last reset. */
  hits: number;
  /** Total cache misses since creation / last reset. */
  misses: number;
  /** hits / (hits + misses).  `0` when no lookups have been made. */
  hitRate: number;
  /** Total number of entries currently stored. */
  entries: number;
  /** Number of stale-while-revalidate background refreshes triggered. */
  staleHits: number;
  /** Number of errors caught (storage failures, etc.). */
  errors: number;
}

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------

export interface SmartCacheConfig {
  /** Storage backend. Defaults to in-memory. */
  storage?: StorageAdapter;

  /** Default TTL in **seconds** for all entries. 0 = no expiry. */
  defaultTTL?: number;

  /**
   * Global stale-while-revalidate window in **seconds**.
   * When an entry is older than `ttl` but younger than `ttl + swr`, it is
   * returned immediately and refreshed in the background.
   * Set to `0` to disable (default).
   */
  staleWhileRevalidate?: number;

  /** Key prefix applied to every cache key (useful for namespacing). */
  prefix?: string;

  /** Custom serializer. Defaults to JSON. */
  serializer?: Serializer;

  /** Logging level. `"silent"` disables all output (default). */
  logLevel?: LogLevel;

  /** Provide your own logger instance instead of the built-in one. */
  logger?: Logger;

  /**
   * When `true`, storage errors are swallowed and the original function is
   * called as a fallback. When `false`, errors are re-thrown.
   * Defaults to `true` (resilient / non-blocking mode).
   */
  gracefulDegradation?: boolean;

  /** Event hooks. */
  onHit?: CacheEventHandler<"hit">;
  onMiss?: CacheEventHandler<"miss">;
  onSet?: CacheEventHandler<"set">;
  onDelete?: CacheEventHandler<"delete">;
  onStale?: CacheEventHandler<"stale">;
  onError?: CacheEventHandler<"error">;
  onEvict?: CacheEventHandler<"evict">;
}

// ---------------------------------------------------------------------------
// Per-operation options (override globals)
// ---------------------------------------------------------------------------

export interface WrapOptions<TArgs extends unknown[] = unknown[]> {
  /** TTL in seconds for this specific wrapped function. */
  ttl?: number;

  /** SWR window in seconds for this specific wrapped function. */
  staleWhileRevalidate?: number;

  /**
   * Custom key generator.  Receives the same arguments as the wrapped
   * function and must return a string cache key.
   */
  key?: (...args: TArgs) => string;

  /** Optional human-readable name used in logs and stats. */
  name?: string;
}

export interface SetOptions {
  /** TTL in seconds for this specific entry. */
  ttl?: number;
}

// ---------------------------------------------------------------------------
// Internal cache entry envelope
// ---------------------------------------------------------------------------

export interface CacheEntry<T = unknown> {
  /** The cached value. */
  value: T;
  /** Unix-ms timestamp when the entry was stored. */
  createdAt: number;
  /** TTL in seconds that was applied. */
  ttl: number;
  /** SWR window in seconds that was applied. */
  swr: number;
}

// ---------------------------------------------------------------------------
// Memory storage options
// ---------------------------------------------------------------------------

export interface MemoryStorageOptions {
  /**
   * Maximum number of entries. When exceeded the least-recently-used entry
   * is evicted.  `0` = unlimited (default).
   */
  maxEntries?: number;

  /** Interval in ms for the background expiration sweep. Default 60 000. */
  cleanupIntervalMs?: number;
}

// ---------------------------------------------------------------------------
// Redis storage options
// ---------------------------------------------------------------------------

export interface RedisStorageOptions {
  /** ioredis connection options or an existing ioredis instance. */
  host?: string;
  port?: number;
  password?: string;
  db?: number;
  keyPrefix?: string;
  /** Pass an existing ioredis client to reuse a connection. */
  client?: unknown; // typed as `unknown` to avoid hard dep; cast internally
  /** Connection URL (alternative to host/port). */
  url?: string;
}

// ---------------------------------------------------------------------------
// File storage options
// ---------------------------------------------------------------------------

export interface FileStorageOptions {
  /** Directory where cache files are stored.  Defaults to `.smart-cache`. */
  directory?: string;

  /** File extension for cache files.  Defaults to `.cache.json`. */
  extension?: string;
}
