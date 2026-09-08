/**
 * v1.1 dictionary literals (MATRIX-TYPES §5): parser IR, printer round-trip,
 * per-target emission, and structured errors for the SQL subset.
 */
import { describe, expect, it } from "vitest";
import { getEmitter } from "../src/features/emitters/registry.js";
import { printProgram } from "../src/features/ir/printer.js";
import { parseProgram } from "../src/features/parser/parser.js";
import { CompileError } from "../src/shared/diagnostics.js";

const emitWith = (target: string, src: string): string => {
  const files = getEmitter(target as never).emit(parseProgram(src));
  return files.map((f) => f.content).join("\n---\n");
};

const DICT_MAIN = (body: string): string => `on main\n${body}\nend main`;

describe("dictionary literals: parser + IR", () => {
  it("parses { key: value, ... } into DictLit", () => {
    const p = parseProgram(DICT_MAIN('put {"a": 1, "b": 2} into d'));
    const put = p.handlers[0]!.body[0]!;
    expect(put.kind).toBe("Put");
    if (put.kind === "Put" && put.value.kind === "DictLit") {
      expect(put.value.entries).toHaveLength(2);
      expect(put.value.entries[0]!.key).toMatchObject({ kind: "StrLit", value: "a" });
      expect(put.value.entries[1]!.value).toMatchObject({ kind: "IntLit", value: 2n });
    } else {
      expect.unreachable("expected DictLit");
    }
  });

  it("round-trips through the IR printer", () => {
    const src = DICT_MAIN('local d as dictionary of string to integer = {"x": 1}');
    expect(printProgram(parseProgram(src))).toContain('{"x": 1}');
  });

  it("accepts expressions as keys and values", () => {
    const p = parseProgram(DICT_MAIN("put {k + 1: v * 2} into d"));
    const put = p.handlers[0]!.body[0]!;
    if (put.kind === "Put" && put.value.kind === "DictLit") {
      expect(put.value.entries[0]!.key).toMatchObject({ kind: "Binary" });
    } else {
      expect.unreachable("expected DictLit");
    }
  });

  it("rejects a missing colon", () => {
    expect(() => parseProgram(DICT_MAIN('put {"a" 1} into d'))).toThrow(CompileError);
  });
});

describe("dictionary literals: per-target emission", () => {
  it("python keeps python dict syntax", () => {
    expect(emitWith("python", DICT_MAIN('put {"a": 1} into d'))).toContain('d = {"a": 1}');
  });

  it("javascript/typescript build a Map", () => {
    expect(emitWith("javascript", DICT_MAIN('put {"a": 1} into d'))).toContain(
      'd = new Map([["a", 1]])',
    );
    expect(emitWith("typescript", DICT_MAIN('put {"a": 1} into d'))).toContain(
      'd = new Map([["a", 1]])',
    );
  });

  it("php uses array => form", () => {
    expect(emitWith("php", DICT_MAIN('put {"a": 1} into d'))).toContain('$d = ["a" => 1]');
  });

  it("swift uses [k: v]", () => {
    expect(emitWith("swift", DICT_MAIN('put {"a": 1} into d'))).toContain('d = ["a": 1]');
  });

  it("go builds a dynamic map", () => {
    expect(emitWith("go", DICT_MAIN('put {"a": 1} into d'))).toContain('d := map[any]any{"a": 1}');
  });

  it("rust builds a HashMap from tuples", () => {
    expect(emitWith("rust", DICT_MAIN('put {"a": 1} into d'))).toContain(
      'd = std::collections::HashMap::from([("a", 1)])',
    );
  });

  it("java uses Map.of", () => {
    expect(emitWith("java", DICT_MAIN('put {"a": 1} into d'))).toContain(
      'd = java.util.Map.of("a", 1)',
    );
  });

  it("csharp uses a Dictionary with indexer initializer", () => {
    expect(emitWith("csharp", DICT_MAIN('put {"a": 1} into d'))).toContain(
      'd = new Dictionary<object, object> { ["a"] = 1 }',
    );
  });

  it("lua uses explicit-key table syntax", () => {
    expect(emitWith("lua", DICT_MAIN('put {"a": 1} into d'))).toContain('d = {["a"] = 1}');
  });

  it("r uses a named list", () => {
    expect(emitWith("r", DICT_MAIN('put {"a": 1} into d'))).toContain('d <- list("a" = 1)');
  });

  it("matlab builds containers.Map", () => {
    expect(emitWith("matlab", DICT_MAIN('put {"a": 1} into d'))).toContain(
      'd = containers.Map({"a"}, {1})',
    );
  });

  it("mathematica uses an association", () => {
    expect(emitWith("mathematica", DICT_MAIN('put {"a": 1} into d'))).toContain('d = <|"a" -> 1|>');
  });

  it("haskell builds a Data.Map with the qualified import", () => {
    const out = emitWith(
      "haskell",
      DICT_MAIN('local d as dictionary of string to integer = {"a": 1}\nanswer d["a"]'),
    );
    expect(out).toContain('Map.fromList [("a", 1)]');
    expect(out).toContain("import qualified Data.Map as Map");
    expect(out).toContain('Map.findWithDefault (0) ("a")');
    // `main = do` must be at column 0 (GHC layout rule)
    expect(out).toMatch(/^main = do$/m);
  });

  it("lisp builds a hash-table via let", () => {
    expect(emitWith("lisp", DICT_MAIN('put {"a": 1} into d'))).toContain(
      '(let ((h (make-hash-table :test \'equal))) (setf (gethash "a" h) 1) h)',
    );
  });

  it("c uses the EscDict string shim and compiles-ready get/put", () => {
    const out = emitWith(
      "c",
      DICT_MAIN(
        'put {"name": "Ada", "year": 1815} into cfg\nanswer cfg["name"]\nput 200 into cfg["gap"]',
      ),
    );
    expect(out).toContain(
      'EscDict* cfg = EscDict_lit(2, "name", "Ada", "year", esc_int_to_str(1815));',
    );
    expect(out).toContain('EscDict_get(cfg, "name")');
    expect(out).toContain('EscDict_put(cfg, "gap", esc_int_to_str(200));');
  });

  it("cpp builds the declared unordered_map with value coercion", () => {
    const out = emitWith(
      "cpp",
      DICT_MAIN('local cfg as dictionary of string to string = {"name": "Ada", "year": 1815}'),
    );
    expect(out).toContain(
      'std::unordered_map<std::string, std::string> cfg{{"name", "Ada"}, {"year", std::to_string(1815)}};',
    );
  });

  it("objectivec boxes dictionary values", () => {
    expect(
      emitWith(
        "objectivec",
        DICT_MAIN('local d as dictionary of string to string = {"a": "x", "n": 2}'),
      ),
    ).toContain('@{@"a": @"x", @"n": @(2)}');
  });

  it("sql reports a structured error (subset contract)", () => {
    expect(() => emitWith("sql", DICT_MAIN('put {"a": 1} into d'))).toThrow(/MATRIX-TYPES §7/);
  });
});
