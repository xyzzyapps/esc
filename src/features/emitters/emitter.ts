/**
 * Emitter contracts: every target language implements `Emitter`.
 *
 * Architecture (Phase 3): backends are vertical slices under
 * `src/features/emitters/<target>/`. Shared machinery (CodeWriter,
 * precedence-driven parenthesization, temp naming, shim preamble
 * accumulation) lives in `base/`. Backends own:
 *   - operator specs (token/prec/associativity per MATRIX-OPERATORS)
 *   - statement shapes (loops per MATRIX-LOOPS, handlers per
 *     MATRIX-FUNCTIONS)
 *   - type + literal rendering (MATRIX-TYPES)
 *   - the shim preamble policy (C/OC/Rust dynamic containers)
 */
import type { Program } from "../ir/nodes.js";

/** Canonical target ids; a new target = new id + new backend + matrix rows. */
export type TargetId =
  | "c"
  | "cpp"
  | "python"
  | "haskell"
  | "php"
  | "java"
  | "rust"
  | "sql"
  | "javascript"
  | "csharp"
  | "swift"
  | "go"
  | "dart"
  | "typescript"
  | "lisp"
  | "mathematica"
  | "matlab"
  | "objectivec"
  | "lua"
  | "r";

export interface EmittedFile {
  /** Relative output path, e.g. "main.c" or "addNumbers.m". */
  path: string;
  content: string;
}

export interface EmitOptions {
  /** Output file base name (default "main"). */
  baseName?: string;
}

export interface Emitter {
  readonly target: TargetId;
  /** Primary file extension, e.g. "py", "c", "m" (matlab), "wl". */
  readonly extension: string;
  /** True if this target requires explicit types (no local inference). */
  readonly needsTypes: boolean;
  emit(program: Program, options?: EmitOptions): EmittedFile[];
}
