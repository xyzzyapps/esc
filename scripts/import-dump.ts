/** Debug: import a target source file and print the esc rendering (dev tool). */
import { readFileSync } from "node:fs";
import { printProgram } from "../src/features/ir/printer.js";
import { PythonImporter } from "../src/features/importers/python.js";
import { JavaScriptImporter } from "../src/features/importers/javascript.js";

const src = readFileSync(process.argv[3] ?? "out/rt/python/demo.py", "utf8");
const target = process.argv[2] ?? "python";
const importer = target === "javascript" ? new JavaScriptImporter() : new PythonImporter();
const { program, notes } = importer.import(src);
console.log(printProgram(program));
console.log("--- notes ---");
for (const n of notes) console.log(`${n.tier} ${n.concept}: ${n.message}`);
