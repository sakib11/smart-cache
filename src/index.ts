// ---------------------------------------------------------------------------
// @sakib11/smart-cache — public API
// ---------------------------------------------------------------------------

// Core
export { SmartCache } from "./SmartCache.js";

// Storage adapters
export { MemoryStorage } from "./storage/MemoryStorage.js";
export { RedisStorage } from "./storage/RedisStorage.js";
export { FileStorage } from "./storage/FileStorage.js";

// Utilities
export { jsonSerializer } from "./utils/serializer.js";
export { generateCacheKey, buildKey, matchesPattern } from "./utils/key-generator.js";
export { createLogger } from "./utils/logger.js";

// Defaults
export { DEFAULT_CONFIG } from "./defaults.js";

// Errors
export {
  SmartCacheError,
  StorageError,
  SerializationError,
  ConfigurationError,
} from "./errors.js";

// Types
export type {
  StorageAdapter,
  Serializer,
  Logger,
  LogLevel,
  CacheEventMap,
  CacheEventName,
  CacheEventHandler,
  CacheStats,
  SmartCacheConfig,
  WrapOptions,
  SetOptions,
  CacheEntry,
  MemoryStorageOptions,
  RedisStorageOptions,
  FileStorageOptions,
} from "./types.js";
