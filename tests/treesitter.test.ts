import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
/**
 * Tree-sitter validation: emitted output for targets with an installed
 * grammar must parse cleanly (the grammar-first correctness contract).
 * Validation runs in a child process (scripts/ts-validate.cjs) because the
 * native tree-sitter addons misbehave under vitest's module runner.
 */
import { describe, expect, it } from "vitest";
import { getEmitter } from "../src/features/emitters/registry.js";
import { parseProgram } from "../src/features/parser/parser.js";

const GRAMMAR_TARGETS = [
  "c",
  "python",
  "javascript",
  "typescript",
  "go",
  "java",
  "php",
  "csharp",
  "swift",
  "r",
  "rust",
];
const CORPUS = ["corpus/fib.esc", "corpus/control.esc", "corpus/demo.esc", "corpus/dict.esc"];

/** Returns true if the grammar for `target` loads in plain node. */
function grammarAvailable(target: string): boolean {
  try {
    execFileSync("node", ["scripts/ts-validate.cjs", target], { input: "", encoding: "utf8" });
    return true;
  } catch (e) {
    const err = e as { stderr?: string };
    if ((err.stderr || "").includes("LOADFAIL")) return false;
    return true; // loads; parse errors are the test's business
  }
}

/** Validate `code` for `target` via the child-process helper. Throws with diagnostic on parse error. */
function validate(target: string, code: string): void {
  try {
    const out = execFileSync("node", ["scripts/ts-validate.cjs", target], {
      input: code,
      encoding: "utf8",
      stdio: ["pipe", "pipe", "pipe"],
    });
    expect(out.trim()).toBe("OK");
  } catch (e) {
    const err = e as { stderr?: string; stdout?: string; message: string };
    const detail = (err.stderr || err.stdout || err.message).trim();
    if (detail.startsWith("LOADFAIL")) {
      throw new Error(`grammar unavailable: ${detail}`);
    }
    throw new Error(detail);
  }
}

describe("tree-sitter grammar validation", () => {
  for (const target of GRAMMAR_TARGETS) {
    const ok = grammarAvailable(target);
    for (const corpus of CORPUS) {
      it.runIf(ok)(`${corpus} → ${target} parses cleanly`, () => {
        const program = parseProgram(readFileSync(corpus, "utf8"));
        const files = getEmitter(target as never).emit(program);
        expect(files.length).toBeGreaterThan(0);
        for (const f of files) {
          // The vendored C shim header uses type-argument macro invocations,
          // which are preprocessor syntax tree-sitter cannot model; it is
          // validated by the gcc compile/run corpus test instead.
          if (f.path.endsWith("esc_shim.h")) continue;
          expect(() => validate(target, f.content), `${target}/${f.path}`).not.toThrow();
        }
      });
    }
  }
});
