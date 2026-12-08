/**
 * BaseEmitter: shared machinery for all backends.
 *
 * The key piece is precedence-driven expression emission (MATRIX-OPERATORS
 * §10): every backend declares, per canonical esc operator, HOW it is
 * written (infix token / method call / function call) and at what
 * precedence. The base class then walks the IR and inserts parentheses
 * exactly where the target's binding differs from esc's — the failure
 * mode of naive transpilers.
 *
 * Backends customize by:
 *   - mutating `this.ops` / `this.unaries` in their constructor
 *   - overriding `emitBinaryOpCustom` for non-shapeable lowerings
 *     (e.g. Python's `a if a is not None else b` coalesce)
 *   - overriding `emitIfExprPrec` / statement emission wholesale
 */
import { CompileError } from "../../../shared/diagnostics.js";
import { log } from "../../../shared/logger.js";
import type { BinaryOp, EscType, Expr, Program, Stmt, UnaryOp } from "../../ir/nodes.js";
import { typeName } from "../../ir/nodes.js";
import type { EmitOptions, EmittedFile, TargetId } from "../emitter.js";
import type { CodeWriter } from "./writer.js";

export const PRIMARY = 100;

export type OpForm =
  | { kind: "infix"; token: string; space?: boolean; swap?: boolean }
  | { kind: "method"; name: string; swap?: boolean }
  | { kind: "call"; name: string; swap?: boolean }
  | { kind: "unsupported"; reason: string };

export interface BinarySpec {
  prec: number;
  right?: boolean;
  form: OpForm;
}

export interface UnarySpec {
  prec: number;
  form:
    | { kind: "prefix"; token: string; space?: boolean }
    | { kind: "call"; name: string }
    | { kind: "unsupported"; reason: string };
}

export abstract class BaseEmitter implements EmitterContract {
  abstract readonly target: TargetId;
  abstract readonly extension: string;
  abstract readonly needsTypes: boolean;

  /** Per-operator emission specs; backends adjust in their constructors. */
  protected ops: Map<BinaryOp, BinarySpec> = new Map();
  protected unaries: Map<UnaryOp, UnarySpec> = new Map();

  /** Accumulated shim preamble lines (emitted before the program body). */
  protected shim: string[] = [];

  /** Best-effort static types for dynamic targets (R/Lua 1-based index lowering). */
  protected readonly valueTypes = new Map<string, EscType>();

  /** Record a variable's type from an annotation or an obvious literal init. */
  protected noteValueType(name: string, type: EscType | undefined, init?: Expr): void {
    if (type) {
      this.valueTypes.set(name, type);
      return;
    }
    if (this.valueTypes.has(name)) return;
    if (init?.kind === "DictLit") {
      this.valueTypes.set(name, {
        kind: "dictionary",
        key: { kind: "scalar", name: "missing" },
        value: { kind: "scalar", name: "missing" },
      });
    } else if (init?.kind === "ListLit") {
      this.valueTypes.set(name, { kind: "list", of: { kind: "scalar", name: "missing" } });
    }
  }

  /** Copy of `env` for per-handler scoping (push), and restore (pop). */
  protected snapshotValueTypes(): Map<string, EscType> {
    return new Map(this.valueTypes);
  }

  protected restoreValueTypes(env: Map<string, EscType>): void {
    this.valueTypes.clear();
    for (const [k, v] of env) this.valueTypes.set(k, v);
  }

  /** Counter for emitter temporaries (`esc` prefix is reserved in esc source). */
  private tempCounter = 0;

  protected constructor() {
    this.initDefaultSpecs();
  }

  // -- contract -------------------------------------------------------------

  abstract emit(program: Program, options?: EmitOptions): EmittedFile[];

  // -- default operator table (MATRIX-OPERATORS.md §10 precedence) -----------

  private initDefaultSpecs(): void {
    const set = (op: BinaryOp, prec: number, token: string, extra?: Partial<BinarySpec>): void => {
      this.ops.set(op, { prec, form: { kind: "infix", token, space: true }, ...extra });
    };
    set("+", 60, "+");
    set("-", 60, "-");
    set("*", 70, "*");
    set("realdiv", 70, "/");
    set("intdiv", 70, "div");
    set("mod", 70, "%");
    set("pow", 80, "^", { right: true });
    set("concat", 60, "&");
    set("contains", 40, "contains");
    set("startsWith", 40, "starts with");
    set("endsWith", 40, "ends with");
    set("band", 25, "&");
    set("bor", 25, "|");
    set("bxor", 25, "^");
    set("shl", 55, "<<");
    set("shr", 55, ">>");
    set("==", 30, "==");
    set("!=", 30, "!=");
    set("<", 40, "<");
    set(">", 40, ">");
    set("<=", 40, "<=");
    set(">=", 40, ">=");
    set("and", 20, "and");
    set("or", 15, "or");
    set("coalesce", 15, "??");
    this.unaries.set("neg", { prec: 90, form: { kind: "prefix", token: "-" } });
    this.unaries.set("not", { prec: 90, form: { kind: "prefix", token: "not", space: true } });
    this.unaries.set("bnot", { prec: 90, form: { kind: "prefix", token: "~" } });
  }

