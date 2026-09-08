import { createRequire } from "node:module";
/**
 * Importer framework (v1.2 concept hub, docs/CONCEPTS.md §5).
 *
 * An importer lowers target-language source into the concept IR — the
 * inverse of an emitter. Tier A (round-trip) uses importers on emitter
 * output; tier B (flagged verbalization) uses them on arbitrary target
 * code. Constructs without concept packets raise UnmodeledError naming the
 * packet id; smaller mismatches are recorded as FidelityNotes.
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

export interface ImportedProgram {
  program: Program;
  notes: FidelityNote[];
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
  private grammar: unknown | null = null;

  /** Load the raw grammar module (must expose .language/.nodeTypeInfo). */
  protected abstract loadGrammar(): unknown;

  /** Lower a parsed source tree into IR. Throws UnmodeledError when stuck. */
  protected abstract lowerModule(root: TSN): Program;

  protected parser(): Parser {
    if (!this.grammar) this.grammar = this.loadGrammar();
    const p = new Parser();
    // tree-sitter's setLanguage needs the raw module (nodeTypeInfo + language)
    (p as unknown as { setLanguage(g: unknown): void }).setLanguage(this.grammar);
    return p;
  }

  protected note(tier: Fidelity, concept: string, message: string): void {
    this.notes.push({ tier, concept, message });
  }

  protected unmodeled(concept: string, message: string, node: TSN): never {
    throw new UnmodeledError(concept, message, node.startPosition.row, node.startPosition.column);
  }

  /** Import target source into IR + fidelity notes (total on the subset). */
  import(src: string): ImportedProgram {
    this.notes = [];
    const tree = this.parser().parse(src);
    const root = tree.rootNode as unknown as TSN;
    if (root.hasError) {
      this.unmodeled("parse", `source does not parse as ${this.target}; cannot verbalize`, root);
    }
    const program = this.lowerModule(root);
    return { program, notes: [...this.notes] };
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
