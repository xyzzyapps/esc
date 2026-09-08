/**
 * R backend (Phase 7 — extensibility proof: added using ONLY the existing
 * matrix + emitter framework, no core changes).
 *
 * MATRIX deltas: `^` power native; `%%` and `%/%` are floor-based (R has no
 * dividend-sign mod — documented deviation, noted in the matrix caveats);
 * paste0 concat; bitw* family for bitwise; ifelse() ternary; 1-based
 * indexing with explicit +1 shift (MATRIX-CORE §4 n.1); `next` for continue.
 */
import type { BinaryOp, EscType, Expr, Program, Stmt, UnaryOp } from "../../ir/nodes.js";
import { typeName } from "../../ir/nodes.js";
import { BaseEmitter } from "../base/expr.js";
import { CodeWriter } from "../base/writer.js";
import type { EmitOptions, EmittedFile } from "../emitter.js";

export class REmitter extends BaseEmitter {
  readonly target = "r" as const;
  readonly extension = "R";
  readonly needsTypes = false;

  constructor() {
    super();
    this.setOp("pow", { prec: 80, right: true, form: { kind: "infix", token: "^", space: true } });
    this.setOp("concat", { prec: 60, form: { kind: "call", name: "paste0" } });
    this.setOp("intdiv", { prec: 70, form: { kind: "infix", token: "%/%", space: true } });
    this.setOp("mod", { prec: 70, form: { kind: "infix", token: "%%", space: true } });
    this.setOp("band", { prec: 25, form: { kind: "call", name: "bitwAnd" } });
    this.setOp("bor", { prec: 25, form: { kind: "call", name: "bitwOr" } });
    this.setOp("bxor", { prec: 25, form: { kind: "call", name: "bitwXor" } });
    this.setOp("shl", { prec: 55, form: { kind: "call", name: "bitwShiftL" } });
    this.setOp("shr", { prec: 55, form: { kind: "call", name: "bitwShiftR" } });
    this.setOp("==", { prec: 30, form: { kind: "infix", token: "==", space: true } });
    this.setOp("!=", { prec: 30, form: { kind: "infix", token: "!=", space: true } });
    this.setOp("and", { prec: 20, form: { kind: "infix", token: "&&", space: true } });
    this.setOp("or", { prec: 15, form: { kind: "infix", token: "||", space: true } });
    this.setOp("contains", { prec: 40, form: { kind: "call", name: "grepl", swap: true } });
    this.setOp("startsWith", { prec: 40, form: { kind: "call", name: "startsWith" } });
    this.setOp("endsWith", { prec: 40, form: { kind: "call", name: "endsWith" } });
    this.setUnary("bnot", { prec: 90, form: { kind: "call", name: "bitwNot" } });
  }

  protected override realLiteral(v: number): string {
    return Number.isInteger(v) ? `${v}.0` : String(v);
  }

  protected override boolLiteral(v: boolean): string {
    return v ? "TRUE" : "FALSE";
  }

  protected override missingLiteral(): string {
    return "NA";
  }

  protected override listLiteral(items: Expr[]): string {
    return `c(${items.map((i) => this.emitExpr(i)).join(", ")})`;
  }

  protected override dictLiteral(entries: { key: Expr; value: Expr }[]): string {
    // named list: list("a" = 1, "b" = 2) (MATRIX-TYPES §5)
    const pairs = entries.map((en) => `${this.emitExpr(en.key)} = ${this.emitExpr(en.value)}`);
    return `list(${pairs.join(", ")})`;
  }

  /** R is 1-based: explicit +1 shift on every index (MATRIX-CORE §4 n.1). */
  protected override indexForm(base: string, index: string): string {
    return `${base}[(${index}) + 1]`;
  }

  protected override emitBinaryOpCustom(op: BinaryOp, left: Expr, right: Expr): string | null {
    const l = this.emitExpr(left, 0);
    const r = this.emitExpr(right, 0);
    switch (op) {
      case "coalesce":
        return `ifelse(is.na(${l}), ${r}, ${l})`;
      case "contains":
        return `grepl(${r}, ${l}, fixed = TRUE)`; // swapped: pattern first in grepl
      default:
        return null;
    }
  }

  protected override emitUnaryOpCustom(op: UnaryOp, operand: Expr): string | null {
    if (op === "neg") return `-${this.emitExpr(operand, 100)}`;
    return null;
  }

  protected override emitIfExpr(e: Expr & { kind: "IfExpr" }): string {
    return `ifelse(${this.emitExpr(e.cond)}, ${this.emitExpr(e.then)}, ${this.emitExpr(e.else)})`;
  }

  protected override emitCoerce(e: Expr & { kind: "Coerce" }): string {
    const inner = this.emitExpr(e.expr, 0);
    if (e.to.kind === "scalar") {
      switch (e.to.name) {
        case "integer":
          return `as.integer(trunc(${inner}))`;
        case "real":
          return `as.numeric(${inner})`;
        case "string":
          return `as.character(${inner})`;
        case "boolean":
          return `(${inner} != 0)`;
        default:
          break;
      }
    }
    return this.fail(`coercion to ${typeName(e.to)} not supported for R`, e.pos);
  }

  protected override emitAsk(prompt: Expr): string {
    return `readline(prompt = ${this.emitExpr(prompt, 0)})`;
  }

