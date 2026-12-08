/**
 * C backend smoke test: the emitted C (plus esc_shim.h) must compile with a
 * real compiler and run with the expected output. Skips when gcc is not
 * installed. Artifacts go under out/ (gitignored).
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { getEmitter } from "../src/features/emitters/registry.js";
import { parseProgram } from "../src/features/parser/parser.js";

/** Prefer the documented msys2 gcc, then PATH resolution. */
function findGcc(): string | null {
  for (const candidate of ["C:/msys64/ucrt64/bin/gcc.exe", "gcc"]) {
    if (candidate.includes("/") && !existsSync(candidate)) continue;
    try {
      execFileSync(candidate, ["--version"], { stdio: "ignore" });
      return candidate;
    } catch {
      // try the next candidate
    }
  }
  return null;
}

const gcc = findGcc();

describe("C backend smoke (gcc)", () => {
  it.skipIf(!gcc)("compiles and runs corpus/fib.esc", () => {
    const out = "out/c-smoke";
    rmSync(out, { recursive: true, force: true });
    mkdirSync(out, { recursive: true });

    const files = getEmitter("c").emit(parseProgram(readFileSync("corpus/fib.esc", "utf8")), {
      baseName: "fib",
    });
    for (const f of files) writeFileSync(`${out}/${f.path}`, f.content);

    const exe = `${out}/fib${process.platform === "win32" ? ".exe" : ""}`;
    execFileSync(gcc!, ["-std=c11", "-Wall", "-o", exe, `${out}/fib.c`, "-lm"]);
    const stdout = execFileSync(exe, [], { encoding: "utf8" });
    expect(stdout.trim().split(/\r?\n/)).toEqual([
      "0",
      "1",
      "1",
      "2",
      "3",
      "5",
      "8",
      "13",
      "21",
      "34",
      "55",
    ]);
  });
});
