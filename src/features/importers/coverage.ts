/**
 * Import coverage: run an importer over many files and report acceptance.
 *
 * "Coverage" here is syntactic acceptance (CONCEPTS.md §3 tier B): every
 * grammar-valid input file is imported without throwing. Semantic modeling is
 * reported separately as the unmodeled-concept histogram - a file can be
 * accepted with spans skipped, and that is visible in the numbers.
 */
import type { Program, Stmt } from "../ir/nodes.js";
import { printProgram } from "../ir/printer.js";
import type { ImportOptions } from "./base.js";
import { type ImportTarget, getImporter } from "./registry.js";

export interface ImportFile {
  path: string;
  source: string;
}

export interface ImportedFile {
  path: string;
  /** True when the importer returned (never threw) for this file. */
  accepted: boolean;
  /** esc rendering; partial when tolerant mode skipped constructs. */
  english: string;
  /** Statement count of the imported IR (modeled content). */
  statements: number;
  /** Unmodeled spans skipped in tolerant mode. */
  unmodeled: { concept: string; message: string; line: number; column: number }[];
  /** Set when the file was rejected (parse error or strict-mode unmodeled). */
  error?: string;
}

export interface ImportCoverage {
  target: ImportTarget;
  files: number;
  accepted: number;
  /** accepted / files; 1 means 100% syntactic acceptance. */
  acceptanceRate: number;
  /** Modeled statements across all imported files. */
  statements: number;
  /** Unmodeled spans across all imported files. */
  unmodeled: number;
  /** Unmodeled span count per concept packet id. */
  byConcept: Record<string, number>;
  byFile: ImportedFile[];
}

function countStmts(program: Program): number {
  let n = 0;
  const walk = (stmts: Stmt[]): void => {
    for (const s of stmts) {
      n++;
      switch (s.kind) {
        case "If":
          walk(s.then);
          for (const ei of s.elseIfs) walk(ei.body);
          walk(s.elseBody);
          break;
        case "RepeatRange":
        case "RepeatWhile":
        case "RepeatUntil":
        case "RepeatForever":
        case "RepeatIn":
        case "RepeatTimes":
          walk(s.body);
          break;
        default:
          break;
      }
    }
  };
  for (const h of program.handlers) walk(h.body);
  return n;
}

/**
 * Import `files` and aggregate the coverage. Tolerant by default: the point is
 * 100% acceptance with unmodeled spans reported, not aborting on the first
 * unsupported construct.
 */
export function importFiles(
  target: ImportTarget,
  files: ImportFile[],
  options: ImportOptions = { tolerant: true },
): ImportCoverage {
  const importer = getImporter(target);
  const byConcept: Record<string, number> = {};
  const byFile: ImportedFile[] = [];
  let statements = 0;
  let unmodeled = 0;

  for (const f of files) {
    try {
      const { program, unmodeled: spans } = importer.import(f.source, options);
      const stmts = countStmts(program);
      statements += stmts;
      unmodeled += spans.length;
      for (const s of spans) {
        byConcept[s.concept] = (byConcept[s.concept] ?? 0) + 1;
      }
      byFile.push({
        path: f.path,
        accepted: true,
        english: printProgram(program),
        statements: stmts,
        unmodeled: spans.map((s) => ({
          concept: s.concept,
          message: s.message,
          line: s.pos.line,
          column: s.pos.column,
        })),
      });
    } catch (e) {
      byFile.push({
        path: f.path,
        accepted: false,
        english: "",
        statements: 0,
        unmodeled: [],
        error: e instanceof Error ? e.message : String(e),
      });
    }
  }

  const accepted = byFile.filter((f) => f.accepted).length;
  return {
    target,
    files: files.length,
    accepted,
    acceptanceRate: files.length === 0 ? 1 : accepted / files.length,
    statements,
    unmodeled,
    byConcept,
    byFile,
  };
}
