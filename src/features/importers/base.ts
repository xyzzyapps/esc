import { createRequire } from "node:module";
/**
 * Importer framework (v1.2 concept hub, docs/CONCEPTS.md §5).
 *
 * An importer lowers target-language source into the concept IR — the
 * inverse of an emitter. Tier A (round-trip) uses importers on emitter
 * output; tier B (flagged verbalization) uses them on arbitrary target
 * code. Constructs without concept packets are recorded as unmodeled spans
 * (tolerant mode, the default for verbalization) or raise UnmodeledError
 * naming the packet id (strict mode). Smaller mismatches are recorded as
 * FidelityNotes.
 */
import Parser from "tree-sitter";
import type { Fidelity, FidelityNote } from "../concepts/concepts.js";
import type { EscType, Program } from "../ir/nodes.js";

const require = createRequire(import.meta.url);

/** Structured error for a construct outside the concept model (tier B). */
export class UnmodeledError extends Error {
  readonly concept: string;
  readonly line: number;
  readonly column: number;

  constructor(concept: string, message: string, line: number, column: number) {
    super(`${line + 1}:${column + 1} ${message}`);
    this.name = "UnmodeledError";
    this.concept = concept;
    this.line = line;
    this.column = column;
  }
}

export interface ImportOptions {
  /**
   * Never throw on grammar-valid source: an unmodeled construct is skipped,
   * recorded as a note/span, and the rest of the file still becomes English.
   * Default false (strict: the first unmodeled construct raises).
   */
  tolerant?: boolean;
}

/** A construct that could not be verbalized (tolerant mode only). */
export interface UnmodeledSpan {
  /** Concept packet id, e.g. "error.propagation". */
  concept: string;
  message: string;
  /** 1-based source position. */
  pos: { line: number; column: number };
}

export interface ImportedProgram {
  program: Program;
  notes: FidelityNote[];
  /** Constructs skipped in tolerant mode (always empty in strict mode). */
  unmodeled: UnmodeledSpan[];
}

/** TSNode type from tree-sitter (structural, avoids the private class type). */
export interface TSN {
  type: string;
  text: string;
  childCount: number;
  hasError: boolean;
  isNamed: boolean;
  child(i: number): TSN | null;
  childForFieldName(field: string): TSN | null;
  namedChild(i: number): TSN | null;
  namedChildCount: number;
  startPosition: { row: number; column: number };
}

export abstract class TargetImporter {
  abstract readonly target: string;
  protected notes: FidelityNote[] = [];
  protected unmodeledSpans: UnmodeledSpan[] = [];
  protected tolerant = false;
  private grammar: unknown | null = null;
  private parserInstance: Parser | null = null;

  /** Load the raw grammar module (must expose .language/.nodeTypeInfo). */
  protected abstract loadGrammar(): unknown;

  /** Lower a parsed source tree into IR. Throws UnmodeledError when stuck. */
  protected abstract lowerModule(root: TSN): Program;

  protected parser(): Parser {
    if (!this.parserInstance) {
      if (!this.grammar) this.grammar = this.loadGrammar();
      const p = new Parser();
      // tree-sitter's setLanguage needs the raw module (nodeTypeInfo + language)
      (p as unknown as { setLanguage(g: unknown): void }).setLanguage(this.grammar);
      this.parserInstance = p;
    }
    return this.parserInstance;
  }

  protected note(tier: Fidelity, concept: string, message: string): void {
    this.notes.push({ tier, concept, message });
  }

  protected unmodeled(concept: string, message: string, node: TSN): never {
    throw new UnmodeledError(concept, message, node.startPosition.row, node.startPosition.column);
  }

  /**
   * Run `f`; in tolerant mode an UnmodeledError is recorded as a span + note
   * and `fallback` is returned instead. Strict mode just runs `f`.
   */
  protected tryOrSkip<T>(fallback: T, f: () => T): T {
    if (!this.tolerant) return f();
    try {
      return f();
    } catch (e) {
      if (!(e instanceof UnmodeledError)) throw e;
      this.recordUnmodeled(e);
      return fallback;
    }
  }

  private recordUnmodeled(e: UnmodeledError): void {
    const pos = { line: e.line + 1, column: e.column + 1 };
    this.unmodeledSpans.push({ concept: e.concept, message: e.message, pos });
    this.notes.push({ tier: "unmodeled", concept: e.concept, message: e.message, pos });
  }

  /** Import target source into IR + fidelity notes (total on the subset). */
  import(src: string, options: ImportOptions = {}): ImportedProgram {
    this.notes = [];
    this.unmodeledSpans = [];
    this.tolerant = options.tolerant ?? false;
    const tree = this.parser().parse(src);
    const root = tree.rootNode as unknown as TSN;
    try {
      if (root.hasError) {
        this.unmodeled("parse", `source does not parse as ${this.target}; cannot verbalize`, root);
      }
      // Safety net: even if a nested site is not wrapped in tryOrSkip, a
      // grammar-valid file is accepted in tolerant mode (with a note) rather
      // than throwing.
      const program = this.tryOrSkip<Program>({ globals: [], handlers: [] }, () =>
        this.lowerModule(root),
      );
      return { program, notes: [...this.notes], unmodeled: [...this.unmodeledSpans] };
    } finally {
      // free the native tree: batch imports run this in a loop
      (tree as unknown as { delete?: () => void }).delete?.();
    }
  }

  // -- shared helpers -------------------------------------------------------

  protected field(node: TSN, name: string): TSN | null {
    return node.childForFieldName(name);
  }

  protected nth(node: TSN, i: number): TSN {
    const c = node.child(i);
    if (!c) this.unmodeled("parse", `missing child ${i} of ${node.type}`, node);
    return c;
  }

  protected typeError(t: string, node: TSN): never {
    this.unmodeled("type.model", `cannot verbalize ${this.target} type '${t}'`, node);
  }
}

/** Load a tree-sitter grammar package (raw module for setLanguage). */
export function grammarModule(pkg: string): unknown {
  return require(pkg);
}

export type { EscType, Program };
