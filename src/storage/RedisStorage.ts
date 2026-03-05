import type { StorageAdapter, RedisStorageOptions } from "../types.js";
import { ConfigurationError } from "../errors.js";

/**
 * Minimal subset of the ioredis API we actually use.
 * Avoids a hard compile-time dependency on ioredis types.
 */
interface RedisLike {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ...args: unknown[]): Promise<unknown>;
  del(...keys: string[]): Promise<number>;
  exists(...keys: string[]): Promise<number>;
  keys(pattern: string): Promise<string[]>;
  flushdb(): Promise<string>;
  dbsize(): Promise<number>;
  quit(): Promise<string>;
}

/**
 * Redis-backed storage adapter using `ioredis`.
 *
 * `ioredis` is a **peer dependency** — it is only required at runtime when
 * this adapter is actually instantiated.
 */
export class RedisStorage implements StorageAdapter {
  private client: RedisLike;
  private readonly keyPrefix: string;
  private ownsClient: boolean;

  constructor(options: RedisStorageOptions = {}) {
    this.keyPrefix = options.keyPrefix ?? "";

    if (options.client) {
      // Reuse an existing ioredis instance.
      this.client = options.client as RedisLike;
      this.ownsClient = false;
    } else {
      // Dynamically import ioredis so the package stays zero-dep for
      // consumers who only use in-memory or file storage.
      let Redis: new (...args: unknown[]) => RedisLike;
      try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const mod = require("ioredis") as
          | { default: new (...a: unknown[]) => RedisLike }
          | (new (...a: unknown[]) => RedisLike);
        Redis =
          typeof mod === "function"
            ? mod
            : (mod as { default: new (...a: unknown[]) => RedisLike }).default;
      } catch {
        throw new ConfigurationError(
          'RedisStorage requires the "ioredis" package. Install it with: npm install ioredis',
        );
      }

      if (options.url) {
        this.client = new Redis(options.url);
      } else {
        this.client = new Redis({
          host: options.host ?? "127.0.0.1",
          port: options.port ?? 6379,
          password: options.password,
          db: options.db ?? 0,
        } as unknown);
      }
      this.ownsClient = true;
    }
  }

  // ---- Helpers ------------------------------------------------------------

  private prefixed(key: string): string {
    return this.keyPrefix ? `${this.keyPrefix}${key}` : key;
  }

  private unprefixed(key: string): string {
    return this.keyPrefix && key.startsWith(this.keyPrefix)
      ? key.slice(this.keyPrefix.length)
      : key;
  }

  // ---- StorageAdapter implementation --------------------------------------

  async get(key: string): Promise<string | null> {
    return this.client.get(this.prefixed(key));
  }

  async set(key: string, value: string, ttl = 0): Promise<void> {
    if (ttl > 0) {
      await this.client.set(this.prefixed(key), value, "EX", ttl);
    } else {
      await this.client.set(this.prefixed(key), value);
    }
  }

  async delete(key: string): Promise<boolean> {
    const count = await this.client.del(this.prefixed(key));
    return count > 0;
  }

  async has(key: string): Promise<boolean> {
    const count = await this.client.exists(this.prefixed(key));
    return count > 0;
  }

  async keys(pattern?: string): Promise<string[]> {
    const redisPattern = this.prefixed(pattern ?? "*");
    const rawKeys = await this.client.keys(redisPattern);
    return rawKeys.map((k) => this.unprefixed(k));
  }

  async clear(): Promise<void> {
    if (this.keyPrefix) {
      // Only delete keys with our prefix to avoid nuking the whole DB.
      const matchingKeys = await this.client.keys(`${this.keyPrefix}*`);
      if (matchingKeys.length > 0) {
        await this.client.del(...matchingKeys);
      }
    } else {
      await this.client.flushdb();
    }
  }

  async size(): Promise<number> {
    if (this.keyPrefix) {
      const matchingKeys = await this.client.keys(`${this.keyPrefix}*`);
      return matchingKeys.length;
    }
    return this.client.dbsize();
  }

  async disconnect(): Promise<void> {
    if (this.ownsClient) {
      await this.client.quit();
    }
  }
}
