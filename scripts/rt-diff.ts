/** Debug: diff canonical forms of a round-trip (dev tool, not a test). */
import { readFileSync } from "node:fs";
import { canonicalProgram, stableString } from "../src/features/concepts/concepts.js";
import { getEmitter } from "../src/features/emitters/registry.js";
import { JavaScriptImporter } from "../src/features/importers/javascript.js";
import { PythonImporter } from "../src/features/importers/python.js";
import { parseProgram } from "../src/features/parser/parser.js";

const target = process.argv[2] ?? "python";
const corpus = process.argv[3] ?? "corpus/demo.esc";
const p = parseProgram(readFileSync(corpus, "utf8"));
const files = getEmitter(target as never).emit(p);
const importer = target === "javascript" ? new JavaScriptImporter() : new PythonImporter();
const { program } = importer.import(files.map((f) => f.content).join("\n\n"));
const a = stableString(canonicalProgram(program));
const b = stableString(canonicalProgram(p));
for (let i = 0; i < Math.min(a.length, b.length); i++) {
  if (a[i] !== b[i]) {
    console.log("IMP:", a.slice(Math.max(0, i - 80), i + 160));
    console.log("ORG:", b.slice(Math.max(0, i - 80), i + 160));
    break;
  }
}
if (a.length !== b.length) console.log("len", a.length, b.length);
else console.log(a === b ? "SAME" : "?");
