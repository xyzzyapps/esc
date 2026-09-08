/**
 * v1.1 gap-closure tests: dynamic loop steps, Haskell expression-position
 * conditionals, Matlab statement-splitting.
 */
import { describe, expect, it } from "vitest";
import { getEmitter } from "../../src/features/emitters/registry.js";
import { parseProgram } from "../../src/features/parser/parser.js";

const emit = (target: Parameters<typeof getEmitter>[0], src: string): string =>
  getEmitter(target)
    .emit(parseProgram(src))
    .map((f) => f.content)
    .join("\n");

const DYN = "on main\n  repeat with i = 1 to n by s\n    answer i\n  end repeat\nend main";

describe("dynamic loop steps (C-family trip-count precompute)", () => {
  for (const t of [
    "c",
    "cpp",
    "java",
    "csharp",
    "javascript",
    "typescript",
    "php",
    "go",
    "dart",
    "swift",
    "objectivec",
  ] as const) {
    it(`${t}: emits trip-count precompute for dynamic step`, () => {
      const out = emit(t, DYN);
      expect(out, t).toContain("escTrip1");
      expect(out, t).not.toMatch(/dynamic 'by' step/);
    });
  }
});

describe("haskell conditional expressions in statement position", () => {
  it("hoists reads and emits pure if-expression", () => {
    const out = emit(
      "haskell",
      "on main\n  local n as integer = 3\n  put (if n is greater than 2 then 10 else 20) into x\nend main",
    );
    expect(out).toContain("escT1 <- readIORef n");
    expect(out).toContain("if escT1 > 2 then 10 else 20");
    expect(out).toContain("writeIORef x (if escT1 > 2 then 10 else 20)");
  });

  it("no longer rejects nested conditional expressions", () => {
    const out = emit(
      "haskell",
      "on main\n  local n as integer = 3\n  put (if n is greater than 2 then (if n is greater than 5 then 1 else 2) else 3) into x\nend main",
    );
    expect(out).toContain("if escT1 > 2 then if escT2 > 5 then 1 else 2 else 3");
  });
});
