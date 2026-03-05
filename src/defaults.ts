import type { SmartCacheConfig } from "./types.js";

/**
 * Sensible default configuration.
 *
 * - In-memory storage (no external dependencies)
 * - 5-minute TTL
 * - No stale-while-revalidate
 * - JSON serialization
 * - Silent logging (no output)
 * - Graceful degradation enabled
 */
export const DEFAULT_CONFIG: Required<
  Pick<
    SmartCacheConfig,
    | "defaultTTL"
    | "staleWhileRevalidate"
    | "prefix"
    | "logLevel"
    | "gracefulDegradation"
  >
> = {
  defaultTTL: 300, // 5 minutes
  staleWhileRevalidate: 0, // disabled
  prefix: "",
  logLevel: "silent",
  gracefulDegradation: true,
};
