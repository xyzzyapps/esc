/**
 * esc IR: the target-agnostic, typed AST every backend lowers from.
 *
 * Shapes follow docs/MATRIX-CORE.md (grammar), MATRIX-OPERATORS.md §10
 * (operator precedence), MATRIX-TYPES.md §1 (type universe),
 * MATRIX-LOOPS.md §1 (loop forms) and MATRIX-FUNCTIONS.md §1 (handlers).
 *
 * Every node carries a SourcePos so diagnostics and emission spans stay
 * precise. Integer literals are `bigint` so 64-bit values survive the
 * pipeline without binary64 rounding.
 */
import type { SourcePos } from "../../shared/diagnostics.js";
export { pos } from "../../shared/diagnostics.js";
export type { SourcePos };

// ---------------------------------------------------------------------------
// Types (MATRIX-TYPES.md §1)
// ---------------------------------------------------------------------------

export type ScalarTypeName = "integer" | "real" | "boolean" | "string" | "missing";

export interface RecordField {
  name: string;
  type: EscType;
}

export type EscType =
  | { kind: "scalar"; name: ScalarTypeName }
  | { kind: "list"; of: EscType }
  | { kind: "dictionary"; key: EscType; value: EscType }
  | { kind: "optional"; of: EscType }
  | { kind: "record"; fields: RecordField[] };

// ---------------------------------------------------------------------------
// Operators (MATRIX-OPERATORS.md §9/§10 — canonical, post-normalization)
// ---------------------------------------------------------------------------

export type BinaryOp =
  // arithmetic
  | "+"
  | "-"
  | "*"
  | "realdiv"
  | "intdiv"
  | "mod"
  | "pow"
  // string
  | "concat"
  | "contains"
  | "startsWith"
  | "endsWith"
  // bitwise (word forms only — symbolic & and ^ are concat and pow)
  | "band"
  | "bor"
  | "bxor"
  | "shl"
  | "shr"
  // comparison
  | "=="
  | "!="
  | "<"
  | ">"
  | "<="
  | ">="
  // logical + coalesce
  | "and"
  | "or"
  | "coalesce";

export type UnaryOp = "neg" | "not" | "bnot";

// ---------------------------------------------------------------------------
// Expressions
// ---------------------------------------------------------------------------

export interface Pos {
  readonly pos: SourcePos;
}

export type Expr =
  | (Pos & { kind: "IntLit"; value: bigint })
  | (Pos & { kind: "RealLit"; value: number })
  | (Pos & { kind: "BoolLit"; value: boolean })
  | (Pos & { kind: "StrLit"; value: string })
  | (Pos & { kind: "MissingLit" })
  | (Pos & { kind: "Ident"; name: string })
  | (Pos & { kind: "Binary"; op: BinaryOp; left: Expr; right: Expr })
  | (Pos & { kind: "Unary"; op: UnaryOp; operand: Expr })
  | (Pos & { kind: "Call"; name: string; args: Expr[] })
  | (Pos & { kind: "Index"; base: Expr; index: Expr })
  | (Pos & { kind: "Member"; obj: Expr; name: string })
  | (Pos & { kind: "IfExpr"; cond: Expr; then: Expr; else: Expr })
  | (Pos & { kind: "ListLit"; items: Expr[] })
  | (Pos & { kind: "DictLit"; entries: { key: Expr; value: Expr }[] })
  | (Pos & { kind: "RecordLit"; fields: { name: string; value: Expr }[] })
  | (Pos & { kind: "Coerce"; expr: Expr; to: EscType })
  | (Pos & { kind: "AskExpr"; prompt: Expr });

// Valid put/assign targets: variables, indexed elements, record members.
export type AssignTarget = Expr & ({ kind: "Ident" } | { kind: "Index" } | { kind: "Member" });

// ---------------------------------------------------------------------------
// Statements
// ---------------------------------------------------------------------------

export type PutMode = "into" | "after" | "before";
export type ArithCmdOp = "add" | "subtract" | "multiply" | "divide";

export type Stmt =
  | (Pos & { kind: "Put"; value: Expr; target: AssignTarget; mode: PutMode })
  | (Pos & { kind: "Arith"; op: ArithCmdOp; value: Expr; target: AssignTarget })
  | (Pos & { kind: "Assign"; target: AssignTarget; value: Expr })
  | (Pos & {
      kind: "If";
      cond: Expr;
      then: Stmt[];
      elseIfs: { cond: Expr; body: Stmt[] }[];
      elseBody: Stmt[];
    })
  | (Pos & {
      kind: "RepeatRange";
      varName: string;
      from: Expr;
      to: Expr;
      step?: Expr;
      body: Stmt[];
    })
  | (Pos & { kind: "RepeatWhile"; cond: Expr; body: Stmt[] })
  | (Pos & { kind: "RepeatUntil"; cond: Expr; body: Stmt[] })
  | (Pos & { kind: "RepeatForever"; body: Stmt[] })
  | (Pos & { kind: "RepeatIn"; varName: string; list: Expr; body: Stmt[] })
  | (Pos & { kind: "RepeatTimes"; count: Expr; body: Stmt[] })
  | (Pos & { kind: "ExitRepeat" })
  | (Pos & { kind: "NextRepeat" })
  | (Pos & { kind: "LocalDecl"; name: string; type?: EscType; init?: Expr })
  | (Pos & { kind: "GlobalUse"; names: string[] })
  | (Pos & { kind: "Return"; value?: Expr })
  | (Pos & { kind: "ExitHandler" })
  | (Pos & { kind: "Answer"; value: Expr })
  | (Pos & { kind: "ExprStmt"; expr: Expr });

// ---------------------------------------------------------------------------
// Declarations and program
// ---------------------------------------------------------------------------

export interface Param {
  name: string;
  type?: EscType;
  pos: SourcePos;
}

export interface Handler {
  name: string;
  params: Param[];
  returns?: EscType;
  body: Stmt[];
  isMain: boolean;
  pos: SourcePos;
}

export interface GlobalDecl {
  name: string;
  type?: EscType;
  init?: Expr;
  pos: SourcePos;
}

export interface Program {
  globals: GlobalDecl[];
  handlers: Handler[];
}

// ---------------------------------------------------------------------------
// Constructors (keep parser code terse and positions mandatory)
// ---------------------------------------------------------------------------

export const typeHelpers = {
  integer: (): EscType => ({ kind: "scalar", name: "integer" }),
  real: (): EscType => ({ kind: "scalar", name: "real" }),
  boolean: (): EscType => ({ kind: "scalar", name: "boolean" }),
  string: (): EscType => ({ kind: "scalar", name: "string" }),
  missing: (): EscType => ({ kind: "scalar", name: "missing" }),
  list: (of: EscType): EscType => ({ kind: "list", of }),
  dictionary: (key: EscType, value: EscType): EscType => ({ kind: "dictionary", key, value }),
  optional: (of: EscType): EscType => ({ kind: "optional", of }),
  record: (fields: RecordField[]): EscType => ({ kind: "record", fields }),
};

/** Human-readable type name for diagnostics. */
export function typeName(t: EscType): string {
  switch (t.kind) {
    case "scalar":
      return t.name;
    case "list":
      return `list of ${typeName(t.of)}`;
    case "dictionary":
      return `dictionary of ${typeName(t.key)} to ${typeName(t.value)}`;
    case "optional":
      return `optional of ${typeName(t.of)}`;
    case "record":
      return `record with (${t.fields.map((f) => `${f.name} as ${typeName(f.type)}`).join(", ")})`;
  }
}
