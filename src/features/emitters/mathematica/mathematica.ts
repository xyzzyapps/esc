/**
 * Wolfram/Mathematica backend (tier 3). Handlers are delayed rules over
 * Module[]; statements become compound expressions `(a; b)`; loops map to
 * Do/While; indexes shift to 1-based (MATRIX-CORE §4 n.1); ask is a
 * compile-time error (MATRIX-CORE §6 n.2).
 */
import type { BinaryOp, EscType, Expr, Program, Stmt, UnaryOp } from "../../ir/nodes.js";
import { typeName } from "../../ir/nodes.js";
import { BaseEmitter } from "../base/expr.js";
import { CodeWriter } from "../base/writer.js";
import type { EmitOptions, EmittedFile } from "../emitter.js";

export class MathematicaEmitter extends BaseEmitter {
  readonly target = "mathematica" as const;
  readonly extension = "wl";
  readonly needsTypes = false;

  constructor() {
    super();
    this.setOp("pow", { prec: 80, right: true, form: { kind: "infix", token: "^", space: true } });
    this.setOp("concat", { prec: 60, form: { kind: "infix", token: "<>", space: true } });
    this.setOp("contains", { prec: 40, form: { kind: "call", name: "StringContainsQ" } });
    this.setOp("startsWith", { prec: 40, form: { kind: "call", name: "StringStartsQ" } });
    this.setOp("endsWith", { prec: 40, form: { kind: "call", name: "StringEndsQ" } });
    this.setOp("band", { prec: 25, form: { kind: "call", name: "BitAnd" } });
    this.setOp("bor", { prec: 25, form: { kind: "call", name: "BitOr" } });
    this.setOp("bxor", { prec: 25, form: { kind: "call", name: "BitXor" } });
    this.setOp("shl", { prec: 55, form: { kind: "call", name: "BitShiftLeft" } });
    this.setOp("shr", { prec: 55, form: { kind: "call", name: "BitShiftRight" } });
    this.setOp("==", { prec: 30, form: { kind: "infix", token: "==", space: true } });
    this.setOp("!=", { prec: 30, form: { kind: "infix", token: "!=", space: true } });
    this.setOp("and", { prec: 20, form: { kind: "infix", token: "&&", space: true } });
    this.setOp("or", { prec: 15, form: { kind: "infix", token: "||", space: true } });
    this.setUnary("not", { prec: 90, form: { kind: "prefix", token: "!", space: false } });
  }

  /** WL resolves precedence natively like esc (^ tight, && loose) — no parens pass. */
  protected override precOf(_e: Expr): number {
    return 100;
  }

  protected override emitBinaryOpCustom(op: BinaryOp, left: Expr, right: Expr): string | null {
    const l = this.emitExpr(left, 0);
    const r = this.emitExpr(right, 0);
    switch (op) {
      case "intdiv":
        return `IntegerPart[${l}/${r}]`; // Quotient floors; esc truncates (MATRIX-OPERATORS §1 n.4)
      case "mod":
        return `${l} - ${r}*IntegerPart[${l}/${r}]`;
      case "coalesce":
        return `Replace[${l}, _Missing :> ${r}]`;
      default:
        return null;
    }
  }

  protected override emitUnaryOpCustom(op: UnaryOp, operand: Expr): string | null {
    if (op === "bnot") return `BitNot[${this.emitExpr(operand, 0)}]`;
    if (op === "neg") return `-${this.emitExpr(operand, 100)}`;
    return null;
  }

  protected override boolLiteral(v: boolean): string {
    return v ? "True" : "False";
  }

  protected override missingLiteral(): string {
    return "Missing[]";
  }

  protected override realLiteral(v: number): string {
    return Number.isInteger(v) ? `${v}.` : String(v); // WL reals need the dot
  }

  protected override listLiteral(items: Expr[]): string {
    return `{${items.map((i) => this.emitExpr(i)).join(", ")}}`;
  }

  protected override dictLiteral(entries: { key: Expr; value: Expr }[]): string {
    return `<|${entries.map((en) => `${this.emitExpr(en.key)} -> ${this.emitExpr(en.value)}`).join(", ")}|>`;
  }

