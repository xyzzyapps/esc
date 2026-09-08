/**
 * Shared logger for the esc compiler.
 *
 * The compiler logs profusely: every phase (lex, parse, lower, emit)
 * emits traces so that a failing transpilation can be debugged purely
 * from the log. Use the `--verbose` flag (or ESC_VERBOSE=1) to raise
 * the log level from `info` to `debug`.
 */
import { consola, createConsola } from "consola";

export type LogLevel = "info" | "debug";

let logger = consola.withTag("esc");

/** Re-create the logger with a level; used by the CLI and tests. */
export function configureLogger(level: LogLevel): void {
  logger = createConsola({ level: level === "debug" ? 4 : 3 }).withTag("esc");
}

/** Internal: escape hatch for tests that need to capture output. */
export function setLogger(l: typeof consola): void {
  logger = l;
}

export const log = {
  /** Phase entry, e.g. "lexing corpus/demo.esc" */
  phase(msg: string): void {
    logger.info(msg);
  },
  /** Detailed trace (tokens, IR nodes, emission steps). */
  trace(msg: string): void {
    logger.debug(msg);
  },
  /** Recoverable condition worth surfacing. */
  warn(msg: string): void {
    logger.warn(msg);
  },
  /** Unrecoverable compiler error. */
  error(msg: string): void {
    logger.error(msg);
  },
  /** Final result summary. */
  success(msg: string): void {
    logger.success(msg);
  },
};
