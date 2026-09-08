/**
 * CodeWriter: indentation-aware source buffer used by all emitters.
 * Keeps backend code free of string-joining noise and produces stable,
 * readable output (final newline included).
 */
export class CodeWriter {
  private readonly lines: string[] = [];
  private indentLevel = 0;

  constructor(
    private readonly indentUnit = "    ",
    private readonly baseIndent = 0,
  ) {
    this.indentLevel = baseIndent;
  }

  /** Open a block: prints `text`, increases indentation for subsequent lines. */
  open(text = ""): this {
    this.line(text);
    this.indentLevel++;
    return this;
  }

  /** Close a block: decreases indentation, prints `text` when non-empty. */
  close(text = ""): this {
    this.indentLevel--;
    if (text.length > 0) this.line(text);
    return this;
  }

  /** Print one line at the current indentation. Empty string = blank line. */
  line(text = ""): this {
    this.lines.push(text.length > 0 ? this.pad() + text : "");
    return this;
  }

  /** Print raw text without indentation (preambles, multi-line shims). */
  raw(text: string): this {
    for (const l of text.split("\n")) this.lines.push(l);
    return this;
  }

  blank(): this {
    return this.line("");
  }

  /** Manual indentation adjust (class wrapping in Java/C#). */
  push(): this {
    this.indentLevel++;
    return this;
  }

  pop(): this {
    this.indentLevel--;
    return this;
  }

  private pad(): string {
    return this.indentUnit.repeat(Math.max(0, this.indentLevel));
  }

  toString(): string {
    return `${this.lines.join("\n")}\n`;
  }
}