  protected override emitIfExpr(e: Expr & { kind: "IfExpr" }): string {
    return `If[${this.emitExpr(e.cond)}, ${this.emitExpr(e.then)}, ${this.emitExpr(e.else)}]`;
  }

  protected override indexForm(base: string, index: string): string {
    return `${base}[[${index}]]`; // WL part indexing, always 1-based (MATRIX-CORE §4 n.1)
  }

  protected override emitCoerce(e: Expr & { kind: "Coerce" }): string {
    const inner = this.emitExpr(e.expr, 0);
    if (e.to.kind === "scalar") {
      switch (e.to.name) {
        case "integer":
          return `IntegerPart[${inner}]`;
        case "real":
          return `N[${inner}]`;
        case "string":
          return `ToString[${inner}]`;
        case "boolean":
          return `(${inner}) =!= 0`;
        default:
          break;
      }
    }
    return this.fail(`coercion to ${typeName(e.to)} not supported for mathematica`, e.pos);
  }

  protected override emitAsk(_prompt: Expr): string {
    return this.fail(
      "ask (interactive input) is a compile-time error for WL (MATRIX-CORE §6 n.2)",
      {
        line: 0,
        column: 0,
      },
    );
  }

  protected override zeroValue(t: EscType): string {
    switch (t.kind) {
      case "scalar":
        switch (t.name) {
          case "integer":
            return "0";
          case "real":
            return "0.";
          case "boolean":
            return "False";
          case "string":
            return '""';
          case "missing":
            return "Missing[]";
        }
        break;
      case "list":
        return "{}";
      case "dictionary":
        return "<||>";
      case "optional":
        return "Missing[]";
      case "record":
        this.fail("records not yet wired for mathematica", { line: 0, column: 0 });
    }
  }

  protected override typeRender(t: EscType): string {
    return this.fail("type annotations are not emitted for WL", { line: 0, column: 0 });
  }

  // -- statements as compound expressions ---------------------------------------

  protected emitStmt(s: Stmt, w: CodeWriter): void {
    switch (s.kind) {
      case "Put": {
        const target = this.emitExpr(s.target, 0);
        const value = this.emitExpr(s.value, 0);
        if (s.mode === "into") w.line(`${target} = ${value};`);
        else if (s.mode === "after") w.line(`${target} = ${target} <> ${value};`);
        else w.line(`${target} = ${value} <> ${target};`);
        break;
      }
      case "Arith": {
        const target = this.emitExpr(s.target, 0);
        const value = this.emitExpr(s.value, 0);
        if (s.op === "add") w.line(`${target} += ${value};`);
        else if (s.op === "subtract") w.line(`${target} -= ${value};`);
        else if (s.op === "multiply") w.line(`${target} *= ${value};`);
        else w.line(`${target} = ${target}/${value};`);
        break;
      }
      case "Assign":
        w.line(`${this.emitExpr(s.target, 0)} = ${this.emitExpr(s.value, 0)};`);
        break;
      case "If":
        this.emitIf(s, w);
        break;
      case "RepeatRange": {
        const step = s.step ? `, ${this.emitExpr(s.step)}` : "";
        w.open("Do[");
        this.emitBodyCompound(s.body, w);
        w.close(`, {${s.varName}, ${this.emitExpr(s.from)}, ${this.emitExpr(s.to)}${step}}]`);
        break;
      }
      case "RepeatWhile":
        w.open("While[");
        w.line(`${this.emitExpr(s.cond)},`);
        this.emitBodyCompound(s.body, w);
        w.close("]");
        break;
      case "RepeatUntil":
        w.open("While[");
        w.line(`!(${this.emitExpr(s.cond)}),`);
        this.emitBodyCompound(s.body, w);
        w.close("]");
        break;
      case "RepeatForever":
        w.open("While[True,");
        this.emitBodyCompound(s.body, w);
        w.close("]");
        break;
      case "RepeatIn":
        w.open("Do[");
        this.emitBodyCompound(s.body, w);
        w.close(`, {${s.varName}, ${this.emitExpr(s.list)}}]`);
        break;
      case "RepeatTimes":
        w.open("Do[");
        this.emitBodyCompound(s.body, w);
        w.close(`, {${this.emitExpr(s.count)}}]`);
        break;
      case "ExitRepeat":
        w.line("Break[];");
        break;
      case "NextRepeat":
        w.line("Continue[];");
        break;
      case "LocalDecl":
        // hoisted into Module locals; init assigned in place
        if (s.init) w.line(`${s.name} = ${this.emitExpr(s.init, 0)};`);
        break;
      case "GlobalUse":
        break;
      case "Return":
        w.line(s.value ? `Return[${this.emitExpr(s.value, 0)}];` : "Return[];");
        break;
      case "ExitHandler":
        w.line("Return[];");
        break;
      case "Answer":
        w.line(`Print[${this.emitExpr(s.value, 0)}];`);
        break;
      case "ExprStmt":
        w.line(`${this.emitExpr(s.expr, 0)};`);
        break;
    }
  }

