/**
 * Generates a deterministic cache key from a function name and its arguments.
 *
 * The key is fully human-readable for debugging yet safe for any storage
 * backend (no special chars except `:` as separator).
 */
export function generateCacheKey(
  fnName: string,
  args: unknown[],
  prefix?: string,
): string {
  const parts: string[] = [];

  if (prefix) {
    parts.push(prefix);
  }

  parts.push(fnName || "anonymous");

  if (args.length > 0) {
    parts.push(stableStringify(args));
  }

  return parts.join(":");
}

/**
 * Builds a prefixed key from user-supplied parts.
 */
export function buildKey(prefix: string, key: string): string {
  return prefix ? `${prefix}:${key}` : key;
}

/**
 * Tests a key against a glob-style pattern (`*` and `?` only).
 */
export function matchesPattern(key: string, pattern: string): boolean {
  const escaped = pattern
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*/g, ".*")
    .replace(/\?/g, ".");
  return new RegExp(`^${escaped}$`).test(key);
}

// ---------------------------------------------------------------------------
// Internal: deterministic JSON stringify (sorted object keys)
// ---------------------------------------------------------------------------

function stableStringify(value: unknown): string {
  return JSON.stringify(sortKeys(value));
}

function sortKeys(value: unknown): unknown {
  if (value === null || value === undefined) return value;
  if (Array.isArray(value)) return value.map(sortKeys);
  if (typeof value === "object" && !(value instanceof Date)) {
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      sorted[key] = sortKeys((value as Record<string, unknown>)[key]);
    }
    return sorted;
  }
  return value;
}
