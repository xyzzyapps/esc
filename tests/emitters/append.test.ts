/**
 * put after/before must work on strings AND lists (MATRIX-CORE §3).
 * `x = x + v` stringifies arrays in JS and raises in Python, so those
 * targets emit a small type-aware helper; C rebuilds immutable strings.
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

describe("put after/before on lists", () => {
  it("javascript appends with the array-aware shim", () => {
    const out = emit("javascript", "put 4 after xs\nput 0 before xs");
    expect(out).toContain("xs = escAppend(xs, 4);");
    expect(out).toContain("xs = escPrepend(xs, 0);");
    expect(out).toContain("function escAppend(x, v)");
    expect(out).toContain("x.push(v)");
  });

  it("typescript appends with the array-aware shim", () => {
    const out = emit("typescript", "put 4 after xs");
    expect(out).toContain("xs = escAppend(xs, 4);");
    expect(out).toContain("function escAppend(x, v)");
  });

  it("python appends with the list-aware helper", () => {
    const out = emit("python", "put 4 after xs");
    expect(out).toContain("xs = esc_append(xs, 4)");
    expect(out).toContain("def esc_append(x, v):");
    expect(out).toContain("x.append(v)");
  });

  it("c pushes onto typed lists and rebuilds immutable strings", () => {
    const list = emit("c", "local xs as list of integer = [1]\nput 2 after xs");
    expect(list).toContain("EscIntList_push(xs, 2);");

    const str = emit("c", 'local s as string = "a"\nput "b" after s');
    expect(str).toContain('s = esc_strcat(s, "b");');
    const before = emit("c", 'local s as string = "a"\nput "b" before s');
    expect(before).toContain('s = esc_strcat("b", s);');
  });
});
