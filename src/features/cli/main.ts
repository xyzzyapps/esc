/**
 * esc CLI: transpile an .esc source file to one or more target languages.
 *
 *   esc corpus/demo.esc -t python,go,c --out out --verbose
 *
 * Errors exit non-zero with a formatted diagnostic (file:line:col + caret).
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Command } from "commander";
import { CompileError } from "../../shared/diagnostics.js";
import { configureLogger, log } from "../../shared/logger.js";
import type { TargetId } from "../emitters/emitter.js";
import { getEmitter, registeredTargets } from "../emitters/registry.js";
import { parseProgram } from "../parser/parser.js";

export function buildCli(): Command {
  const program = new Command();
  program
    .name("esc")
    .description("English Syntax Compiler: transpile English-like source to 18+ target languages")
    .version("0.1.0")
    .argument("<source>", "English-like source file (.esc)")
    .option("-t, --targets <langs>", "comma-separated target languages", "python")
    .option("--out <dir>", "output directory", "out")
    .option("--list", "list registered targets and exit")
    .option("--verbose", "verbose logging")
    .action(run);
  return program;
}

function run(
  source: string,
  opts: { targets: string; out: string; list?: boolean; verbose?: boolean },
): void {
  configureLogger(opts.verbose ? "debug" : "info");

  if (opts.list) {
    log.success(`registered targets: ${registeredTargets().join(", ")}`);
    return;
  }

  // 1. read source
  if (!existsSync(source)) {
    log.error(`source file not found: ${source}`);
    process.exitCode = 1;
    return;
  }
  const src = readFileSync(source, "utf8");

  // 2. parse
  let program: ReturnType<typeof parseProgram>;
  try {
    log.phase(`parsing ${source}`);
    program = parseProgram(src);
  } catch (e) {
    if (e instanceof CompileError) {
      log.error(`${source}:${e.format()}`);
      process.exitCode = 1;
      return;
    }
    throw e;
  }

  // 3. emit per target
  const targets = opts.targets
    .split(",")
    .map((t) => t.trim())
    .filter(Boolean) as TargetId[];

  let hadError = false;
  const written: string[] = [];
  for (const t of targets) {
    try {
      log.phase(`emitting ${t}`);
      const emitter = getEmitter(t);
      const baseName = baseOf(source);
      const files = emitter.emit(program, { baseName });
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
      if (e instanceof CompileError) {
        log.error(`${source}:${e.format()}`);
      } else {
        log.error(`${t}: ${(e as Error).message}`);
      }
    }
  }

  if (hadError) {
    process.exitCode = 1;
    return;
  }
  log.success(`wrote ${written.length} file(s) to ${opts.out}/`);
}

function baseOf(source: string): string {
  const name = source.replace(/\\/g, "/").split("/").pop() ?? "main";
  return name.replace(/\.[^.]+$/, "") || "main";
}

// Run when executed directly.
if (process.argv[1]?.replace(/\\/g, "/").includes("features/cli/main")) {
  buildCli().parseAsync(process.argv);
}
