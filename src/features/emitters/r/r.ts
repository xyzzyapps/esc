/**
 * R backend (Phase 7 — extensibility proof: added using ONLY the existing
 * matrix + emitter framework, no core changes).
 *
 * MATRIX deltas: `^` power native; div/mod through `esc_idiv`/`esc_mod`
 * shims (R `%/%`/`%%` floor and keep the divisor's sign); paste0 concat;
 * bitw* family for bitwise; ifelse() ternary; 1-based indexing with explicit
 * +1 shift for lists (dictionaries are named lists accessed with [[key]]);
 * `next` for continue; `esc_seq` keeps the inclusive range a no-op when the
 * direction is exhausted (R seq() counts the other way).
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

  private shims = new Set<"seq" | "idiv" | "mod">();

  constructor() {
    super();
    this.setOp("pow", { prec: 80, right: true, form: { kind: "infix", token: "^", space: true } });
    this.setOp("concat", { prec: 60, form: { kind: "call", name: "paste0" } });
    this.setOp("intdiv", { prec: 70, form: { kind: "call", name: "esc_idiv" } });
    this.setOp("mod", { prec: 70, form: { kind: "call", name: "esc_mod" } });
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
    this.setUnary("not", { prec: 90, form: { kind: "prefix", token: "!", space: false } });
    this.setUnary("bnot", { prec: 90, form: { kind: "call", name: "bitwNot" } });
  }

  private needShim(name: "seq" | "idiv" | "mod"): void {
    this.shims.add(name);
    if (name === "mod") this.shims.add("idiv");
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

  /** R is 1-based: explicit +1 shift for numeric (list/vector) indexing. */
  protected override indexForm(base: string, index: string): string {
    return `${base}[(${index}) + 1]`;
  }

  /** Index reads: dictionaries are named lists ([[key]]), lists shift by 1. */
  protected override indexRead(e: Expr & { kind: "Index" }): string {
    if (e.base.kind === "Ident") {
      const t = this.valueTypes.get(e.base.name);
      const idx = this.emitExpr(e.index);
      if (t?.kind === "dictionary") return `${e.base.name}[[${idx}]]`;
      if (t?.kind === "list") return `${e.base.name}[[(${idx}) + 1]]`;
    }
    return super.indexRead(e);
  }

  protected override emitBinaryOpCustom(op: BinaryOp, left: Expr, right: Expr): string | null {
    const l = this.emitExpr(left, 0);
    const r = this.emitExpr(right, 0);
    switch (op) {
      case "intdiv":
        this.needShim("idiv");
        return `esc_idiv(${l}, ${r})`;
      case "mod":
        this.needShim("mod");
        return `esc_mod(${l}, ${r})`;
      case "coalesce": {
        // single evaluation of the left operand, lazy right (R ifelse
        // evaluates both branches eagerly and duplicates the condition)
        const v = this.freshTemp("Co");
        return `(function(${v}) if (is.na(${v})) ${r} else ${v})(${l})`;
      }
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
    const c = this.emitExpr(e.cond);
    const t = this.emitExpr(e.then);
    const el = this.emitExpr(e.else);
    // ifelse evaluates both branches; fall back to a lazy IIFE when a branch
    // could have side effects.
    if (this.isPure(e.then) && this.isPure(e.else)) return `ifelse(${c}, ${t}, ${el})`;
    return `(function() if (${c}) ${t} else ${el})()`;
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
      case "Put":
        this.emitAssign(s.target, s.value, w, s.mode);
        break;
      case "Arith": {
        const target = this.emitExpr(s.target, 0);
        const value = this.emitExpr(s.value, 0);
        const opTok =
          s.op === "add" ? "+" : s.op === "subtract" ? "-" : s.op === "multiply" ? "*" : "/";
        w.line(`${target} <- ${target} ${opTok} ${value}`);
        break;
      }
      case "Assign":
        this.emitAssign(s.target, s.value, w, "into");
        break;
      case "If":
        this.emitIf(s, w);
        break;
      case "RepeatRange": {
        this.needShim("seq");
        this.valueTypes.set(s.varName, { kind: "scalar", name: "integer" });
        const step = s.step ? `, by = ${this.emitExpr(s.step)}` : "";
        w.open(
          `for (${s.varName} in esc_seq(from = ${this.emitExpr(s.from)}, to = ${this.emitExpr(s.to)}${step})) {`,
        );
        this.emitBody(s.body, w);
        w.close("}");
        break;
      }
      case "RepeatIn": {
        const lt = s.list.kind === "Ident" ? this.valueTypes.get(s.list.name) : undefined;
        if (lt?.kind === "list") this.valueTypes.set(s.varName, lt.of);
        w.open(`for (${s.varName} in ${this.emitExpr(s.list)}) {`);
        this.emitBody(s.body, w);
        w.close("}");
        break;
      }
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
        this.noteValueType(s.name, s.type, s.init);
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

  /** Put/assign with dictionary, list and string-aware `after`/`before`. */
  private emitAssign(
    target: Expr,
    value: Expr,
    w: CodeWriter,
    mode: "into" | "after" | "before",
  ): void {
    if (target.kind === "Index" && target.base.kind === "Ident") {
      const base = target.base.name;
      const bt = this.valueTypes.get(base);
      const v = this.emitExpr(value, 0);
      if (bt?.kind === "dictionary") {
        w.line(`${base}[[${this.emitExpr(target.index)}]] <- ${v}`);
        return;
      }
      if (bt?.kind === "list") {
        const idx = `((${this.emitExpr(target.index)}) + 1)`;
        if (mode === "into") w.line(`${base}[[${idx}]] <- ${v}`);
        else if (mode === "after") w.line(`${base}[[length(${base}) + 1]] <- ${v}`);
        else w.line(`${base} <- c(${v}, ${base})`);
        return;
      }
    }
    if (target.kind === "Ident") {
      const t = this.valueTypes.get(target.name);
      if (t?.kind === "list" && mode !== "into") {
        const v = this.emitExpr(value, 0);
        if (mode === "after") w.line(`${target.name}[[length(${target.name}) + 1]] <- ${v}`);
        else w.line(`${target.name} <- c(${v}, ${target.name})`);
        return;
      }
      if (mode === "into") this.noteValueType(target.name, undefined, value);
    }
    const tgt = this.emitExpr(target, 0);
    const val = this.emitExpr(value, 0);
    if (mode === "into") w.line(`${tgt} <- ${val}`);
    else if (mode === "after") w.line(`${tgt} <- paste0(${tgt}, ${val})`);
    else w.line(`${tgt} <- paste0(${val}, ${tgt})`);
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
      this.noteValueType(g.name, g.type, g.init);
      const init = g.init
        ? this.emitExpr(g.init, 0)
        : this.zeroValue(g.type ?? { kind: "scalar", name: "missing" });
      w.line(`${g.name} <- ${init}`);
    }
    if (program.globals.length > 0) w.blank();
    const globalEnv = this.snapshotValueTypes();

    for (const h of others) {
      this.restoreValueTypes(globalEnv);
      for (const p of h.params) if (p.type) this.valueTypes.set(p.name, p.type);
      const params = h.params.map((p) => p.name).join(", ");
      w.open(`${h.name} <- function(${params}) {`);
      this.emitBody(h.body, w);
      w.close("}");
      w.blank();
    }
    if (main) {
      this.restoreValueTypes(globalEnv);
      this.emitBody(main.body, w);
    }

    let content = w.toString();
    if (this.shims.size > 0) {
      const order: ("seq" | "idiv" | "mod")[] = ["idiv", "mod", "seq"];
      const preamble = order
        .filter((k) => this.shims.has(k))
        .map((k) => R_SHIM[k])
        .join("\n\n");
      content = `${preamble}\n\n${content}`;
    }
    return [{ path: `${options?.baseName ?? "main"}.${this.extension}`, content }];
  }
}

const R_SHIM: Record<"seq" | "idiv" | "mod", string> = {
  idiv: `# esc shim: truncating integer division (R %/% floors)
esc_idiv <- function(a, b) {
  q <- a %/% b
  ifelse(a %% b != 0 & (a < 0) != (b < 0), q + 1, q)
}`,
  mod: `# esc shim: dividend-sign remainder (R %% keeps the divisor's sign)
esc_mod <- function(a, b) a - esc_idiv(a, b) * b`,
  seq: `# esc shim: inclusive range that runs zero times when the direction is exhausted
# (R seq() counts the other way when from > to)
esc_seq <- function(from, to, by = 1) {
  if (by == 0 || (to - from) * by < 0) return(integer(0))
  seq(from = from, to = to, by = by)
}`,
};