  protected setOp(op: BinaryOp, spec: Partial<BinarySpec> & { form: OpForm; prec: number }): void {
    this.ops.set(op, { right: false, ...spec });
  }

  protected setUnary(op: UnaryOp, spec: UnarySpec): void {
    this.unaries.set(op, spec);
  }

  /** Precedence of conditional expressions in this target (default low). */
  protected ifExprPrec(): number {
    return 1;
  }

  /** Coercion binding strength (postfix-level by default). */
  protected coercePrec(): number {
    return 90;
  }

  /** Hook for backends with non-shapeable operator lowerings. */
  protected emitBinaryOpCustom(
    _op: BinaryOp,
    _left: Expr,
    _right: Expr,
    _minPrec: number,
  ): string | null {
    return null;
  }

  /** Hook for backends with non-shapeable unary lowerings. */
  protected emitUnaryOpCustom(_op: UnaryOp, _operand: Expr, _minPrec: number): string | null {
    return null;
  }

  // -- expression emission ----------------------------------------------------

  /** Emit `e` such that it binds at least as tightly as `minPrec`. */
  protected emitExpr(e: Expr, minPrec = 0): string {
    const text = this.emitExprInner(e);
    return this.precOf(e) < minPrec ? `(${text})` : text;
  }

  private emitExprInner(e: Expr): string {
    log.trace(`emit ${this.target}: ${e.kind}`);
    switch (e.kind) {
      case "IntLit":
        return this.intLiteral(e.value);
      case "RealLit":
        return this.realLiteral(e.value);
      case "BoolLit":
        return this.boolLiteral(e.value);
      case "StrLit":
        return this.stringLiteral(e.value);
      case "MissingLit":
        return this.missingLiteral();
      case "Ident":
        return this.ident(e.name);
      case "Binary":
        return this.emitBinary(e.op, e.left, e.right);
      case "Unary":
        return this.emitUnary(e.op, e.operand);
      case "Call":
        return `${this.funcIdent(e.name)}(${e.args.map((a) => this.emitExpr(a)).join(", ")})`;
      case "Index":
        return this.indexRead(e);
      case "Member":
        return this.memberForm(this.emitExpr(e.obj, PRIMARY), this.ident(e.name));
      case "IfExpr":
        return this.emitIfExpr(e);
      case "ListLit":
        return this.listLiteral(e.items);
      case "DictLit":
        return this.dictLiteral(e.entries);
      case "RecordLit":
        return this.recordLiteral(e.fields);
      case "Coerce":
        return this.emitCoerce(e);
      case "AskExpr":
        return this.emitAsk(e.prompt);
    }
  }

  /** Hook for method-form operators: ObjC overrides for bracket syntax. */
  protected methodCall(recv: string, name: string, arg: string): string {
    return `${recv}${this.memberAccess()}${this.funcIdent(name)}(${arg})`;
  }

  private emitBinary(op: BinaryOp, left: Expr, right: Expr): string {
    const custom = this.emitBinaryOpCustom(op, left, right, this.ops.get(op)?.prec ?? 0);
    if (custom !== null) return custom;
    const spec = this.ops.get(op);
    if (!spec)
      throw new CompileError(`no spec for operator '${op}' in target ${this.target}`, left.pos);
    const { form, prec, right: rightAssoc } = spec;

    if (form.kind === "unsupported") {
      throw new CompileError(
        `operator '${op}' not supported for target ${this.target}: ${form.reason}`,
        left.pos,
      );
    }

    if (form.kind === "infix") {
      const leftReq = rightAssoc ? prec + 1 : prec;
      const rightReq = rightAssoc ? prec : prec + 1;
      const sp = form.space ? " " : "";
      if (form.swap) {
        const r = this.emitExpr(right, leftReq);
        const l = this.emitExpr(left, rightReq);
        return `${r}${sp}${form.token}${sp}${l}`;
      }
      const l = this.emitExpr(left, leftReq);
      const r = this.emitExpr(right, rightReq);
      return `${l}${sp}${form.token}${sp}${r}`;
    }
    if (form.kind === "method") {
      const recv = form.swap ? right : left;
      const arg = form.swap ? left : right;
      return this.methodCall(this.emitExpr(recv, PRIMARY), form.name, this.emitExpr(arg));
    }
    // call form
    const a = form.swap ? right : left;
    const b = form.swap ? left : right;
    return `${this.funcIdent(form.name)}(${this.emitExpr(a)}, ${this.emitExpr(b)})`;
  }

  private emitUnary(op: UnaryOp, operand: Expr): string {
    const custom = this.emitUnaryOpCustom(op, operand, this.unaries.get(op)?.prec ?? 0);
    if (custom !== null) return custom;
    const spec = this.unaries.get(op);
    if (!spec)
      throw new CompileError(`no spec for unary '${op}' in target ${this.target}`, operand.pos);
    if (spec.form.kind === "unsupported") {
      throw new CompileError(
        `unary '${op}' not supported for ${this.target}: ${spec.form.reason}`,
        operand.pos,
      );
    }
    if (spec.form.kind === "call") {
      return `${this.funcIdent(spec.form.name)}(${this.emitExpr(operand, 0)})`;
    }
    const sp = spec.form.space ? " " : "";
    return `${spec.form.token}${sp}${this.emitExpr(operand, spec.prec)}`;
  }

