/**
 * Base class for all smart-cache errors.
 */
export class SmartCacheError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "SmartCacheError";
  }
}

/**
 * Thrown when a storage adapter operation fails.
 */
export class StorageError extends SmartCacheError {
  public readonly key: string;
  public readonly operation: string;

  constructor(operation: string, key: string, cause?: unknown) {
    super(`Storage ${operation} failed for key "${key}"`, { cause });
    this.name = "StorageError";
    this.operation = operation;
    this.key = key;
  }
}

/**
 * Thrown when serialization or deserialization fails.
 */
export class SerializationError extends SmartCacheError {
  constructor(action: "serialize" | "deserialize", cause?: unknown) {
    super(`Failed to ${action} cache value`, { cause });
    this.name = "SerializationError";
  }
}

/**
 * Thrown when configuration is invalid.
 */
export class ConfigurationError extends SmartCacheError {
  constructor(message: string) {
    super(message);
    this.name = "ConfigurationError";
  }
}
