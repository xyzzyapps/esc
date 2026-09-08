/**
 * Tier 2 backend conformance tests: C, C++, Rust, Objective-C.
 * Focus: the matrix decisions that differ from tier 1 — shims, casts,
 * prototypes, autoreleasepool, Vec/Mutex, NSString literals.
 */
import { describe, expect, it } from "vitest";
import { getEmitter } from "../../src/features/emitters/registry.js";
import { parseProgram } from "../../src/features/parser/parser.js";

const emit = (target: Parameters<typeof getEmitter>[0], src: string): string => {
  const files = getEmitter(target).emit(parseProgram(src));
  return files.map((f) => f.content).join("\n");
};

const TYPED = [
  "on main",
  "  local n as integer = 3",
  "  local total as real = 0.5",
  "  add 2 to n",
  "  answer n",
  "  answer total",
  "end main",
].join("\n");

describe("c backend", () => {
  it("emits esc_shim.h plus main.c with typed printf", () => {
    const files = getEmitter("c").emit(parseProgram(TYPED));
    expect(files.map((f) => f.path).sort()).toEqual(["esc_shim.h", "main.c"]);
    const main = files[1]!.content;
    expect(main).toContain("long long n = 3;");
    expect(main).toContain("double total = 0.5;");
    expect(main).toContain("n += 2;");
    expect(main).toContain('printf("%lld\\n", n);');
    expect(main).toContain('printf("%f\\n", total);');
    expect(main).toContain("int main(void) {");
  });

  it("uses shim functions for string ops and real casts for division", () => {
    const out = emit(
      "c",
      'put "a" & "b" into s\nput a div b into x\nput a / b into y\nput s contains t into z',
    );
    expect(out).toContain('esc_strcat("a", "b")');
    expect(out).toContain("a / b");
    expect(out).toContain("((double)(a)) / ((double)(b))");
    expect(out).toContain("esc_contains(s, t)");
  });

  it("emits prototypes before definitions", () => {
    const out = emit(
      "c",
      [
        "on helper a as integer returns integer",
        "  return a",
        "end helper",
        "on main",
        "  put helper(1) into x",
        "end main",
      ].join("\n"),
    );
    expect(out).toContain("long long helper(long long a);");
    expect(out.indexOf("long long helper(long long a);")).toBeLessThan(
      out.indexOf("long long helper(long long a) {"),
    );
  });

  it("demands annotations for ambiguous printf arguments", () => {
    expect(() => emit("c", "on main\n  answer f(1)\nend main")).toThrow(/annotate/);
  });
});

describe("cpp backend", () => {
  it("emits iostream answer and vector<any> lists", () => {
    const out = emit("cpp", TYPED);
    expect(out).toContain("std::int64_t n = 3;");
    expect(out).toContain("std::cout << n << std::endl;");
    expect(emit("cpp", "put [1, 2, 3] into xs")).toContain("std::vector<std::any>{1, 2, 3}");
  });

  it("lowers find/compare string ops and value_or coalesce", () => {
    const out = emit(
      "cpp",
      "put s contains t into x\nput s starts with p into y\nput o or else d into z",
    );
    expect(out).toContain("(s).find(t) != std::string::npos");
    expect(out).toContain("(s).rfind(p, 0) == 0");
    expect(out).toContain("(o).value_or(d)");
  });
});

describe("rust backend", () => {
  it("emits let-mut with allow attributes and vec! literals", () => {
    const out = emit("rust", TYPED);
    expect(out).toContain("#![allow(non_snake_case)]");
    expect(out).toContain("let mut n: i64 = 3;");
    expect(out).toContain("n += 2;");
    expect(out).toContain('println!("{}", n);');
    expect(emit("rust", "put [1, 2, 3] into xs")).toContain("vec![1, 2, 3]");
  });

  it("uses format! concat, powf power, and starts_with", () => {
    const out = emit(
      "rust",
      'put "a" & "b" into s\nput 2 ^ 3 into x\nput s starts with p into y\nput a / b into z',
    );
    expect(out).toContain('format!("{}{}", "a", "b")');
    expect(out).toContain("((2) as f64).powf((3) as f64)");
    expect(out).toContain("s.starts_with(p)");
    expect(out).toContain("(a) as f64 / (b) as f64");
  });

  it("wraps globals in Mutex and uses closed ranges", () => {
    const out = emit(
      "rust",
      "global counter as integer = 0\non main\n  repeat with i = 1 to 3\n  end repeat\nend main",
    );
    expect(out).toContain("static counter: std::sync::Mutex<i64> = std::sync::Mutex::new(0);");
    expect(out).toContain("for i in (1)..=(3) {");
  });
});

describe("objectivec backend", () => {
  it("emits NSString literals, YES/NO, and NSLog with formats", () => {
    const out = emit(
      "objectivec",
      'on main\n  local s as string = "hi"\n  local flag as boolean = true\n  answer s\n  answer flag\nend main',
    );
    expect(out).toContain('NSString* s = @"hi";');
    expect(out).toContain("BOOL flag = YES;");
    expect(out).toContain('NSLog(@"%@", s);');
    expect(out).toContain('NSLog(@"%d", flag);');
  });
  it("wraps main in @autoreleasepool and uses Foundation string methods", () => {
    const out = emit(
      "objectivec",
      'on main\n  local s as string = "a"\n  put "a" & "b" into s\n  put s starts with "a" into p\nend main',
    );
    expect(out).toContain("@autoreleasepool {");
    expect(out).toContain('[@"a" stringByAppendingString: @"b"]');
    expect(out).toContain('[s hasPrefix: @"a"]');
  });
});
