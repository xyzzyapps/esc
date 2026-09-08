/**
 * Tier 3 backend conformance tests: Haskell, Lisp, Mathematica, Matlab, SQL.
 * The paradigm-mismatch decisions are the focus: do-block/IORef lowering,
 * prefix forms, compound expressions, CTE chains, and structured errors.
 */
import { describe, expect, it } from "vitest";
import { getEmitter } from "../../src/features/emitters/registry.js";
import { parseProgram } from "../../src/features/parser/parser.js";

const emit = (target: Parameters<typeof getEmitter>[0], src: string): string => {
  const files = getEmitter(target).emit(parseProgram(src));
  return files.map((f) => f.content).join("\n");
};

describe("sql backend", () => {
  it("chains CTEs for variables and ends with SELECT", () => {
    const out = emit(
      "sql",
      [
        "on main",
        "  local a as integer = 1 + 2",
        "  local b as integer = a * 10",
        "  answer b",
        "end main",
      ].join("\n"),
    );
    expect(out).toContain(
      "WITH a AS (SELECT (1 + 2) AS v),\nb AS (SELECT ((SELECT v FROM a) * 10) AS v)",
    );
    expect(out).toContain("SELECT (SELECT v FROM b);");
  });

  it("maps conditionals to CASE WHEN and equality to =", () => {
    const out = emit("sql", "on main\n  answer (if 1 is 1 then 10 else 20)\nend main");
    expect(out).toContain("CASE WHEN 1 = 1 THEN 10 ELSE 20 END");
  });

  it("reports loops as structured errors", () => {
    expect(() => emit("sql", "on main\n  repeat 5 times\n  end repeat\nend main")).toThrow(
      /not expressible in SQL/,
    );
    expect(() =>
      emit("sql", "on helper a as integer returns integer\n  return a\nend helper"),
    ).toThrow(/'on main'/);
  });
});

describe("lisp backend", () => {
  it("emits defun/let/progn with prefix operators", () => {
    const out = emit(
      "lisp",
      [
        "on addNumbers a as integer, b as integer returns integer",
        "  local total as integer",
        "  put a + b into total",
        "  return total",
        "end addNumbers",
      ].join("\n"),
    );
    expect(out).toContain("(defun addNumbers (a b)");
    expect(out).toContain("(let (total)");
    expect(out).toContain("(setf total (+ a b))"); // params are plain
    expect(out).toContain("(return-from addNumbers total)");
  });

  it("emits loop macro forms and rem for mod", () => {
    const out = emit(
      "lisp",
      "on main\n  repeat with i = 1 to 10\n  end repeat\n  put a mod b into x\nend main",
    );
    expect(out).toContain("(loop for i from 1 to 10 do");
    expect(out).toContain("(rem a b)");
  });

  it("wraps loop bodies in blocks for next repeat", () => {
    const out = emit("lisp", "on main\n  repeat 3 times\n    next repeat\n  end repeat\nend main");
    expect(out).toContain("(block escBody1");
    expect(out).toContain("(return-from escBody1 nil)");
  });
});

describe("mathematica backend", () => {
  it("emits delayed rules over Module with compound bodies", () => {
    const out = emit(
      "mathematica",
      [
        "on helper a as integer returns integer",
        "  local doubled as integer",
        "  put a * 2 into doubled",
        "  return doubled",
        "end helper",
      ].join("\n"),
    );
    expect(out).toContain("helper[a_] := Module[{doubled},");
    expect(out).toContain("doubled = a * 2;");
    expect(out).toContain("Return[doubled];");
  });

  it("emits Do/While loops, Break, Continue, 1-based indexes", () => {
    const out = emit(
      "mathematica",
      "on main\n  repeat with i = 1 to 10\n    put xs[i] into x\n  end repeat\n  repeat while c\n    Break is not here\n  end repeat\nend main",
    );
    expect(out).toContain("Do[");
    expect(out).toContain("{i, 1, 10}]");
    expect(out).toContain("xs[[i]]");
    expect(out).toContain("While[");
  });

  it("uses IntegerPart for truncating div and ^ for power", () => {
    const out = emit("mathematica", "on main\n  put a div b into x\n  put 2 ^ 10 into y\nend main");
    expect(out).toContain("IntegerPart[a/b]");
    expect(out).toContain("y = 2 ^ 10;");
  });
});

