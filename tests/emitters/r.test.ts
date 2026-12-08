/**
 * R backend regressions (audit): 1-based indexing must distinguish lists
 * from dictionaries, `not`/div/mod must lower to valid R, and ranges must
 * run zero times when the direction is exhausted.
 */
import { describe, expect, it } from "vitest";
import { getEmitter } from "../../src/features/emitters/registry.js";
import { parseProgram } from "../../src/features/parser/parser.js";

const emit = (src: string): string => getEmitter("r").emit(parseProgram(src))[0]!.content;

describe("R backend", () => {
  it("negates with ! (R has no not())", () => {
    expect(emit("put not a into x")).toContain("x <- !a");
  });

  it("uses [[key]] for dictionaries and +1 shifting for lists", () => {
    const dict = emit(
      'local d as dictionary of string to integer = {"a": 1}\nput d["a"] into x\nput 2 into d["b"]',
    );
    expect(dict).toContain('d[["a"]]');
    expect(dict).toContain('d[["b"]] <- 2');
    expect(dict).not.toContain('["a"] + 1');

    const list = emit("local xs as list of integer = [1, 2]\nput xs[0] into x");
    expect(list).toContain("xs[[(0) + 1]]");
  });

  it("shifts ranges through esc_seq so an exhausted direction runs zero times", () => {
    const out = emit("repeat with i = 10 to 1\nend repeat");
    expect(out).toContain("esc_seq(from = 10, to = 1)");
    expect(out).toContain("(to - from) * by < 0");
  });

  it("lowers div/mod through exact shims", () => {
    const out = emit("put a div b into q\nput a mod b into m");
    expect(out).toContain("q <- esc_idiv(a, b)");
    expect(out).toContain("m <- esc_mod(a, b)");
    expect(out).toContain("q <- a %/% b"); // helper body
    expect(out).toContain("esc_mod <- function(a, b) a - esc_idiv(a, b) * b");
  });

  it("appends to lists by index and to strings by paste0", () => {
    const list = emit("local xs as list of integer = [1]\nput 2 after xs");
    expect(list).toContain("xs[[length(xs) + 1]] <- 2");
    const str = emit('local s as string = "a"\nput "b" after s');
    expect(str).toContain('s <- paste0(s, "b")');
  });
});
