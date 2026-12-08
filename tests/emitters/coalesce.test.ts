/**
 * `or else` (coalesce) must use a native operator only where one exists,
 * evaluate the left operand at most once when desugaring, and otherwise be a
 * structured compile-time error - never invalid output (MATRIX-OPERATORS §8).
 */
import { describe, expect, it } from "vitest";
import type { TargetId } from "../../src/features/emitters/emitter.js";
import { getEmitter } from "../../src/features/emitters/registry.js";
import { parseProgram } from "../../src/features/parser/parser.js";

const emit = (target: TargetId, src: string): string =>
  getEmitter(target)
    .emit(parseProgram(src))
    .map((f) => f.content)
    .join("\n");

describe("or else (coalesce)", () => {
  it("uses the native operator where the target has one", () => {
    expect(emit("javascript", "put a or else b into x")).toContain("x = a ?? b;");
    expect(emit("typescript", "put a or else b into x")).toContain("x = a ?? b;");
    expect(emit("csharp", "put a or else b into x")).toContain("x = a ?? b;");
    expect(emit("dart", "put a or else b into x")).toContain("x = a ?? b;");
    expect(emit("php", "put a or else b into x")).toContain("$x = $a ?? $b;");
  });

  it("is a structured error where no faithful lowering exists", () => {
    // declare the target first so the operator lowering itself is the error
    expect(() => emit("c", "local z as string\nput a or else b into z")).toThrow(/null-coalescing/);
    expect(() => emit("java", "local z as string\nput a or else b into z")).toThrow(
      /null-coalescing/,
    );
  });

  it("evaluates the left operand once where the lowering desugars", () => {
    const py = emit("python", "put f() or else g() into x");
    expect(py).toContain("(lambda escCo1: escCo1 if escCo1 is not None else g())(f())");
    const lua = emit("lua", "put f() or else g() into x");
    expect(lua).toContain(
      "(function(escV) if escV == nil then return g() else return escV end end)(f())",
    );
  });

  it("keeps the inline form for pure operands in python", () => {
    expect(emit("python", "put a or else b into x")).toContain("x = a if a is not None else b");
  });
});