  protected override zeroValue(t: EscType): string {
    switch (t.kind) {
      case "scalar":
        switch (t.name) {
          case "integer":
            return "0L";
          case "real":
            return "0.0";
          case "boolean":
            return "FALSE";
          case "string":
            return '""';
          case "missing":
            return "NA";
        }
        break;
      case "list":
      case "dictionary":
        return "list()";
      case "optional":
        return "NA";
      case "record":
        this.fail("records not yet wired for R", { line: 0, column: 0 });
    }
  }

  protected override typeRender(t: EscType): string {
    return this.fail("type annotations are not emitted for R", { line: 0, column: 0 });
  }

  // -- statements -------------------------------------------------------------

  protected emitStmt(s: Stmt, w: CodeWriter): void {
    switch (s.kind) {
      case "Put": {
        const target = this.emitExpr(s.target, 0);
        const value = this.emitExpr(s.value, 0);
        if (s.mode === "into") w.line(`${target} <- ${value}`);
        else if (s.mode === "after") w.line(`${target} <- paste0(${target}, ${value})`);
        else w.line(`${target} <- paste0(${value}, ${target})`);
        break;
      }
      case "Arith": {
        const target = this.emitExpr(s.target, 0);
        const value = this.emitExpr(s.value, 0);
        const opTok =
          s.op === "add" ? "+" : s.op === "subtract" ? "-" : s.op === "multiply" ? "*" : "/";
        w.line(`${target} <- ${target} ${opTok} ${value}`);
        break;
      }
      case "Assign":
        w.line(`${this.emitExpr(s.target, 0)} <- ${this.emitExpr(s.value, 0)}`);
        break;
      case "If":
        this.emitIf(s, w);
        break;
      case "RepeatRange": {
        const step = s.step ? `, by = ${this.emitExpr(s.step)}` : "";
        w.open(
          `for (${s.varName} in seq(from = ${this.emitExpr(s.from)}, to = ${this.emitExpr(s.to)}${step})) {`,
        );
        this.emitBody(s.body, w);
        w.close("}");
        break;
      }
      case "RepeatIn":
        w.open(`for (${s.varName} in ${this.emitExpr(s.list)}) {`);
        this.emitBody(s.body, w);
        w.close("}");
        break;
      case "RepeatTimes":
        w.open("for (escI in seq_len(");
        w.line(`${this.emitExpr(s.count)})) {`);
        this.emitBody(s.body, w);
        w.close("}");
        break;
      case "RepeatWhile":
        w.open(`while (${this.emitExpr(s.cond, 2)}) {`);
        this.emitBody(s.body, w);
        w.close("}");
        break;
      case "RepeatUntil":
        w.open(`while (!(${this.emitExpr(s.cond, 2)})) {`);
        this.emitBody(s.body, w);
        w.close("}");
        break;
      case "RepeatForever":
        w.open("while (TRUE) {");
        this.emitBody(s.body, w);
        w.close("}");
        break;
      case "ExitRepeat":
        w.line("break");
        break;
      case "NextRepeat":
        w.line("next");
        break;
      case "LocalDecl":
        if (s.init) w.line(`${s.name} <- ${this.emitExpr(s.init, 0)}`);
        else
          w.line(`${s.name} <- ${this.zeroValue(s.type ?? { kind: "scalar", name: "missing" })}`);
        break;
      case "GlobalUse":
        break;
      case "Return":
        w.line(s.value ? `return(${this.emitExpr(s.value, 0)})` : "return(invisible(NULL))");
        break;
      case "ExitHandler":
        w.line("return(invisible(NULL))");
        break;
      case "Answer":
        w.line(`print(${this.emitExpr(s.value, 0)})`);
        break;
      case "ExprStmt":
        w.line(`${this.emitExpr(s.expr, 0)}`);
        break;
    }
  }

  private emitIf(s: Stmt & { kind: "If" }, w: CodeWriter): void {
    w.open(`if (${this.emitExpr(s.cond, 2)}) {`);
    this.emitBody(s.then, w);
    for (const elif of s.elseIfs) {
      w.line(`} else if (${this.emitExpr(elif.cond, 2)}) {`);
      w.open();
      this.emitBody(elif.body, w);
      w.close();
    }
    if (s.elseBody.length > 0) {
      w.line("} else {");
      w.open();
      this.emitBody(s.elseBody, w);
      w.close();
    }
    w.close("}");
  }

  emit(program: Program, options?: EmitOptions): EmittedFile[] {
    const w = new CodeWriter("  ");
    const main = program.handlers.find((h) => h.isMain);
    const others = program.handlers.filter((h) => !h.isMain);

    for (const g of program.globals) {
      const init = g.init
        ? this.emitExpr(g.init, 0)
        : this.zeroValue(g.type ?? { kind: "scalar", name: "missing" });
      w.line(`${g.name} <- ${init}`);
    }
    if (program.globals.length > 0) w.blank();

    for (const h of others) {
      const params = h.params.map((p) => p.name).join(", ");
      w.open(`${h.name} <- function(${params}) {`);
      this.emitBody(h.body, w);
      w.close("}");
      w.blank();
    }
    if (main) this.emitBody(main.body, w);

    return [{ path: `${options?.baseName ?? "main"}.${this.extension}`, content: w.toString() }];
  }
}
