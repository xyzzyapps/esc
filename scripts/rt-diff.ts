/** Debug: diff canonical forms of a round-trip (dev tool, not a test). */
import { readFileSync } from "node:fs";
import { parseProgram } from "../src/features/parser/parser.js";
import { getEmitter } from "../src/features/emitters/registry.js";
import { PythonImporter } from "../src/features/importers/python.js";
import { JavaScriptImporter } from "../src/features/importers/javascript.js";
import { canonicalProgram } from "../src/features/concepts/concepts.js";

const st = (v: unknown): string => {
  if (v === null || v === undefined) return "null";
  if (typeof v === "bigint") return `"${v.toString()}n"`;
  if (Array.isArray(v)) return `[${v.map(st).join(",")}]`;
  if (typeof v === "object") {
    const keys = Object.keys(v as object)
      .filter((k) => k !== "pos")
      .sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${st((v as Record<string, unknown>)[k])}`).join(",")}}`;
  }
  return JSON.stringify(v);
};

const target = process.argv[2] ?? "python";
const corpus = process.argv[3] ?? "corpus/demo.esc";
const p = parseProgram(readFileSync(corpus, "utf8"));
const files = getEmitter(target as never).emit(p);
const importer = target === "javascript" ? new JavaScriptImporter() : new PythonImporter();
const { program } = importer.import(files.map((f) => f.content).join("\n\n"));
const a = st(canonicalProgram(program));
const b = st(canonicalProgram(p));
for (let i = 0; i < Math.min(a.length, b.length); i++) {
  if (a[i] !== b[i]) {
    console.log("IMP:", a.slice(Math.max(0, i - 80), i + 160));
    console.log("ORG:", b.slice(Math.max(0, i - 80), i + 160));
    break;
  }
}
if (a.length !== b.length) console.log("len", a.length, b.length);
else console.log(a === b ? "SAME" : "?");
