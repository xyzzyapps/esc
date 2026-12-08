/**
 * CLI end-to-end tests: argument handling and output layout, run through
 * the real entry point in a child process (`node --import tsx main.ts`).
 * Files are written under out/ (gitignored).
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { describe, expect, it } from "vitest";

const CLI = ["--import", "tsx", "src/features/cli/main.ts"];
const PKG = JSON.parse(readFileSync("package.json", "utf8")) as { version: string };

function runCli(args: string[]): { out: string; status: number } {
  const r = spawnSync(process.execPath, [...CLI, ...args], { encoding: "utf8" });
  return { out: `${r.stdout ?? ""}${r.stderr ?? ""}`, status: r.status ?? 1 };
}

describe("esc CLI", () => {
  it("--list works without a source file", () => {
    const { out, status } = runCli(["--list"]);
    expect(status).toBe(0);
    expect(out).toContain("registered targets:");
    expect(out).toContain("python");
    expect(out).toContain("r");
  });

  it("fails clearly without a source file", () => {
    const { out, status } = runCli([]);
    expect(status).toBe(1);
    expect(out).toContain("missing source file");
  });

  it("rejects unknown targets with the registered list", () => {
    const { out, status } = runCli(["corpus/fib.esc", "-t", "python,nope"]);
    expect(status).toBe(1);
    expect(out).toContain("unknown target(s): nope");
    expect(out).toContain("registered targets:");
  });

  it("compiles the corpus into <out>/<target>/", () => {
    const out = "out/cli-test";
    rmSync(out, { recursive: true, force: true });
    const r = runCli(["corpus/fib.esc", "-t", "python,c", "--out", out]);
    expect(r.status, r.out).toBe(0);
    expect(existsSync(`${out}/python/fib.py`)).toBe(true);
    expect(existsSync(`${out}/c/fib.c`)).toBe(true);
    expect(existsSync(`${out}/c/esc_shim.h`)).toBe(true);
  });

  it("--version matches package.json", () => {
    const { out, status } = runCli(["--version"]);
    expect(status).toBe(0);
    expect(out.trim()).toBe(PKG.version);
  });

  it("imports target source to English with --from", () => {
    const { out, status } = runCli(["tests/fixtures/imports/mixed.py", "--from", "python"]);
    expect(status).toBe(0);
    expect(out).toContain("on add a, b");
    expect(out).toContain("end risky");
  });

  it("prints 100% import coverage with --from and --report", () => {
    const { out, status } = runCli([
      "tests/fixtures/imports/mixed.py",
      "--from",
      "python",
      "--report",
    ]);
    expect(status).toBe(0);
    expect(out).toContain("accepted: 1/1 (100%)");
    expect(out).toContain("unmodeled spans:");
  });

  it("rejects unknown import targets", () => {
    const { out, status } = runCli(["corpus/fib.esc", "--from", "rust"]);
    expect(status).toBe(1);
    expect(out).toContain("unknown import target 'rust'");
    expect(out).toContain("available: python, javascript, go");
  });

  it("refuses to emit several source files at once", () => {
    const { out, status } = runCli(["corpus/fib.esc", "corpus/demo.esc"]);
    expect(status).toBe(1);
    expect(out).toContain("exactly one source file");
  });
});
