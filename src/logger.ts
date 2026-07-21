type Level = "debug" | "info" | "warn" | "error";

const LEVEL_ORDER: Record<Level, number> = { debug: 0, info: 1, warn: 2, error: 3 };

export interface LogEvent {
  level: Level;
  msg: string;
  [key: string]: unknown;
}

/**
 * Structured JSON-lines logger. Every line is a self-contained JSON object so a single
 * company/run can be grepped out of a log file without replaying the whole batch.
 */
export class Logger {
  private minLevel: Level;
  private context: Record<string, unknown>;

  constructor(minLevel: Level = "info", context: Record<string, unknown> = {}) {
    this.minLevel = minLevel;
    this.context = context;
  }

  child(context: Record<string, unknown>): Logger {
    return new Logger(this.minLevel, { ...this.context, ...context });
  }

  private emit(level: Level, msg: string, fields: Record<string, unknown>) {
    if (LEVEL_ORDER[level] < LEVEL_ORDER[this.minLevel]) return;
    const line = {
      ts: new Date().toISOString(),
      level,
      msg,
      ...this.context,
      ...fields,
    };
    const out = level === "error" || level === "warn" ? console.error : console.log;
    out(JSON.stringify(line));
  }

  debug(msg: string, fields: Record<string, unknown> = {}) {
    this.emit("debug", msg, fields);
  }
  info(msg: string, fields: Record<string, unknown> = {}) {
    this.emit("info", msg, fields);
  }
  warn(msg: string, fields: Record<string, unknown> = {}) {
    this.emit("warn", msg, fields);
  }
  error(msg: string, fields: Record<string, unknown> = {}) {
    this.emit("error", msg, fields);
  }
}
