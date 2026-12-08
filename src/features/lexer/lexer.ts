/**
 * esc lexer: turns source text into tokens (MATRIX-CORE.md §1).
 *
 * - Keywords are case-INSENSITIVE; identifiers are case-sensitive.
 * - Comments: `--`/`#` to end of line, `(* ... *)` block.
 * - String escapes: \n \t \\ \" (no interpolation in v1).
 * - Newlines are significant (statement separators) and become NL tokens;
 *   a trailing `\` merges the next line (line continuation).
 */
import { CompileError, type SourcePos, pos } from "../../shared/diagnostics.js";
import { log } from "../../shared/logger.js";

export type TokenKind =
  | "Ident"
  | "Keyword"
  | "IntLit"
  | "RealLit"
  | "StrLit"
  | "Punct"
  | "NL"
  | "EOF";

export interface Token {
  kind: TokenKind;
  /** For Keyword: the canonical lowercase form. For Ident: verbatim. */
  text: string;
  pos: SourcePos;
  /** End position (exclusive) for caret spans. */
  end: SourcePos;
}

/** Case-insensitive reserved words (MATRIX-CORE.md §8). */
export const KEYWORDS: ReadonlySet<string> = new Set([
  "put",
  "into",
  "after",
  "before",
  "add",
  "subtract",
  "multiply",
  "divide",
  "if",
  "then",
  "else",
  "end",
  "repeat",
  "while",
  "until",
  "forever",
  "times",
  "with",
  "in",
  "by",
  "exit",
  "next",
  "local",
  "global",
  "return",
  "on",
  "ask",
  "answer",
  "to",
  "from",
  "and",
  "or",
  "not",
  "mod",
  "div",
  "as",
  "of",
  "record",
  "make",
  "contains",
  "starts",
  "ends",
  "true",
  "false",
  "missing",
  "is",
  "equals",
  "at",
  "least",
  "most",
  "the",
  "power",
  "than",
  "less",
  "greater",
  "returns",
  "equal",
  "integer",
  "real",
  "boolean",
  "string",
  "band",
  "bor",
  "bxor",
  "bnot",
  "list",
  "dictionary",
  "optional",
]);

/** Multi-character punctuation, longest first (greedy match). */
const PUNCT: readonly string[] = [
  "<<",
  ">>",
  "<=",
  ">=",
  "==",
  "!=",
  "(",
  ")",
  "[",
  "]",
  "{",
  "}",
  ",",
  ":",
  ";",
  "=",
  "<",
  ">",
  "+",
  "-",
  "*",
  "/",
  "%",
  "^",
  "&",
  "|",
  "~",
  ".",
];

const isIdentStart = (c: string): boolean => /[A-Za-z_]/.test(c);
const isIdentChar = (c: string): boolean => /[A-Za-z0-9_]/.test(c);
const isDigit = (c: string): boolean => c >= "0" && c <= "9";

export function tokenize(src: string): Token[] {
  log.trace(`lexing ${src.length} chars`);
  const tokens: Token[] = [];
  let i = 0;
  let line = 1;
  let col = 1;

  const here = (): SourcePos => pos(line, col);
  const advance = (n = 1): void => {
    for (let k = 0; k < n; k++) {
      if (src[i] === "\n") {
        line++;
        col = 1;
      } else {
        col++;
      }
      i++;
    }
  };

  const push = (kind: TokenKind, text: string, startPos: SourcePos): void => {
    tokens.push({ kind, text, pos: startPos, end: here() });
  };

  while (i < src.length) {
    const c = src[i]!;

    // whitespace (not newline)
    if (c === " " || c === "\t" || c === "\r") {
      advance();
      continue;
    }

    // newline (statement separator); `\` continuation merges lines
    if (c === "\n") {
      // look back: if previous non-NL char is a backslash continuation,
      // we already consumed it below — handled at backslash case.
      push("NL", "\n", here());
      advance();
      continue;
    }
    if (c === "\\" && (src[i + 1] === "\n" || (src[i + 1] === "\r" && src[i + 2] === "\n"))) {
      // line continuation: swallow the newline entirely (CRLF included)
      advance(src[i + 1] === "\r" ? 3 : 2);
      continue;
    }

    // comments
    if (c === "-" && src[i + 1] === "-") {
      while (i < src.length && src[i] !== "\n") advance();
      continue;
    }
    if (c === "#") {
      while (i < src.length && src[i] !== "\n") advance();
      continue;
    }
    if (c === "(" && src[i + 1] === "*") {
      const start = here();
      advance(2);
      while (i < src.length && !(src[i] === "*" && src[i + 1] === ")")) advance();
      if (i >= src.length) throw new CompileError("unterminated block comment", start);
      advance(2);
      continue;
    }

    // string literal
    if (c === '"') {
      const start = here();
      advance();
      let out = "";
      for (;;) {
        if (i >= src.length || src[i] === "\n") {
          throw new CompileError("unterminated string literal", start);
        }
        const ch = src[i]!;
        if (ch === '"') {
          advance();
          break;
        }
        if (ch === "\\") {
          const esc = src[i + 1];
          if (esc === "n" || esc === "t" || esc === "\\" || esc === '"') {
            out += esc === "n" ? "\n" : esc === "t" ? "\t" : esc;
            advance(2);
            continue;
          }
          throw new CompileError(`unknown escape '\\${esc ?? ""}'`, here());
        }
        out += ch;
        advance();
      }
      push("StrLit", out, start);
      continue;
    }

    // numeric literal (integer or real; exponents make it real)
    if (isDigit(c) || (c === "." && isDigit(src[i + 1] ?? ""))) {
      const start = here();
      let text = "";
      let isReal = false;
      while (i < src.length && isDigit(src[i]!)) {
        text += src[i]!;
        advance();
      }
      if (src[i] === "." && isDigit(src[i + 1] ?? "")) {
        isReal = true;
        text += ".";
        advance();
        while (i < src.length && isDigit(src[i]!)) {
          text += src[i]!;
          advance();
        }
      }
      if ((src[i] === "e" || src[i] === "E") && /[0-9+\-]/.test(src[i + 1] ?? "")) {
        isReal = true;
        text += src[i]!;
        advance();
        if (src[i] === "+" || src[i] === "-") {
          text += src[i]!;
          advance();
        }
        while (i < src.length && isDigit(src[i]!)) {
          text += src[i]!;
          advance();
        }
      }
      push(isReal ? "RealLit" : "IntLit", text, start);
      continue;
    }

    // identifier or keyword
    if (isIdentStart(c)) {
      const start = here();
      let text = "";
      while (i < src.length && isIdentChar(src[i]!)) {
        text += src[i]!;
        advance();
      }
      const lower = text.toLowerCase();
      if (KEYWORDS.has(lower)) {
        push("Keyword", lower, start);
      } else {
        if (lower.startsWith("esc")) {
          throw new CompileError(
            `identifier '${text}' uses the reserved 'esc' prefix (emitter temporaries)`,
            start,
          );
        }
        push("Ident", text, start);
      }
      continue;
    }

    // punctuation (greedy longest match)
    const p = PUNCT.find((candidate) => src.startsWith(candidate, i));
    if (p) {
      push("Punct", p, here());
      advance(p.length);
      continue;
    }

    throw new CompileError(`unexpected character '${c}'`, here());
  }

  tokens.push({ kind: "EOF", text: "", pos: here(), end: here() });
  log.trace(`lexed ${tokens.length} tokens`);
  return tokens;
}
