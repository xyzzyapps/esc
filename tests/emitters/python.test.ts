/**
 * Phase 3 tests: emitter framework + Python exemplar backend.
 * Focus: precedence-driven parenthesization and matrix conformance.
 */
import { describe, expect, it } from "vitest";
import { getEmitter } from "../../src/features/emitters/registry.js";
import { parseProgram } from "../../src/features/parser/parser.js";

const emitPy = (src: string): string => {
  const files = getEmitter("python").emit(parseProgram(src));
  return files[0]!.content;
};

describe("python backend: precedence-driven parens", () => {
  it("keeps native precedence where it matches esc", () => {
    expect(emitPy("put a + b * c into x")).toContain("x = a + b * c");
  });

  it("parenthesizes where the target binds differently", () => {
    expect(emitPy("put (a + b) * c into x")).toContain("x = (a + b) * c");
  });

  it("emits right-associative power without extra parens", () => {
    expect(emitPy("put 2 ^ 3 ^ 4 into x")).toContain("x = 2 ** 3 ** 4");
  });

  it("keeps native precedence where it matches esc (pow binds tighter than mul)", () => {
    expect(emitPy("put 2 ^ 3 * 4 into x")).toContain("x = 2 ** 3 * 4");
    expect(emitPy("put 2 * 3 ^ 4 into x")).toContain("x = 2 * 3 ** 4");
  });
  it("swaps contains into python's in-form", () => {
    expect(emitPy("put s contains t into z")).toContain("z = t in s");
  });

  it("uses method form for starts/ends with", () => {
    expect(emitPy("put s starts with pre into z")).toContain("z = s.startswith(pre)");
  });

  it("lowers truncating div and dividend-sign mod through exact helpers", () => {
    const out = emitPy("put a div b into x\nput a mod b into y");
    expect(out).toContain("x = esc_idiv(a, b)");
    expect(out).toContain("y = esc_mod(a, b)");
    expect(out).toContain("def esc_idiv(a, b):");
    expect(out).toContain("def esc_mod(a, b):");
    expect(out.startsWith("import math")).toBe(true);
  });

  it("renders word operators in word form", () => {
    expect(emitPy("put a and b into x")).toContain("x = a and b");
    expect(emitPy("put not a into x")).toContain("x = not a");
  });

  it("renders if-then-else as python conditional", () => {
    expect(emitPy("put if a then 1 else 2 into x")).toContain("x = 1 if a else 2");
  });

  it("parenthesizes conditional expressions used as operands", () => {
    expect(emitPy("put (if a then 1 else 2) + 3 into x")).toContain("x = (1 if a else 2) + 3");
  });
});

describe("python backend: statements and structure", () => {
  it("emits all six loop forms", () => {
    const out = emitPy(
      [
        "on main",
        "  repeat with i = 1 to 10",
        "    answer i",
        "  end repeat",
        "  repeat with i = 10 to 1 by -1",
        "    answer i",
        "  end repeat",
        "  repeat while c",
        "    answer 1",
        "  end repeat",
        "  repeat until c",
        "    answer 2",
        "  end repeat",
        "  repeat with x in xs",
        "    answer x",
        "  end repeat",
        "  repeat 5 times",
        "    answer 3",
        "  end repeat",
        "  repeat forever",
        "    answer 4",
        "  end repeat",
        "end main",
      ].join("\n"),
    );
    expect(out).toContain("for i in range(1, 10 + 1):");
    expect(out).toContain("for i in range(10, 1 + -1, -1):");
    expect(out).toContain("while c:");
    expect(out).toContain("while not c:");
    expect(out).toContain("while True:");
    expect(out).toContain("for x in xs:");
    expect(out).toContain("for escI in range(5):");
  });

  it("emits if/elif/else blocks", () => {
    const out = emitPy(
      [
        "on main",
        "  if a is 1",
        "    put 1 into x",
        "  else if a is 2",
        "    put 2 into x",
        "  else",
        "    put 3 into x",
        "  end if",
        "end main",
      ].join("\n"),
    );
    expect(out).toContain("if a == 1:");
    expect(out).toContain("elif a == 2:");
    expect(out).toContain("else:");
  });

  it("emits handlers with typed params and script-style main", () => {
    const out = emitPy(
      [
        "on addNumbers a as real, b as real returns real",
        "  local total as real",
        "  put a + b into total",
        "  return total",
        "end addNumbers",
        "on main",
        "  put addNumbers(1, 2) into r",
        "  answer r",
        "end main",
      ].join("\n"),
    );
    expect(out).toContain("def addNumbers(a: float, b: float) -> float:");
    expect(out).toContain("total: float");
    expect(out).toContain("r = addNumbers(1, 2)");
    // main body is emitted as top-level script statements after defs
    expect(out.indexOf("def addNumbers")).toBeLessThan(out.indexOf("r = addNumbers"));
  });

  it("emits coercion forms", () => {
    const out = emitPy("put n as string into x\nput n as real into y\nput n as integer into z");
    expect(out).toContain("x = str(n)");
    expect(out).toContain("y = float(n)");
    expect(out).toContain("z = int(n)");
  });

  it("emits ask/answer", () => {
    const out = emitPy('put ask "name?" into who\nanswer who');
    expect(out).toContain('who = input("name?")');
    expect(out).toContain("print(who)");
  });

  it("emits exit/next inside loops", () => {
    const out = emitPy(
      [
        "on main",
        "  repeat forever",
        "    if c then exit repeat",
        "    next repeat",
        "  end repeat",
        "end main",
      ].join("\n"),
    );
    expect(out).toContain("break");
    expect(out).toContain("continue");
  });

  it("supports globals", () => {
    const out = emitPy(
      [
        "global counter as integer = 0",
        "on main",
        "  global counter",
        "  add 1 to counter",
        "end main",
      ].join("\n"),
    );
    expect(out).toContain("counter: int = 0");
    expect(out).toContain("global counter");
    expect(out).toContain("counter += 1");
  });
});