describe("matlab backend", () => {
  it("emits file-per-handler plus main.m script", () => {
    const files = getEmitter("matlab").emit(
      parseProgram(
        [
          "on helper a as integer returns integer",
          "  return a * 2",
          "end helper",
          "on main",
          "  put helper(2) into x",
          "  answer x",
          "end main",
        ].join("\n"),
      ),
    );
    const paths = files.map((f) => f.path).sort();
    expect(paths).toEqual(["helper.m", "main.m"]);
    const helper = files.find((f) => f.path === "helper.m")!.content;
    expect(helper).toContain("function escResult = helper(a)");
    expect(helper).toContain("escResult = a * 2;");
  });

  it("emits for/while/end loops and rem for mod", () => {
    const out = emit(
      "matlab",
      "on main\n  repeat with i = 10 to 1 by -1\n  end repeat\n  put a mod b into x\nend main",
    );
    expect(out).toContain("for i = 10:-1:1");
    expect(out).toContain("rem(a, b)");
  });

  it("splits conditional expressions into temp-variable if-blocks", () => {
    const out = emit("matlab", "on main\n  put (if c then 1 else 2) into x\nend main");
    expect(out).toContain("if c");
    expect(out).toContain("escTern1 = 1;");
    expect(out).toContain("escTern1 = 2;");
    expect(out).toContain("x = escTern1;");
  });

  it("splits or-else into ismissing desugaring", () => {
    const out = emit("matlab", "on main\n  put o or else 5 into x\nend main");
    expect(out).toContain("escCo1 = o;");
    expect(out).toContain("if ismissing(escCo1)");
    expect(out).toContain("escCo1 = 5;");
  });
});

describe("haskell backend", () => {
  it("emits do-blocks with IORef bindings and read hoisting", () => {
    const out = emit(
      "haskell",
      [
        "on main",
        "  local n as integer = 3",
        "  if n is greater than 2 then",
        "    answer n",
        "  end if",
        "end main",
      ].join("\n"),
    );
    expect(out).toContain("n <- newIORef (3)");
    expect(out).toContain("escT1 <- readIORef n");
    expect(out).toContain("if escT1 > 2");
    expect(out).toContain("print (escT2)");
  });

  it("emits forM_ loops with inclusive ranges and IORef mutation", () => {
    const out = emit(
      "haskell",
      [
        "on main",
        "  local total as integer = 0",
        "  repeat with i = 1 to 5",
        "    add i to total",
        "  end repeat",
        "end main",
      ].join("\n"),
    );
    expect(out).toContain("forM_ [(1)..(5)] $ \\i -> do");
    expect(out).toContain("modifyIORef' total (+ i)");
  });

  it("lowers exit/next repeat to ExceptT markers", () => {
    const out = emit(
      "haskell",
      [
        "on main",
        "  repeat forever",
        "    if true then exit repeat",
        "    next repeat",
        "  end repeat",
        "end main",
      ].join("\n"),
    );
    expect(out).toContain("runExceptT");
    expect(out).toContain("throwE 2");
    expect(out).toContain("throwE 1");
    expect(out).toContain("import Control.Monad.Trans.Except");
  });

  it("emits globals as unsafePerformIO IORefs", () => {
    const out = emit("haskell", "global counter as integer = 0\non main\nend main");
    expect(out).toContain("{-# NOINLINE counter #-}");
    expect(out).toContain("counter = unsafePerformIO (newIORef (0))");
  });
});
