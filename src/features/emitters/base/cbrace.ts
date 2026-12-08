import { CompileError } from "../../../shared/diagnostics.js";
/**
 * CBraceEmitter: shared base for brace-and-semicolon targets
 * (C, C++, Java, C#, JS, TS, Go, Dart, PHP, Swift, ObjC).
 *
 * Implements the C-family rows of the matrices once:
 *   - statements: put/arith/assign, if/else-if/else, all 6 loops,
 *     exit/next, local/global, return (MATRIX-LOOPS, MATRIX-FUNCTIONS)
 *   - conditional expression: `c ? a : b` (MATRIX-OPERATORS §7)
 * Backends configure: int type name, var-decl form, forEach form,
 * print function, ternary token, cast forms, string concat token.
 */
import type { BinaryOp, EscType, Expr, Program, Stmt, UnaryOp } from "../../ir/nodes.js";
import type { EmitOptions, EmittedFile, Emitter as EmitterIface } from "../emitter.js";
import { BaseEmitter, PRIMARY } from "./expr.js";
import type { CodeWriter } from "./writer.js";

export interface CBraceConfig {
  /** Type name for esc integer (e.g. "long long", "int64_t", "long", "int"). */
  intType: string;
  /** Type name for esc real. */
  realType: string;
  /** Type name for esc boolean. */
  boolType: string;
  /** Type name for esc string. */
  stringType: string;
  /** Variable declaration: `${type} ${name} = ${init};` (java/c) or `var` style. */
  declare: (type: string | null, name: string, init: string | null) => string;
  /** for-each over a list: `for (const x of l)` etc. */
  forEach: (varName: string, list: string) => { head: string };
  /** range loop head for ascending (i from a to b inclusive). */
  rangeHead: (i: string, from: string, to: string) => string;
  /** counted loop head (repeat n times). */
  timesHead: (i: string, n: string) => string;
  /** print statement for `answer e`. */
  print: (e: string) => string;
  /** concat token for `after`/`before` put (string context). */
  concatToken: string;
  /**
   * Optional list/string-aware `after`/`before` lowering: returns the RHS for
   * `target = <rhs>`. Defaults to `target <concatToken> value`.
   */
  appendForm?: (target: string, value: string, mode: "after" | "before") => string;
  /** real-power lowering. */
  pow: (a: string, b: string) => string;
  /** cast-to-real for `divide x by v` on integer targets. */
  divideForm: (x: string, v: string) => string;
  /** string-of-value form (`x as string`). */
  strOf: (e: string) => string;
  /** real-of-value (`x as real`). */
  realOf: (e: string) => string;
  /** int-of-value truncating (`x as integer`). */
  intOf: (e: string) => string;
  /** read-line form for `ask "p"`. */
  ask: (prompt: string) => string;
  /** boolean zero value; string zero; list zero (per target). */
  zero: (t: EscType) => string;
  /** type name renderer for list/dict (scalars come from config). */
  typeOf: (t: EscType) => string;
  /** null/nil literal for missing. */
  null_: string;
  /** Dynamic-step loop: trip counter declaration (defaults to intType decl). */
  tripCountDeclare?: (trip: string, init: string) => string;
  /** Dynamic-step loop: counted-loop head (defaults to C-style for). */
  countedLoopHead?: (i: string, from: string, trip: string, step: string) => string;
  /** repeat-while loop head (defaults to C-style `while (cond)`). */
  whileHead?: (cond: string) => string;
  /** repeat-until loop head (defaults to C-style `while (!cond)`). */
  untilHead?: (cond: string) => string;
}

export abstract class CBraceEmitter extends BaseEmitter implements EmitterIface {
  protected declare config: CBraceConfig;

  protected constructor() {
    super();
  }

  protected configure(config: CBraceConfig): void {
    this.config = config;
    this.setOp("pow", { prec: 80, right: true, form: { kind: "infix", token: "^", space: true } });
    this.setOp("intdiv", { prec: 70, form: { kind: "infix", token: "/", space: true } });
    this.setOp("mod", { prec: 70, form: { kind: "infix", token: "%", space: true } });
    this.setOp("contains", { prec: 40, form: { kind: "method", name: "contains" } });
    this.setOp("startsWith", { prec: 40, form: { kind: "method", name: "startsWith" } });
    this.setOp("endsWith", { prec: 40, form: { kind: "method", name: "endsWith" } });
    this.setOp("coalesce", {
      prec: 15,
      form: {
        kind: "unsupported",
        reason: "no null-coalescing operator on this target (MATRIX-OPERATORS §8)",
      },
    });
    this.setUnary("bnot", { prec: 90, form: { kind: "prefix", token: "~" } });
  }

  protected override emitBinaryOpCustom(op: BinaryOp, left: Expr, right: Expr): string | null {
    if (op === "pow") {
      const l = this.emitExpr(left, 0);
      const r = this.emitExpr(right, 0);
      return this.config.pow(l, r);
    }
    return null;
  }

