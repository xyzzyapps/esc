/**
 * Importer coverage contract: grammar-valid source is accepted 100% in
 * tolerant mode (unmodeled spans reported, never thrown), strict mode still
 * raises the first UnmodeledError, and the batch coverage API aggregates.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { UnmodeledError } from "../src/features/importers/base.js";
import { importFiles } from "../src/features/importers/coverage.js";
import { type ImportTarget, getImporter } from "../src/features/importers/registry.js";
import * as esc from "../src/index.js";

const FIXTURES: Record<ImportTarget, string> = {
  python: "tests/fixtures/imports/mixed.py",
  javascript: "tests/fixtures/imports/mixed.js",
  go: "tests/fixtures/imports/mixed.go",
};

describe("tolerant import", () => {
  for (const [target, path] of Object.entries(FIXTURES) as [ImportTarget, string][]) {
    it(`${target}: accepts grammar-valid source with unmodeled spans`, () => {
      const src = readFileSync(path, "utf8");
      const res = getImporter(target).import(src, { tolerant: true });
      expect(res.notes.some((n) => n.tier === "unmodeled")).toBe(true);
      expect(res.unmodeled.length).toBeGreaterThan(0);
      expect(res.unmodeled[0]!.pos.line).toBeGreaterThanOrEqual(1);
      // partial English is still produced, not an empty failure
      expect(esc.printProgram(res.program).length).toBeGreaterThan(0);
    });

    it(`${target}: strict mode still raises on the first unmodeled construct`, () => {
      expect(() => getImporter(target).import(readFileSync(path, "utf8"))).toThrow(UnmodeledError);
    });
  }

  it("reports 100% syntactic acceptance for the fixture corpus", () => {
    for (const [target, path] of Object.entries(FIXTURES) as [ImportTarget, string][]) {
      const cov = importFiles(target, [{ path, source: readFileSync(path, "utf8") }]);
      expect(cov.acceptanceRate, target).toBe(1);
      expect(cov.accepted).toBe(cov.files);
      expect(cov.byFile[0]!.accepted).toBe(true);
    }
  });

  it("aggregates the unmodeled histogram by concept", () => {
    const path = FIXTURES.python;
    const cov = importFiles("python", [{ path, source: readFileSync(path, "utf8") }]);
    expect(Object.keys(cov.byConcept).length).toBeGreaterThan(0);
    const total = Object.values(cov.byConcept).reduce((a, b) => a + b, 0);
    expect(total).toBe(cov.unmodeled);
    expect(cov.statements).toBeGreaterThan(0);
  });

  it("keeps a fully modeled file at zero unmodeled spans", () => {
    const cov = importFiles("python", [{ path: "ok.py", source: "x = 1 + 2\n" }]);
    expect(cov.acceptanceRate).toBe(1);
    expect(cov.unmodeled).toBe(0);
    expect(cov.byConcept).toEqual({});
  });

  it("rejects source that does not parse instead of pretending it was accepted", () => {
    const cov = importFiles("python", [{ path: "bad.py", source: "def broken(:\n" }]);
    expect(cov.acceptanceRate).toBe(0);
    expect(cov.byFile[0]!.accepted).toBe(false);
    expect(cov.byFile[0]!.error).toMatch(/does not parse/);
  });
});

describe("importer registry and library surface", () => {
  it("lists the targets with importers", () => {
    expect(esc.importTargets).toEqual(["python", "javascript", "go"]);
  });

  it("rejects unknown import targets with the list", () => {
    expect(() => getImporter("rust")).toThrow(
      /no importer for target 'rust'; available: python, javascript, go/,
    );
  });

  it("exposes the public API from the package entry point", () => {
    expect(typeof esc.parseProgram).toBe("function");
    expect(typeof esc.getEmitter).toBe("function");
    expect(typeof esc.getImporter).toBe("function");
    expect(typeof esc.importFiles).toBe("function");
    expect(esc.registeredTargets().length).toBe(20);
    expect(esc.CONCEPTS.length).toBeGreaterThan(0);
    expect(
      esc.importFiles("python", [{ path: "x.py", source: "x = 1 + 2\n" }]).acceptanceRate,
    ).toBe(1);
  });
});