  private emitIf(s: Stmt & { kind: "If" }, w: CodeWriter): void {
    w.open("If[");
    w.line(`${this.emitExpr(s.cond)},`);
    w.open("(");
    this.emitBody(s.then, w);
    w.close("),");
    if (s.elseIfs.length > 0) {
      this.emitElseIfChain(s.elseIfs[0]!.cond, s.elseIfs[0]!.body, 0, s, w);
    } else if (s.elseBody.length > 0) {
      w.open("(");
      this.emitBody(s.elseBody, w);
      w.close(")");
    } else {
      w.line("Null");
    }
    w.close("]");
  }

  private emitElseIfChain(
    cond: Expr,
    body: Stmt[],
    idx: number,
    s: Stmt & { kind: "If" },
    w: CodeWriter,
  ): void {
    w.open("If[");
    w.line(`${this.emitExpr(cond)},`);
    w.open("(");
    this.emitBody(body, w);
    w.close("),");
    const next = s.elseIfs[idx + 1];
    if (next) this.emitElseIfChain(next.cond, next.body, idx + 1, s, w);
    else if (s.elseBody.length > 0) {
      w.open("(");
      this.emitBody(s.elseBody, w);
      w.close(")");
    } else w.line("Null");
    w.close("]");
  }

  /** Emit the body statements into a compound `(s1; s2; ...)` block. */
  private emitBodyCompound(body: Stmt[], w: CodeWriter): void {
    w.open("(");
    this.emitBody(body, w);
    w.close(")");
  }

  // -- program ---------------------------------------------------------------

  emit(program: Program, options?: EmitOptions): EmittedFile[] {
    const w = new CodeWriter("  ");
    const main = program.handlers.find((h) => h.isMain);
    const others = program.handlers.filter((h) => !h.isMain);

    for (const g of program.globals) {
      const init = g.init
        ? this.emitExpr(g.init, 0)
        : this.zeroValue(g.type ?? { kind: "scalar", name: "missing" });
      w.line(`${g.name} = ${init};`);
    }
    if (program.globals.length > 0) w.blank();

    for (const h of others) {
      this.emitRule(h, w);
      w.blank();
    }
    if (main) this.emitBody(main.body, w);

    return [{ path: `${options?.baseName ?? "main"}.${this.extension}`, content: w.toString() }];
  }

  /** Handler → delayed rule with Module-scoped locals (MATRIX-FUNCTIONS §1 n.3). */
  private emitRule(h: Program["handlers"][number], w: CodeWriter): void {
    const locals: string[] = [];
    this.collectLocals(h.body, locals);
    const params = h.params.map((p) => `${p.name}_`).join(", ");
    w.open(`${h.name}[${params}] := Module[{${locals.join(", ")}},`);
    w.open("(");
    this.emitBody(h.body, w);
    w.close(")");
    w.close("]");
  }

  private collectLocals(stmts: Stmt[], acc: string[]): void {
    for (const s of stmts) {
      if (s.kind === "LocalDecl" && !acc.includes(s.name)) acc.push(s.name);
      if (s.kind === "If") {
        this.collectLocals(s.then, acc);
        for (const e of s.elseIfs) this.collectLocals(e.body, acc);
        this.collectLocals(s.elseBody, acc);
      }
      if (
        s.kind === "RepeatRange" ||
        s.kind === "RepeatWhile" ||
        s.kind === "RepeatUntil" ||
        s.kind === "RepeatForever" ||
        s.kind === "RepeatIn" ||
        s.kind === "RepeatTimes"
      ) {
        this.collectLocals(s.body, acc);
      }
    }
  }
}
