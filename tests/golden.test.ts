import { existsSync, readFileSync, writeFileSync } from "node:fs";
/**
 * Golden-file tests: emitted output for each corpus × target must match the
 * checked-in snapshot in tests/golden/. Regenerate with:
 *   npx tsx scripts/gen-goldens.ts
 * or set ESC_UPDATE_GOLDENS=1 to refresh in place.
 */
import { describe, expect, it } from "vitest";
import { getEmitter, registeredTargets } from "../src/features/emitters/registry.js";
import { parseProgram } from "../src/features/parser/parser.js";

const CORPUS = ["corpus/demo.esc", "corpus/fib.esc", "corpus/control.esc", "corpus/dict.esc"];
const UPDATE = process.env.ESC_UPDATE_GOLDENS === "1";

describe("golden snapshots", () => {
  for (const corpus of CORPUS) {
    const stem = corpus
      .split("/")
      .pop()!
      .replace(/\.esc$/, "");
    for (const target of registeredTargets()) {
      it(`${stem} → ${target}`, () => {
        const golden = `tests/golden/${stem}__${target}.txt`;
        // Targets outside a corpus program's subset have no golden file;
        // structured errors for those are asserted in corpus.test.ts.
        if (!existsSync(golden)) return;
        const files = getEmitter(target).emit(parseProgram(readFileSync(corpus, "utf8")));
        const actual = files.map((f) => `--- ${f.path}\n${f.content}`).join("\n");
        if (UPDATE) writeFileSync(golden, actual);
        expect(actual).toBe(readFileSync(golden, "utf8"));
      });
    }
  }
});
