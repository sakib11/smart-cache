import { existsSync, mkdirSync } from "node:fs";
import { readFile, writeFile, unlink, readdir, rm, stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { StorageAdapter, FileStorageOptions } from "../types.js";
import { matchesPattern } from "../utils/key-generator.js";

interface FileEntry {
  value: string;
  expiresAt: number; // unix-ms, 0 = never
}

/**
 * Filesystem-backed storage adapter.
 *
 * Each cache key maps to a single JSON file on disk.  This is useful for
 * persistent local caching that survives process restarts without an
 * external service like Redis.
 */
export class FileStorage implements StorageAdapter {
  private readonly dir: string;
  private readonly ext: string;

  constructor(options: FileStorageOptions = {}) {
    this.dir = resolve(options.directory ?? ".smart-cache");
    this.ext = options.extension ?? ".cache.json";

    if (!existsSync(this.dir)) {
      mkdirSync(this.dir, { recursive: true });
    }
  }

  // ---- Helpers ------------------------------------------------------------

  /** Convert a cache key to a safe filename. */
  private filePath(key: string): string {
    // Replace characters that are unsafe in filenames.
    const safe = key.replace(/[^a-zA-Z0-9_\-.]/g, "_");
    return join(this.dir, `${safe}${this.ext}`);
  }

  /** Extract the logical cache key from a filename. */
  private keyFromFile(filename: string): string | null {
    if (!filename.endsWith(this.ext)) return null;
    return filename.slice(0, -this.ext.length);
  }

  /** Read and parse a file, returning `null` if missing or expired. */
  private async readEntry(key: string): Promise<FileEntry | null> {
    const path = this.filePath(key);
    try {
      const raw = await readFile(path, "utf-8");
      const entry = JSON.parse(raw) as FileEntry;

      if (entry.expiresAt > 0 && Date.now() > entry.expiresAt) {
        // Expired — clean up lazily.
        await unlink(path).catch(() => {});
        return null;
      }
      return entry;
    } catch {
      return null;
    }
  }

  // ---- StorageAdapter implementation --------------------------------------

  async get(key: string): Promise<string | null> {
    const entry = await this.readEntry(key);
    return entry?.value ?? null;
  }

  async set(key: string, value: string, ttl = 0): Promise<void> {
    const entry: FileEntry = {
      value,
      expiresAt: ttl > 0 ? Date.now() + ttl * 1000 : 0,
    };
    await writeFile(this.filePath(key), JSON.stringify(entry), "utf-8");
  }

  async delete(key: string): Promise<boolean> {
    try {
      await unlink(this.filePath(key));
      return true;
    } catch {
      return false;
    }
  }

  async has(key: string): Promise<boolean> {
    const entry = await this.readEntry(key);
    return entry !== null;
  }

  async keys(pattern?: string): Promise<string[]> {
    let files: string[];
    try {
      files = await readdir(this.dir);
    } catch {
      return [];
    }

    const result: string[] = [];
    for (const file of files) {
      const key = this.keyFromFile(file);
      if (key === null) continue;
      // Filter by pattern if supplied.
      if (pattern && !matchesPattern(key, pattern)) continue;
      // Verify the entry isn't expired (readEntry handles lazy cleanup).
      const entry = await this.readEntry(key);
      if (entry) result.push(key);
    }
    return result;
  }

  async clear(): Promise<void> {
    try {
      await rm(this.dir, { recursive: true, force: true });
      mkdirSync(this.dir, { recursive: true });
    } catch {
      // Ignore — directory may already be gone.
    }
  }

  async size(): Promise<number> {
    try {
      const files = await readdir(this.dir);
      let count = 0;
      for (const file of files) {
        const key = this.keyFromFile(file);
        if (key === null) continue;
        const entry = await this.readEntry(key);
        if (entry) count++;
      }
      return count;
    } catch {
      return 0;
    }
  }

  async disconnect(): Promise<void> {
    // No persistent connections to close.
  }

  /** Return filesystem stats about the cache directory. */
  async diskUsage(): Promise<{ files: number; bytes: number }> {
    let files = 0;
    let bytes = 0;
    try {
      const entries = await readdir(this.dir);
      for (const entry of entries) {
        if (!entry.endsWith(this.ext)) continue;
        const info = await stat(join(this.dir, entry));
        files++;
        bytes += info.size;
      }
    } catch {
      // Ignore.
    }
    return { files, bytes };
  }
}
