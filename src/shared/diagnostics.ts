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
    // The displayed line is left-trimmed, so shift the caret by the removed
    // indentation (tabs rendered as one column, matching the trimmed view).
    const line = this.sourceLine.replace(/\t/g, " ").trimEnd();
    const shown = line.trimStart();
    const indent = line.length - shown.length;
    const caretCol = Math.max(0, this.pos.column - 1 - indent);
    const caret = `${" ".repeat(caretCol)}^`;
    return [head, `${pad}${shown}`, `${pad}${caret}`].join("\n");
  }
}

/** Report a diagnostic through the logger (for warnings) or throw (errors). */
export function warnAt(message: string, pos: SourcePos, sourceLine?: string): void {
  log.warn(new CompileError(message, pos, sourceLine).format());
}

/**
 * Nearest candidate to `word` by edit distance, for "did you mean" hints.
 * Returns undefined when nothing is close enough to be a useful suggestion.
 */
export function suggestWord(word: string, candidates: Iterable<string>): string | undefined {
  const lower = word.toLowerCase();
  let best: string | undefined;
  let bestDist = Math.max(2, Math.floor(lower.length / 2)) + 1;
  for (const c of candidates) {
    const d = editDistance(lower, c);
    if (d < bestDist) {
      bestDist = d;
      best = c;
    }
  }
  return best;
}

/** Levenshtein distance (two-row dynamic programming). */
function editDistance(a: string, b: string): number {
  if (a === b) return 0;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(
        prev[j]! + 1,
        cur[j - 1]! + 1,
        prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    }
    prev = cur;
  }
  return prev[b.length]!;
}
