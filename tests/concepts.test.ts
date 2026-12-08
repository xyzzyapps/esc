/**
 * Normalization N (CONCEPTS.md §4) unit tests: N must be a deterministic,
 * idempotent function that strips positions, collapses sugar and folds
 * literals without breaking the IR invariant that nodes carry positions.
 */
import { describe, expect, it } from "vitest";
import {
  CONCEPTS,
  canonicalProgram,
  conceptById,
  sameProgram,
  stableString,
} from "../src/features/concepts/concepts.js";
import type { Program } from "../src/features/ir/nodes.js";
import { parseProgram } from "../src/features/parser/parser.js";

describe("concept packets", () => {
  it("have unique ids and are reachable by id", () => {
    const ids = CONCEPTS.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(conceptById("value.integer")?.tier).toBe("exact");
    expect(conceptById("error.propagation")?.tier).toBe("unmodeled");
    expect(conceptById("no.such.packet")).toBeUndefined();
  });

  it("modeled packets name IR kinds; unmodeled packets do not", () => {
    for (const c of CONCEPTS) {
      if (c.tier === "unmodeled") expect(c.ir, c.id).toEqual([]);
      else expect(c.ir.length, c.id).toBeGreaterThan(0);
    }
  });
});

describe("normalization N", () => {
  it("is idempotent", () => {
    const p = parseProgram(
      "put 10 + 1 - 1 into x\nrepeat 3 times\n  answer 1\nend repeat\nput 1 into x",
    );
    const n1 = stableString(canonicalProgram(p));
    const n2 = stableString(canonicalProgram(canonicalProgram(p)));
    expect(n2).toBe(n1);
  });

  it("folds literal arithmetic and keeps a source position on the result", () => {
    const p = canonicalProgram(parseProgram("put 1 + 2 into x"));
    const put = p.handlers[0]!.body[0]!;
    if (put.kind !== "Put") throw new Error("expected put");
    expect(put.value).toMatchObject({ kind: "IntLit", value: 3n });
    expect(put.value.pos).toBeDefined();
  });

  it("ignores positions, whitespace and handler order", () => {
    const a = parseProgram("on f\n  answer 1\nend f\non g\n  answer 2\nend g");
    const b = parseProgram("on g\n    answer 2\nend g\n\non f\n  answer 1\nend f");
    expect(sameProgram(a, b)).toBe(true);
  });

  it("collapses sugar: after/before, arith commands, repeat times", () => {
    expect(sameProgram(parseProgram('put "b" after s'), parseProgram('put s & "b" into s'))).toBe(
      true,
    );
    expect(sameProgram(parseProgram("add 1 to x"), parseProgram("put x + 1 into x"))).toBe(true);
    // `repeat 3 times` normalizes to `repeat with escI = 0 to 3 - 1`, which the
    // source language cannot spell (esc prefix is reserved) - build it in IR.
    const p = { line: 1, column: 1 };
    const timesRange: Program = {
      globals: [],
      handlers: [
        {
          name: "main",
          params: [],
          isMain: true,
          pos: p,
          body: [
            {
              kind: "RepeatRange",
              varName: "escI",
              from: { kind: "IntLit", value: 0n, pos: p },
              to: { kind: "IntLit", value: 2n, pos: p },
              body: [],
              pos: p,
            },
          ],
        },
      ],
    };
    expect(sameProgram(parseProgram("repeat 3 times\nend repeat"), timesRange)).toBe(true);
  });
});