  protected override emitUnaryOpCustom(op: UnaryOp, operand: Expr): string | null {
    if (op === "bnot" && this.target === "go") {
      return `^${this.emitExpr(operand, 90)}`; // Go's unary bitwise-not is ^ (MATRIX-OPERATORS §4 n.1)
    }
    return null;
  }

  protected override ifExprPrec(): number {
    return 2;
  }

  protected override emitIfExpr(e: Expr & { kind: "IfExpr" }): string {
    const c = this.emitExpr(e.cond, 3);
    const a = this.emitExpr(e.then, 3);
    const b = this.emitExpr(e.else, 3);
    return `${c} ? ${a} : ${b}`;
  }

  protected override missingLiteral(): string {
    return this.config.null_;
  }

  protected override listLiteral(_items: Expr[]): string {
    // brace targets get concrete list syntax from subclasses when supported
    this.fail("list literals require target-specific handling", { line: 0, column: 0 });
  }

  protected override dictLiteral(_entries: { key: Expr; value: Expr }[]): string {
    // brace targets get concrete dict syntax from subclasses when supported
    this.fail("dictionary literals require target-specific handling", { line: 0, column: 0 });
  }

  protected override emitCoerce(e: Expr & { kind: "Coerce" }): string {
    const inner = this.emitExpr(e.expr, PRIMARY);
    const t = e.to;
    if (t.kind === "scalar") {
      switch (t.name) {
        case "integer":
          return this.config.intOf(inner);
        case "real":
          return this.config.realOf(inner);
        case "string":
          return this.config.strOf(inner);
        case "boolean":
          return `${inner} != 0`;
        case "missing":
          return this.config.null_;
      }
    }
    this.fail(`coercion to ${t.kind} not supported for ${this.target}`, e.pos);
  }

  protected override realLiteral(v: number): string {
    // C-family reals always carry a decimal point so re-parsing stays real
    return Number.isInteger(v) ? `${v}.0` : String(v);
  }

  protected override emitAsk(prompt: Expr): string {
    return this.config.ask(this.emitExpr(prompt));
  }

  protected override zeroValue(t: EscType): string {
    return this.config.zero(t);
  }

  protected override typeRender(t: EscType): string {
    return this.config.typeOf(t);
  }

  // -- statements -------------------------------------------------------------

  protected emitStmt(s: Stmt, w: CodeWriter): void {
    switch (s.kind) {
      case "Put":
        this.emitPut(s, w);
        break;
      case "Arith":
        this.emitArith(s, w);
        break;
      case "Assign":
        w.line(`${this.emitExpr(s.target)} = ${this.emitExpr(s.value)};`);
        break;
      case "If":
        this.emitIf(s, w);
        break;
      case "RepeatRange":
        this.emitRepeatRange(s, w);
        break;
      case "RepeatWhile": {
        const cond = this.emitExpr(s.cond, 2);
        w.open(`${this.config.whileHead ? this.config.whileHead(cond) : `while (${cond})`} {`);
        this.emitBody(s.body, w);
        w.close("}");
        break;
      }
      case "RepeatUntil": {
        const cond = this.emitExpr(s.cond, 2);
        w.open(`${this.config.untilHead ? this.config.untilHead(cond) : `while (!(${cond}))`} {`);
        this.emitBody(s.body, w);
        w.close("}");
        break;
      }
      case "RepeatForever":
        w.open("for (;;) {");
        this.emitBody(s.body, w);
        w.close("}");
        break;
      case "RepeatIn": {
        const head = this.config.forEach(s.varName, this.emitExpr(s.list)).head;
        w.open(`${head} {`);
        this.emitBody(s.body, w);
        w.close("}");
        break;
      }
      case "RepeatTimes":
        w.open(`${this.config.timesHead("escI", this.emitExpr(s.count))} {`);
        this.emitBody(s.body, w);
        w.close("}");
        break;
      case "ExitRepeat":
        w.line("break;");
        break;
      case "NextRepeat":
        w.line("continue;");
        break;
      case "LocalDecl": {
        const type = s.type ? this.config.typeOf(s.type) : null;
        const init = s.init ? this.emitExpr(s.init) : s.type ? this.config.zero(s.type) : null;
        w.line(this.config.declare(type, s.name, init));
        break;
      }
      case "GlobalUse":
        // C-family globals are hoisted at file scope by emitProgram; no stmt.
        break;
      case "Return":
        w.line(s.value ? `return ${this.emitExpr(s.value)};` : "return;");
        break;
      case "ExitHandler":
        w.line("return;");
        break;
      case "Answer":
        w.line(this.config.print(this.emitExpr(s.value)));
        break;
      case "ExprStmt":
        w.line(`${this.emitExpr(s.expr)};`);
        break;
    }
  }

  private emitPut(s: Stmt & { kind: "Put" }, w: CodeWriter): void {
    const target = this.emitExpr(s.target);
    const value = this.emitExpr(s.value);
    if (s.mode === "into") {
      w.line(`${target} = ${value};`);
      return;
    }
    if (this.config.appendForm) {
      w.line(`${target} = ${this.config.appendForm(target, value, s.mode)};`);
      return;
    }
    if (s.mode === "after") w.line(`${target} = ${target} ${this.config.concatToken} ${value};`);
    else w.line(`${target} = ${value} ${this.config.concatToken} ${target};`);
  }

