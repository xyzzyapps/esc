/**
 * Phase 2 tests: lexer, parser, IR round-trip printer.
 * The round-trip contract: parse(print(parse(src))) === parse(src).
 */
import { describe, expect, it } from "vitest";
import { printProgram } from "../src/features/ir/printer.js";
import { tokenize } from "../src/features/lexer/lexer.js";
import { parseProgram } from "../src/features/parser/parser.js";
import { CompileError } from "../src/shared/diagnostics.js";

const roundTrip = (src: string): void => {
  const ir1 = parseProgram(src);
  const printed = printProgram(ir1);
  const ir2 = parseProgram(printed);
  expect(printProgram(ir2)).toBe(printed);
};

describe("lexer", () => {
  it("is case-insensitive for keywords and case-sensitive for identifiers", () => {
    const toks = tokenize("PUT 1 into FooBar");
    expect(toks.map((t) => t.text)).toEqual(["put", "1", "into", "FooBar", ""]);
  });

  it("rejects the reserved esc prefix", () => {
    expect(() => tokenize("put 1 into escTemp")).toThrow(CompileError);
  });

  it("handles string escapes", () => {
    const toks = tokenize('"a\\n\\"b\\\\"');
    expect(toks[0]!.text).toBe('a\n"b\\');
  });

  it("lexes exponents as real literals", () => {
    expect(tokenize("1e3")[0]!.kind).toBe("RealLit");
    expect(tokenize("3.5")[0]!.kind).toBe("RealLit");
    expect(tokenize("42")[0]!.kind).toBe("IntLit");
  });

  it("supports line continuation with both LF and CRLF line endings", () => {
    expect(tokenize("put 1 + \\\n 2 into x").map((t) => t.text)).toEqual([
      "put",
      "1",
      "+",
      "2",
      "into",
      "x",
      "",
    ]);
    expect(tokenize("put 1 + \\\r\n 2 into x").map((t) => t.text)).toEqual([
      "put",
      "1",
      "+",
      "2",
      "into",
      "x",
      "",
    ]);
  });
});

describe("parser: expressions and operators", () => {
  it("parses word comparison operators", () => {
    const p = parseProgram("answer 1 is less than or equal to 2");
    const stmt = p.handlers[0]!.body[0]!;
    expect(stmt.kind).toBe("Answer");
  });

  it("respects precedence: * binds tighter than +", () => {
    const p = parseProgram("put a + b * c into x");
    const put = p.handlers[0]!.body[0]!;
    if (put.kind !== "Put") throw new Error("not a put");
    const e = put.value;
    expect(e.kind).toBe("Binary");
    if (e.kind === "Binary") {
      expect(e.op).toBe("+");
      expect(e.right.kind).toBe("Binary");
      if (e.right.kind === "Binary") expect(e.right.op).toBe("*");
    }
  });

  it("parses ^ as right-associative power", () => {
    const p = parseProgram("put 2 ^ 3 ^ 4 into x");
    const put = p.handlers[0]!.body[0]!;
    if (put.kind !== "Put") throw new Error("not a put");
    let e = put.value;
    expect(e.kind).toBe("Binary");
    if (e.kind === "Binary") {
      expect(e.op).toBe("pow");
      e = e.right;
      if (e.kind === "Binary") expect(e.op).toBe("pow");
    }
  });

  it("parses word operators: mod, div, contains, starts with, ends with, or else, band", () => {
    roundTrip("put a mod b into x\nput a div b into y\nput s contains t into z");
    roundTrip("put s starts with pre into z\nput s ends with suf into z");
    roundTrip("put o or else d into z\nput a band b into z\nput a bxor b into z");
  });

  it("parses if-then-else expression", () => {
    roundTrip("put if a is greater than b then 1 else 2 into x");
  });

  it("parses to the power of", () => {
    roundTrip("put 2 to the power of 10 into x");
  });

  it("parses coercions and optional member access sugar forms", () => {
    roundTrip("put n as string into x");
    roundTrip("put xs[0] as real into y");
  });

  it("parses list, record literals, index, member", () => {
    roundTrip("put [1, 2, 3] into xs");
    roundTrip('put make record name "ada", age 30 into r');
    roundTrip("put r.name into n");
  });

  it("parses ask as an expression", () => {
    roundTrip('put ask "name?" into who');
  });
});

