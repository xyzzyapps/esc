/**
 * Public library surface of esc (English Syntax Compiler).
 *
 * The CLI (`src/features/cli/main.ts`) is one consumer; ML/data pipelines use
 * this entry point to parse, emit, import and measure coverage in-process:
 *
 * ```ts
 * import { importFiles, getEmitter, parseProgram } from "esc";
 * const coverage = importFiles("python", [{ path: "a.py", source }]);
 * ```
 *
 * Everything exported here is part of the supported API; deep imports into
 * `dist/features/...` are not.
 */

// -- frontend -----------------------------------------------------------------
export { parseProgram, Parser } from "./features/parser/parser.js";
export { printExpr, printProgram, printStmt, printType } from "./features/ir/printer.js";
export { typeName } from "./features/ir/nodes.js";
export type {
  EscType,
  Expr,
  GlobalDecl,
  Handler,
  Param,
  Program,
  Stmt,
} from "./features/ir/nodes.js";

// -- emitters -----------------------------------------------------------------
export { getEmitter, registeredTargets, register } from "./features/emitters/registry.js";
export type { EmittedFile, EmitOptions, Emitter, TargetId } from "./features/emitters/emitter.js";

// -- importers ----------------------------------------------------------------
export {
  type ImportOptions,
  type ImportedProgram,
  TargetImporter,
  UnmodeledError,
  type UnmodeledSpan,
} from "./features/importers/base.js";
export { getImporter, type ImportTarget, importTargets } from "./features/importers/registry.js";
export {
  type ImportCoverage,
  type ImportedFile,
  type ImportFile,
  importFiles,
} from "./features/importers/coverage.js";

// -- concept model --------------------------------------------------------------
export {
  canonicalProgram,
  CONCEPTS,
  type ConceptPacket,
  type Fidelity,
  type FidelityNote,
  sameProgram,
  stableString,
} from "./features/concepts/concepts.js";

// -- diagnostics ----------------------------------------------------------------
export { CompileError, type SourcePos } from "./shared/diagnostics.js";
