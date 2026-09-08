/**
 * Compiler diagnostics: source positions, error formatting with snippets.
 *
 * Every diagnostic carries a 1-based line/column pair and, when possible,
 * a source-line snippet with a caret pointing at the offending token.
 * Lexing, parsing, and emission all report through this module so error
 * output is uniform.
 */
import { log } from "./logger.js";

export interface SourcePos {
  /** 1-based line number. */
  line: number;
  /** 1-based column number. */
  column: number;
}

/** Construct a source position. */
export function pos(line: number, column: number): SourcePos {
  return { line, column };
}

export class CompileError extends Error {
  readonly pos: SourcePos;
  readonly sourceLine: string | undefined;

  constructor(message: string, pos: SourcePos, sourceLine?: string) {
    super(`${pos.line}:${pos.column} ${message}`);
    this.name = "CompileError";
    this.pos = pos;
    this.sourceLine = sourceLine;
  }

  /** Format with the caret snippet, e.g.
   *    3:5  unknown word 'flurb'
   *      put flurb into x
   *          ^
   */
  format(): string {
    const head = `error ${this.message}`;
    if (this.sourceLine === undefined) return head;
    const pad = " ".repeat(String(this.pos.line).length + 1);
    const caret = `${" ".repeat(this.pos.column - 1)}^`;
    return [head, `${pad}${this.sourceLine.trim()}`, `${pad}${caret}`].join("\n");
  }
}

/** Report a diagnostic through the logger (for warnings) or throw (errors). */
export function warnAt(message: string, pos: SourcePos, sourceLine?: string): void {
  log.warn(new CompileError(message, pos, sourceLine).format());
}