describe("parser: statements and structure", () => {
  it("parses put with into/after/before", () => {
    roundTrip('put "x" into s\nput "y" after s\nput "z" before s');
  });

  it("parses arithmetic commands", () => {
    roundTrip("add 1 to total\nsubtract 2 from total\nmultiply total by 3\ndivide total by 4");
  });

  it("parses all six repeat forms plus exit/next", () => {
    roundTrip(
      [
        "repeat with i = 1 to 10",
        "  next repeat",
        "end repeat",
        "repeat with i = 10 to 1 by -1",
        "  exit repeat",
        "end repeat",
        "repeat with x in xs",
        "end repeat",
        "repeat while c",
        "end repeat",
        "repeat until c",
        "end repeat",
        "repeat forever",
        "end repeat",
        "repeat 5 times",
        "end repeat",
      ].join("\n"),
    );
  });

  it("parses block if / else if / else and one-line if", () => {
    roundTrip(
      [
        "if a is 1",
        "  put 1 into x",
        "else if a is 2",
        "  put 2 into x",
        "else",
        "  put 3 into x",
        "end if",
        "if a is 1 then put 9 into x",
      ].join("\n"),
    );
  });

  it("parses handlers with typed params, returns, locals, globals", () => {
    roundTrip(
      [
        "global counter as integer",
        "on addNumbers a as real, b as real returns real",
        "  local total as real",
        "  put a + b into total",
        "  return total",
        "end addNumbers",
      ].join("\n"),
    );
  });

  it("creates an implicit main from top-level statements", () => {
    const p = parseProgram("answer 42");
    expect(p.handlers).toHaveLength(1);
    expect(p.handlers[0]!.isMain).toBe(true);
  });

  it("rejects duplicate main", () => {
    expect(() => parseProgram("answer 1\non main\nend main")).toThrow(CompileError);
  });

  it("rejects assignment to non-targets", () => {
    expect(() => parseProgram("put 1 into f(2)")).toThrow(CompileError);
  });

  it("accepts index and member targets for assignment sugar", () => {
    const p = parseProgram('d["k"] = 5\nr.name = 6');
    const [a, b] = p.handlers[0]!.body;
    expect(a!.kind).toBe("Assign");
    expect(b!.kind).toBe("Assign");
    if (a!.kind === "Assign") expect(a!.target.kind).toBe("Index");
    if (b!.kind === "Assign") expect(b!.target.kind).toBe("Member");
    roundTrip('d["k"] = 5\nr.name = 6');
  });

  it("keeps coercion expression statements parseable", () => {
    roundTrip("put n as string into x\nx as integer");
  });

  it("rejects a mismatched end <handlerName>", () => {
    expect(() => parseProgram("on foo\nend bar")).toThrow(/does not match handler 'foo'/);
    expect(() => parseProgram("on foo\nend foo")).not.toThrow();
  });

  it("parses is not as the != operator", () => {
    const p = parseProgram("put a is not b into x");
    const put = p.handlers[0]!.body[0]!;
    if (put.kind !== "Put") throw new Error("expected put");
    expect(put.value).toMatchObject({ kind: "Binary", op: "!=" });
    roundTrip("put a is not b into x");
  });

  it("suggests the nearest keyword for a misspelled statement word", () => {
    expect(() => parseProgram("repaet 3 times\nend repeat")).toThrow(
      /unknown word 'repaet' - did you mean 'repeat'\?/,
    );
  });

  it("gives precise diagnostics", () => {
    try {
      parseProgram("put 1 x");
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(CompileError);
      expect((e as CompileError).pos.line).toBe(1);
    }
  });
});

describe("round-trip stability", () => {
  it("is stable over a kitchen-sink program", () => {
    roundTrip(
      [
        "global counter as integer = 0",
        "on main",
        '  put ask "n?" into n',
        "  local xs as list of integer = [1, 2, 3]",
        "  repeat with i = 1 to 10",
        "    if i mod 2 is 0 then next repeat",
        "    add i to counter",
        "  end repeat",
        "  repeat with x in xs",
        "    put x as real into y",
        "  end repeat",
        "  answer counter",
        "end main",
        "on helper a, b",
        "  put a + b into r",
        "  return r",
        "end helper",
      ].join("\n"),
    );
  });
});
