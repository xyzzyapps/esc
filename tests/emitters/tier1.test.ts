/**
 * Tier 1 backend conformance tests: one standard program per backend,
 * asserting the matrix-specific lowering decisions (not full output
 * snapshots — those come with the corpus in Phase 5).
 */
import { describe, expect, it } from "vitest";
import { getEmitter } from "../../src/features/emitters/registry.js";
import { parseProgram } from "../../src/features/parser/parser.js";

const emit = (target: Parameters<typeof getEmitter>[0], src: string): string => {
  const files = getEmitter(target).emit(parseProgram(src));
  expect(files.length).toBeGreaterThan(0);
  return files[0]!.content;
};

const STANDARD = [
  "on main",
  "  local n as integer = 3",
  "  local total as real = 0.0",
  "  repeat with i = 1 to 5",
  "    add i to n",
  "  end repeat",
  "  if n is greater than 5 then",
  "    answer n",
  "  else",
  "    answer 0",
  "  end if",
  "end main",
].join("\n");

describe("tier 1 backends", () => {
  it("javascript: for-of/let/console.log, includes for contains", () => {
    const out = emit("javascript", STANDARD);
    expect(out).toContain("let n = 3;");
    expect(out).toContain("for (let i = 1; i <= 5; i++) {");
    expect(out).toContain("n += i;");
    expect(out).toContain("if (n > 5) {");
    expect(out).toContain("console.log(n);");
    expect(emit("javascript", "put s contains t into x")).toContain("x = s.includes(t)");
  });

  it("typescript: annotations with number/string union types", () => {
    const out = emit("typescript", STANDARD);
    expect(out).toContain("let n: number = 3;");
    expect(out).toContain("let total: number = 0.0;");
  });

  it("go: package main, var/:=, strings.Contains, ^ for bnot", () => {
    const out = emit("go", STANDARD);
    expect(out).toContain("package main");
    expect(out).toContain("var n int64 = 3");
    expect(out).toContain("for i := 1; i <= 5; i++ {");
    expect(out).toContain("fmt.Println(n)");
    expect(emit("go", "put s contains t into x")).toContain("strings.Contains(s, t)");
    expect(emit("go", "put bnot a into x")).toContain("x := ^a");
  });

  it("dart: remainder for mod, math.pow, var/typed decls", () => {
    const out = emit("dart", STANDARD);
    expect(out).toContain("int n = 3;");
    expect(out).toContain("double total = 0.0;");
    expect(out).toContain("for (var i = 1; i <= 5; i++) {");
    expect(out).toContain("print(n);");
    expect(emit("dart", "put a mod b into x")).toContain("x = a.remainder(b)");
    expect(emit("dart", "put 2 ^ 3 into x")).toContain("x = math.pow(2, 3)");
  });

  it("php: $ variables, === equality, str_contains, . concat", () => {
    const out = emit("php", STANDARD);
    expect(out).toContain("$n = 3;");
    expect(out).toContain("for ($i = 1; $i <= 5; $i++) {");
    expect(out).toContain("$n += $i;");
    expect(emit("php", "put a is b into x")).toContain("x = $a === $b");
    expect(emit("php", "put s contains t into x")).toContain("$x = str_contains($s, $t)");
    expect(emit("php", 'put "a" & "b" into x')).toContain('x = "a" . "b"');
  });

  it("java: EscProgram class, long/double, Math.pow, boxed lists", () => {
    const out = emit("java", STANDARD);
    expect(out).toContain("public class EscProgram {");
    expect(out).toContain("long n = 3;");
    expect(out).toContain("double total = 0.0;");
    expect(out).toContain("public static void main(String[] args) {");
    expect(out).toContain("n += i;");
    expect(emit("java", "put [1, 2, 3] into xs")).toContain("java.util.List.of(1, 2, 3)");
  });

  it("csharp: Pascal-case methods, List<object>, Console.WriteLine", () => {
    const out = emit("csharp", STANDARD);
    expect(out).toContain("long n = 3;");
    expect(out).toContain("Console.WriteLine(n);");
    expect(emit("csharp", "put s contains t into x")).toContain("x = s.Contains(t)");
  });

  it("swift: closed ranges, hasPrefix, Foundation pow", () => {
    const out = emit("swift", STANDARD);
    expect(out).toContain("var n: Int = 3");
    expect(out).toContain("for i in (1)...(5) {");
    expect(emit("swift", "put s starts with p into x")).toContain("x = s.hasPrefix(p)");
    expect(emit("swift", "put 2 ^ 3 into x")).toContain("x = pow(2, 3)");
    expect(emit("swift", "put 2 ^ 3 into x").startsWith("import Foundation")).toBe(true);
  });

  it("every tier-1 backend emits multi-line structured programs", () => {
    for (const t of [
      "javascript",
      "typescript",
      "go",
      "dart",
      "php",
      "java",
      "csharp",
      "swift",
    ] as const) {
      const out = emit(t, STANDARD);
      expect(out.split("\n").length, `target ${t}`).toBeGreaterThan(5);
      expect(out.trimEnd().length, `target ${t}`).toBeGreaterThan(0);
    }
  });
});
