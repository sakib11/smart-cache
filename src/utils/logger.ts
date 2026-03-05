import type { Logger, LogLevel } from "../types.js";

const LEVEL_PRIORITY: Record<LogLevel, number> = {
  debug: 0,
  info: 1,
  warn: 2,
  error: 3,
  silent: 4,
};

/**
 * Lightweight built-in logger that writes to `console`.
 * Respects the configured `logLevel` — messages below the threshold are
 * silently dropped.
 */
export function createLogger(level: LogLevel = "silent"): Logger {
  const threshold = LEVEL_PRIORITY[level];

  function shouldLog(msgLevel: LogLevel): boolean {
    return LEVEL_PRIORITY[msgLevel] >= threshold;
  }

  function formatMeta(meta?: Record<string, unknown>): string {
    if (!meta || Object.keys(meta).length === 0) return "";
    return " " + JSON.stringify(meta);
  }

  return {
    debug(message: string, meta?: Record<string, unknown>) {
      if (shouldLog("debug")) {
        console.debug(`[smart-cache:debug] ${message}${formatMeta(meta)}`);
      }
    },
    info(message: string, meta?: Record<string, unknown>) {
      if (shouldLog("info")) {
        console.info(`[smart-cache:info] ${message}${formatMeta(meta)}`);
      }
    },
    warn(message: string, meta?: Record<string, unknown>) {
      if (shouldLog("warn")) {
        console.warn(`[smart-cache:warn] ${message}${formatMeta(meta)}`);
      }
    },
    error(message: string, meta?: Record<string, unknown>) {
      if (shouldLog("error")) {
        console.error(`[smart-cache:error] ${message}${formatMeta(meta)}`);
      }
    },
  };
}
