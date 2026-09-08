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
});
