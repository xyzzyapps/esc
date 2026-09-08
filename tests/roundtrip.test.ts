import { readFileSync } from "node:fs";
/**
 * Tier-A round-trip contract (CONCEPTS.md §3): for every corpus program p
 * and importer-covered target t,  N(IR(import_t(E_t(p)))) == N(IR(p)).
 * The comparison is structural on canonical forms (positions stripped,
 * sugar collapsed, literals folded).
 */
import { describe, expect, it } from "vitest";
import { sameProgram } from "../src/features/concepts/concepts.js";
import { getEmitter } from "../src/features/emitters/registry.js";
import { GoImporter } from "../src/features/importers/go.js";
import { JavaScriptImporter } from "../src/features/importers/javascript.js";
import { PythonImporter } from "../src/features/importers/python.js";
import { printProgram } from "../src/features/ir/printer.js";
import { parseProgram } from "../src/features/parser/parser.js";

const CORPUS = ["corpus/fib.esc", "corpus/control.esc", "corpus/demo.esc", "corpus/dict.esc"];

const IMPORTERS: Record<
  string,
  () => { import(src: string): { program: import("../src/features/ir/nodes.js").Program } }
> = {
  python: () => new PythonImporter(),
  javascript: () => new JavaScriptImporter(),
  go: () => new GoImporter(),
};

function roundTrip(target: string, corpus: string): { ok: boolean; detail: string } {
  const p = parseProgram(readFileSync(corpus, "utf8"));
  const files = getEmitter(target as never).emit(p);
  const text = files.map((f) => f.content).join("\n\n");
  const { program } = IMPORTERS[target]!().import(text);
  const ok = sameProgram(program, p);
  const detail = ok
    ? ""
    : `--- esc from IR\n${printProgram(program)}\n--- original esc\n${printProgram(p)}`;
  return { ok, detail };
}

describe("tier-A round-trip", () => {
  for (const target of Object.keys(IMPORTERS)) {
    for (const corpus of CORPUS) {
      it(`${corpus} → ${target} → esc (IR-identical)`, () => {
        const r = roundTrip(target, corpus);
        if (!r.ok) expect.fail(r.detail);
      });
    }
  }
});