  /** Binding strength of an emitted node (for parenthesization). */
  protected precOf(e: Expr): number {
    switch (e.kind) {
      case "Binary":
        return this.ops.get(e.op)?.prec ?? 0;
      case "Unary":
        return this.unaries.get(e.op)?.prec ?? 0;
      case "IfExpr":
        return this.ifExprPrec();
      case "Coerce":
        return this.coercePrec();
      default:
        return PRIMARY;
    }
  }

  /**
   * True when re-emitting `e` is side-effect free, so a lowering may
   * duplicate it (e.g. coalesce spelled as `l if l is not None else r`).
   * Calls, `ask`, and literals that allocate stay impure on purpose.
   */
  protected isPure(e: Expr): boolean {
    switch (e.kind) {
      case "IntLit":
      case "RealLit":
      case "BoolLit":
      case "StrLit":
      case "MissingLit":
      case "Ident":
        return true;
      case "Unary":
        return this.isPure(e.operand);
      case "Binary":
        return this.isPure(e.left) && this.isPure(e.right);
      case "Member":
        return this.isPure(e.obj);
      case "Index":
        return this.isPure(e.base) && this.isPure(e.index);
      default:
        return false;
    }
  }

  // -- backend hooks -----------------------------------------------------------

  /** Identifier rendering (PHP prefixes `$`, verbatim otherwise). */
  protected ident(name: string): string {
    return name;
  }

  /** Callable/function-name rendering (differs from variables in PHP). */
  protected funcIdent(name: string): string {
    return this.ident(name);
  }

  protected memberAccess(): string {
    return ".";
  }

  /** Index rendering: WL overrides for [[i]] (MATRIX-CORE §4 n.1). */
  protected indexForm(base: string, index: string): string {
    return `${base}[${index}]`;
  }

  /** Type-aware index read; C/ObjC override for list-pointer bases. */
  protected indexRead(e: Expr & { kind: "Index" }): string {
    return this.indexForm(this.emitExpr(e.base, PRIMARY), this.emitExpr(e.index));
  }

  protected memberForm(obj: string, name: string): string {
    return `${obj}${this.memberAccess()}${name}`;
  }

  protected realLiteral(v: number): string {
    return String(v);
  }

  protected intLiteral(v: bigint): string {
    return v.toString();
  }

  protected boolLiteral(v: boolean): string {
    return v ? "true" : "false";
  }

  protected stringLiteral(s: string): string {
    return JSON.stringify(s);
  }

  protected missingLiteral(): string {
    throw new CompileError("missing literal requires target-specific handling", {
      line: 0,
      column: 0,
    });
  }

  protected listLiteral(items: Expr[]): string {
    return `[${items.map((i) => this.emitExpr(i)).join(", ")}]`;
  }

  /**
   * Dictionary literal `{ k: v, ... }` (MATRIX-TYPES §5). Default renders
   * Python-style; targets with different syntax override.
   */
  protected dictLiteral(entries: { key: Expr; value: Expr }[]): string {
    return `{${entries.map((en) => `${this.emitExpr(en.key)}: ${this.emitExpr(en.value)}`).join(", ")}}`;
  }

  protected recordLiteral(fields: { name: string; value: Expr }[]): string {
    return `{ ${fields.map((f) => `${this.ident(f.name)}: ${this.emitExpr(f.value)}`).join(", ")} }`;
  }

  protected abstract emitIfExpr(e: Expr & { kind: "IfExpr" }): string;
  protected abstract emitCoerce(e: Expr & { kind: "Coerce" }): string;
  protected abstract emitAsk(prompt: Expr): string;

  /** Zero value for `local x as T` without initializer (MATRIX-FUNCTIONS §3). */
  protected abstract zeroValue(t: EscType): string;

  protected typeRender(t: EscType): string {
    return typeName(t);
  }

  // -- utilities ---------------------------------------------------------------

  protected freshTemp(hint = ""): string {
    this.tempCounter++;
    return `esc${hint}${this.tempCounter}`;
  }

  /** Statement emission dispatch — backends implement per kind. */
  protected abstract emitStmt(s: Stmt, w: CodeWriter): void;

  /** Render statement list into writer (backends control block style). */
  protected emitBody(stmts: Stmt[], w: CodeWriter): void {
    for (const s of stmts) this.emitStmt(s, w);
  }

  protected fail(msg: string, pos: { line: number; column: number }): never {
    throw new CompileError(msg, pos);
  }
}

interface EmitterContract {
  readonly target: TargetId;
  readonly extension: string;
  readonly needsTypes: boolean;
  emit(program: Program, options?: EmitOptions): EmittedFile[];
}
