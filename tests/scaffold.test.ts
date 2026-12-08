/**
 * Smoke test: verifies the Phase 0 toolchain (vitest + TS + shared modules).
 */
import { describe, expect, it } from "vitest";
import { CompileError } from "../src/shared/diagnostics.js";
import { configureLogger } from "../src/shared/logger.js";

describe("phase 0 scaffold", () => {
  it("logger configures without throwing", () => {
    expect(() => configureLogger("debug")).not.toThrow();
  });

  it("CompileError formats with a caret snippet", () => {
    const err = new CompileError(
      "unknown word 'flurb'",
      { line: 3, column: 5 },
      "put flurb into x",
    );
    const text = err.format();
    expect(text).toContain("3:5 unknown word 'flurb'");
    expect(text).toContain("put flurb into x");
    expect(text).toContain("    ^");
  });

  it("caret stays aligned when the source line is indented and gets trimmed", () => {
    // column 9 is the 'f' of flurb on the original line (4 spaces of indent)
    const err = new CompileError("bad", { line: 2, column: 9 }, "    put flurb into x");
    const [, line, caret] = err.format().split("\n");
    expect(line).toBe("  put flurb into x"); // pad for the line number + trimmed source
    expect(caret).toBe("      ^"); // pad + 4 columns for "put "
  });
});
