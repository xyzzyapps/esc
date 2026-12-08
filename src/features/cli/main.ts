#!/usr/bin/env node
/**
 * esc CLI.
 *
 *   esc corpus/demo.esc -t python,go,c --out out --verbose   (emit)
 *   esc demo.py --from python                                 (import to English)
 *   esc a.py b.py --from python --report                       (coverage)
 *
 * Errors exit non-zero with a formatted diagnostic (file:line:col + caret).
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { Command } from "commander";
import { CompileError } from "../../shared/diagnostics.js";
import { configureLogger, log } from "../../shared/logger.js";
import type { TargetId } from "../emitters/emitter.js";
import { getEmitter, registeredTargets } from "../emitters/registry.js";
import { type ImportCoverage, type ImportFile, importFiles } from "../importers/coverage.js";
import { type ImportTarget, importTargets } from "../importers/registry.js";
import { parseProgram } from "../parser/parser.js";

const require = createRequire(import.meta.url);
const pkg = require("../../../package.json") as { version: string };

interface CliOptions {
  targets: string;
  out: string;
  from?: string;
  report?: boolean;
  list?: boolean;
  verbose?: boolean;
}

export function buildCli(): Command {
  const program = new Command();
  program
    .name("esc")
    .description("English Syntax Compiler: transpile English-like source to 20 target languages")
    .version(pkg.version)
    .argument("[sources...]", "one .esc file to emit, or target-language files to import")
    .option("-t, --targets <langs>", "comma-separated target languages", "python")
    .option(
      "-f, --from <target>",
      `import target language to English (${importTargets.join(", ")})`,
    )
    .option("--report", "with --from: print import coverage instead of English")
    .option("--out <dir>", "output directory", "out")
    .option("--list", "list registered targets and exit")
    .option("--verbose", "verbose logging")
    .action(run);
  return program;
}

function run(sources: string[], opts: CliOptions): void {
  configureLogger(opts.verbose || process.env.ESC_VERBOSE === "1" ? "debug" : "info");

  if (opts.list) {
    log.success(`registered targets: ${registeredTargets().join(", ")}`);
    return;
  }

  if (sources.length === 0) {
    log.error("missing source file (use --list to see the registered targets)");
    process.exitCode = 1;
    return;
  }

  if (opts.from) {
    runImport(sources, opts);
    return;
  }

  if (opts.report) {
    log.error("--report requires --from <target>");
    process.exitCode = 1;
    return;
  }
  if (sources.length !== 1) {
    log.error("emission takes exactly one source file (use --from to import many)");
    process.exitCode = 1;
    return;
  }
  runEmit(sources[0]!, opts);
}

// -- emit: esc -> targets -------------------------------------------------------

function runEmit(source: string, opts: CliOptions): void {
  if (!existsSync(source)) {
    log.error(`source file not found: ${source}`);
    process.exitCode = 1;
    return;
  }

  let program: ReturnType<typeof parseProgram>;
  try {
    log.phase(`parsing ${source}`);
    program = parseProgram(readFileSync(source, "utf8"));
  } catch (e) {
    if (e instanceof CompileError) {
      log.error(`${source}:${e.format()}`);
      process.exitCode = 1;
      return;
    }
    throw e;
  }

  const requested = opts.targets
    .split(",")
    .map((t) => t.trim())
    .filter(Boolean);
  const known = new Set<string>(registeredTargets());
  const unknown = requested.filter((t) => !known.has(t));
  if (unknown.length > 0) {
    log.error(
      `unknown target(s): ${unknown.join(", ")}; registered targets: ${registeredTargets().join(", ")}`,
    );
    process.exitCode = 1;
    return;
  }

  let hadError = false;
  const written: string[] = [];
  for (const t of requested as TargetId[]) {
    try {
      log.phase(`emitting ${t}`);
      const files = getEmitter(t).emit(program, { baseName: baseOf(source) });
      mkdirSync(opts.out, { recursive: true });
      const dir = join(opts.out, t);
      mkdirSync(dir, { recursive: true });
      for (const f of files) {
        const path = join(dir, f.path);
        writeFileSync(path, f.content);
        written.push(path);
        log.trace(`wrote ${path}`);
      }
    } catch (e) {
      hadError = true;
      if (e instanceof CompileError) log.error(`${source}:${e.format()}`);
      else log.error(`${t}: ${(e as Error).message}`);
    }
  }

  if (hadError) {
    process.exitCode = 1;
    return;
  }
  log.success(`wrote ${written.length} file(s) to ${opts.out}/`);
}

// -- import: targets -> English ------------------------------------------------

function runImport(sources: string[], opts: CliOptions): void {
  const target = opts.from!;
  if (!importTargets.includes(target as ImportTarget)) {
    log.error(`unknown import target '${target}'; available: ${importTargets.join(", ")}`);
    process.exitCode = 1;
    return;
  }

  const inputs: ImportFile[] = [];
  for (const p of sources) {
    if (!existsSync(p)) {
      log.error(`source file not found: ${p}`);
      process.exitCode = 1;
      return;
    }
    inputs.push({ path: p, source: readFileSync(p, "utf8") });
  }

  const coverage = importFiles(target as ImportTarget, inputs, { tolerant: true });
  if (opts.report) {
    printReport(coverage);
    if (coverage.acceptanceRate < 1) process.exitCode = 1;
    return;
  }

  for (const f of coverage.byFile) {
    if (inputs.length > 1) console.log(`--- ${f.path}`);
    if (!f.accepted) {
      log.error(`${f.path}: ${f.error ?? "rejected"}`);
      process.exitCode = 1;
      continue;
    }
    process.stdout.write(f.english);
  }
}

function printReport(c: ImportCoverage): void {
  log.success(`import coverage: ${c.target}`);
  const pct = (c.acceptanceRate * 100).toFixed(0);
  console.log(`files: ${c.files}  accepted: ${c.accepted}/${c.files} (${pct}%)`);
  console.log(`modeled statements: ${c.statements}`);
  console.log(`unmodeled spans: ${c.unmodeled}`);
  for (const [concept, n] of Object.entries(c.byConcept).sort((a, b) => b[1] - a[1])) {
    console.log(`  ${concept}: ${n}`);
  }
  for (const f of c.byFile) {
    if (!f.accepted) console.log(`  rejected: ${f.path} - ${f.error}`);
  }
}

function baseOf(source: string): string {
  const name = source.replace(/\\/g, "/").split("/").pop() ?? "main";
  return name.replace(/\.[^.]+$/, "") || "main";
}

// Run when executed directly (bin shim or `node --import tsx ...`).
const entry = process.argv[1];
if (entry && import.meta.url === pathToFileURL(entry).href) {
  buildCli()
    .parseAsync(process.argv)
    .catch((e: unknown) => {
      log.error(e instanceof Error ? e.message : String(e));
      process.exitCode = 1;
    });
}
