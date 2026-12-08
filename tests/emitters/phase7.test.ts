/**
 * Phase 7: Lua + R backends — the extensibility proof. These targets were
 * added using ONLY the existing matrix and emitter framework (no parser,
 * IR, or core emitter changes), demonstrating the 1:1 mapping scales.
 */
import { describe, expect, it } from "vitest";
import { getEmitter, registeredTargets } from "../../src/features/emitters/registry.js";
import { parseProgram } from "../../src/features/parser/parser.js";

const emit = (target: Parameters<typeof getEmitter>[0], src: string): string => {
  const files = getEmitter(target).emit(parseProgram(src));
  return files[0]!.content;
};

describe("phase 7 extensibility proof", () => {
  it("lua and r are registered alongside the original 18", () => {
    expect(registeredTargets()).toContain("lua");
    expect(registeredTargets()).toContain("r");
    expect(registeredTargets().length).toBe(20);
  });

  it("lua: native ^, .. concat, math.fmod mod, goto-continue", () => {
    const out = emit(
      "lua",
      [
        "on main",
        "  put 2 ^ 10 into x",
        '  put "a" & "b" into s',
        "  put a mod b into m",
        "  repeat 3 times",
        "    next repeat",
        "  end repeat",
        "end main",
      ].join("\n"),
    );
    expect(out).toContain("x = 2 ^ 10");
    expect(out).toContain('s = "a" .. "b"');
    expect(out).toContain("m = esc_mod(a, b)");
    expect(out).toContain("goto continue");
    expect(out).toContain("::continue::");
  });

  it("lua: if/elseif/else blocks and for-in via ipairs", () => {
    const out = emit(
      "lua",
      [
        "on main",
        "  if a is 1 then",
        "    put 1 into x",
        "  else if a is 2 then",
        "    put 2 into x",
        "  else",
        "    put 3 into x",
        "  end if",
        "  repeat with e in xs",
        "  end repeat",
        "end main",
      ].join("\n"),
    );
    expect(out).toContain("if a == 1 then");
    expect(out).toContain("elseif a == 2 then");
    expect(out).toContain("for _, e in ipairs(xs) do");
  });

  it("lua: ternary via table idiom, nil for missing", () => {
    const out = emit("lua", "put (if c then 1 else 2) into x\nput missing into m");
    expect(out).toContain("(c and {1} or {2})[1]");
    expect(out).toContain("m = nil");
  });

  it("r: ^, esc_idiv, paste0, bitw family, next for continue", () => {
    const out = emit(
      "r",
      [
        "on main",
        "  put 2 ^ 10 into x",
        "  put a div b into q",
        '  put "a" & "b" into s',
        "  put a band b into w",
        "  repeat 3 times",
        "    next repeat",
        "  end repeat",
        "end main",
      ].join("\n"),
    );
    expect(out).toContain("x <- 2 ^ 10");
    expect(out).toContain("q <- esc_idiv(a, b)");
    expect(out).toContain('s <- paste0("a", "b")');
    expect(out).toContain("w <- bitwAnd(a, b)");
    expect(out).toContain("next");
  });

  it("r: ifelse ternary, 1-based index shift, grepl contains", () => {
    const out = emit(
      "r",
      "put (if c then 1 else 2) into x\nput xs[0] into y\nput s contains t into z",
    );
    expect(out).toContain("x <- ifelse(c, 1, 2)");
    expect(out).toContain("y <- xs[(0) + 1]"); // 0-based esc → 1-based R
    expect(out).toContain("z <- grepl(t, s, fixed = TRUE)");
  });

  it("r: functions and inclusive seq loops", () => {
    const out = emit(
      "r",
      [
        "on helper a as integer returns integer",
        "  return a * 2",
        "end helper",
        "on main",
        "  repeat with i = 1 to 5",
        "  end repeat",
        "end main",
      ].join("\n"),
    );
    expect(out).toContain("helper <- function(a) {");
    expect(out).toContain("return(a * 2)");
    expect(out).toContain("for (i in esc_seq(from = 1, to = 5)) {");
  });

  it("lua: div/mod shims, nil-only coalesce, string ops and ~=", () => {
    const out = emit(
      "lua",
      "put a div b into q\nput a mod b into m\nput x or else y into z\nput s contains t into c",
    );
    expect(out).toContain("q = esc_idiv(a, b)");
    expect(out).toContain("m = esc_mod(a, b)");
    expect(out).toContain("function esc_idiv(a, b)");
    expect(out).toContain("function esc_mod(a, b)");
    expect(out).toContain("if escV == nil then return y else return escV end");
    expect(out).toContain("string.find(s, t, 1, true) ~= nil");
    expect(emit("lua", "put a is not b into x")).toContain("x = a ~= b");
  });

  it("lua: 1-based list indices shifted, dictionary keys raw", () => {
    const list = emit(
      "lua",
      "local xs as list of integer = [1, 2]\nput xs[0] into x\nput 9 into xs[1]\nput 3 after xs",
    );
    expect(list).toContain("x = xs[(0) + 1]");
    expect(list).toContain("xs[(1) + 1] = 9");
    expect(list).toContain("table.insert(xs, 3)");

    const dict = emit(
      "lua",
      'local d as dictionary of string to integer = {"a": 1}\nput d["a"] into x',
    );
    expect(dict).toContain('d["a"]');
  });

  it("both targets compile the corpus files that fit their subsets", () => {
    const fib =
      "on fib n as integer returns integer\n  if n is less than 2 then\n    return n\n  end if\n  return fib(n - 1) + fib(n - 2)\nend fib\non main\n  answer fib(6)\nend main";
    expect(emit("lua", fib)).toContain("function fib(n)");
    expect(emit("r", fib)).toContain("fib <- function(n) {");
  });
});
