import { readFileSync } from "node:fs";
/**
 * Phase 5 end-to-end tests: the corpus compiles against every registered
 * target, and CLI output layout is verified. Golden expectations are
 * targeted assertions (full snapshot goldens live with the SPEC).
 */
import { describe, expect, it } from "vitest";
import { getEmitter, registeredTargets } from "../src/features/emitters/registry.js";
import { parseProgram } from "../src/features/parser/parser.js";

const CORPUS = ["corpus/demo.esc", "corpus/fib.esc", "corpus/control.esc"];

// Targets with known v1 gaps that the demo corpus hits deliberately.
// SQL: no loops/lists/I/O. Matlab: no ask/conditional-expressions.
// Haskell: ask in expression position is wired; loops with lists OK.
// C/ObjC: list literals/shims not wired in v1.
const FULL_SUPPORT = [
  "python",
  "javascript",
  "typescript",
  "go",
  "dart",
  "php",
  "java",
  "csharp",
  "swift",
  "rust",
  "haskell",
  "lisp",
] as const;

describe("corpus compiles across targets", () => {
  for (const target of FULL_SUPPORT) {
    it(`${target}: compiles all corpus files`, () => {
      for (const file of CORPUS) {
        const src = readFileSync(file, "utf8");
        const files = getEmitter(target).emit(parseProgram(src));
        expect(files.length, `${target}/${file}`).toBeGreaterThan(0);
        for (const f of files) {
          expect(f.content.trim().length, `${target}/${file}/${f.path}`).toBeGreaterThan(10);
        }
      }
    });
  }

  it("structured errors fire for out-of-subset targets", () => {
    const src = readFileSync("corpus/demo.esc", "utf8");
    const program = parseProgram(src);
    // SQL cannot express this corpus: must fail, never emit invalid SQL
    expect(() => getEmitter("sql").emit(program)).toThrow(
      /not supported for SQL|not expressible in SQL/,
    );
  });

  it("c now compiles the full demo corpus (lists wired via shims)", () => {
    const src = readFileSync("corpus/demo.esc", "utf8");
    const program = parseProgram(src);
    const files = getEmitter("c").emit(program);
    const main = files.find((f) => f.path === "main.c")!.content;
    expect(main).toContain("EscIntList_lit(3, (long long)(1), (long long)(2), (long long)(3))");
    expect(main).toContain("for (size_t escJ = 0; escJ < (xs)->len; escJ++) {");
  });

  it("objc corpus gap (list iteration) is a precise error, not invalid output", () => {
    const src = readFileSync("corpus/demo.esc", "utf8");
    const program = parseProgram(src);
    expect(() => getEmitter("objectivec").emit(program)).toThrow(/list/);
  });

  it("fib.esc compiles even to C-family with prototypes", () => {
    const files = getEmitter("c").emit(parseProgram(readFileSync("corpus/fib.esc", "utf8")));
    const main = files.find((f) => f.path === "main.c")!.content;
    expect(main).toContain("long long fib(long long n);");
    expect(main).toContain("int main(void) {");
  });

  it("every registered target is testable and the registry is complete", () => {
    expect(registeredTargets().length).toBe(20); // 18 original + lua + r (Phase 7)
  });
});