  private emitArith(s: Stmt & { kind: "Arith" }, w: CodeWriter): void {
    const target = this.emitExpr(s.target);
    const value = this.emitExpr(s.value);
    switch (s.op) {
      case "add":
        w.line(`${target} += ${value};`);
        break;
      case "subtract":
        w.line(`${target} -= ${value};`);
        break;
      case "multiply":
        w.line(`${target} *= ${value};`);
        break;
      case "divide":
        w.line(`${this.config.divideForm(target, value)};`);
        break;
    }
  }

  private emitIf(s: Stmt & { kind: "If" }, w: CodeWriter): void {
    w.line(`if (${this.emitExpr(s.cond, 2)}) {`);
    w.push();
    this.emitBody(s.then, w);
    w.pop();
    for (const elif of s.elseIfs) {
      w.line(`} else if (${this.emitExpr(elif.cond, 2)}) {`);
      w.push();
      this.emitBody(elif.body, w);
      w.pop();
    }
    if (s.elseBody.length > 0) {
      w.line("} else {");
      w.push();
      this.emitBody(s.elseBody, w);
      w.pop();
    }
    w.line("}");
  }

  private emitRepeatRange(s: Stmt & { kind: "RepeatRange" }, w: CodeWriter): void {
    const from = this.emitExpr(s.from);
    const to = this.emitExpr(s.to);
    if (s.step) {
      const stepLit = constInt(s.step);
      if (stepLit === null) {
        // Dynamic step: precompute the trip count and emit a counted loop
        // (MATRIX-LOOPS §2 n.1). count = (b-a)/s+1 ascending, (a-b)/(-s)+1
        // descending, clamped at 0 when the direction is exhausted.
        const trip = this.freshTemp("Trip");
        const st = this.emitExpr(s.step);
        w.line(
          (this.config.tripCountDeclare ?? ((n, init) => `${this.config.intType} ${n} = ${init};`))(
            trip,
            "0",
          ),
        );
        w.open(`if (${st} > 0) {`);
        w.line(`${trip} = (${to} - ${from}) / ${st} + 1;`);
        w.close("}");
        w.open(`else if (${st} < 0) {`);
        w.line(`${trip} = (${from} - ${to}) / (-(${st})) + 1;`);
        w.close("}");
        w.line(`if (${trip} < 0) ${trip} = 0;`);
        const head =
          this.config.countedLoopHead?.(s.varName, from, trip, st) ??
          `for (${this.config.intType} ${s.varName} = ${from}; ${trip}-- > 0; ${s.varName} += ${st})`;
        w.open(`${head} {`);
        this.emitBody(s.body, w);
        w.close("}");
        return;
      }
      const cmp = stepLit >= 0 ? "<=" : ">=";
      const opTok = stepLit >= 0 ? "+" : "-";
      const step = Math.abs(stepLit).toString();
      w.open(
        `for (${this.config.intType} ${s.varName} = ${from}; ${s.varName} ${cmp} ${to}; ${s.varName} ${opTok}= ${step}) {`,
      );
    } else {
      w.open(`${this.config.rangeHead(s.varName, from, to)} {`);
    }
    this.emitBody(s.body, w);
    w.close("}");
  }

  // -- program ------------------------------------------------------------------

  /** Shared handler emission for plain-function targets (C/JS/PHP/Go-like). */
  protected emitFunction(h: Program["handlers"][number], w: CodeWriter): void {
    const params = h.params
      .map((p) => {
        if (!p.type && !this.needsTypes) return this.ident(p.name);
        const type = p.type
          ? this.config.typeOf(p.type)
          : this.fail(
              `untyped parameter '${p.name}' requires a type annotation for ${this.target}`,
              p.pos,
            );
        return this.paramForm(type, p.name);
      })
      .join(", ");
    w.open(`${this.handlerSignature(h, params)} {`);
    if (h.body.length === 0) w.line(this.voidStatement());
    else this.emitBody(h.body, w);
    w.close("}");
  }

  /** Full handler signature incl. return type (languages differ, MATRIX-FUNCTIONS §1). */
  protected handlerSignature(h: Program["handlers"][number], params: string): string {
    const ret = h.returns ? this.config.typeOf(h.returns) : this.voidTypeName();
    return `${ret} ${h.name}(${params})`;
  }

  protected voidTypeName(): string {
    return "void";
  }

  protected paramForm(type: string, name: string): string {
    return `${type} ${name}`;
  }

  protected voidStatement(): string {
    return "";
  }

  protected override fail(msg: string, pos: { line: number; column: number }): never {
    throw new CompileError(msg, pos);
  }
}

/** If the expression is a constant integer literal, return its value. */
function constInt(e: Expr): number | null {
  if (e.kind === "IntLit") {
    const v = e.value;
    return v >= BigInt(Number.MIN_SAFE_INTEGER) && v <= BigInt(Number.MAX_SAFE_INTEGER)
      ? Number(v)
      : null;
  }
  return null;
}
