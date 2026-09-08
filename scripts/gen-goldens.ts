/**
 * Golden-file generator: writes tests/golden/<corpus>__<target>.txt for the
 * golden test. Run: npx tsx scripts/gen-goldens.ts
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { getEmitter, registeredTargets } from "../src/features/emitters/registry.js";
import { parseProgram } from "../src/features/parser/parser.js";

const CORPUS = ["corpus/demo.esc", "corpus/fib.esc", "corpus/control.esc", "corpus/dict.esc"];
const TARGETS = registeredTargets();

mkdirSync("tests/golden", { recursive: true });
let count = 0;
for (const corpus of CORPUS) {
  const stem = corpus
    .split("/")
    .pop()!
    .replace(/\.esc$/, "");
  for (const target of TARGETS) {
    try {
      const files = getEmitter(target).emit(parseProgram(readFileSync(corpus, "utf8")));
      const text = files.map((f) => `--- ${f.path}\n${f.content}`).join("\n");
      writeFileSync(join("tests/golden", `${stem}__${target}.txt`), text);
      count++;
    } catch {
      // out-of-subset targets are covered by structured-error tests instead
    }
  }
}
console.log(`wrote ${count} golden files`);
