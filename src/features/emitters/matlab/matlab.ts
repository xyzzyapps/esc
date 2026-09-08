/**
 * Matlab backend (tier 3). File-per-handler (MATRIX-FUNCTIONS §1 n.4) plus a
 * main.m script. No `+=`; 1-based iteration natives; conditional expressions
 * require statement-splitting (MATRIX-OPERATORS §7) — v1 raises a precise
 * error instead, listed as the known Matlab gap in TODO.
 */
import type { BinaryOp, EscType, Expr, Program, Stmt, UnaryOp } from "../../ir/nodes.js";
import { typeName } from "../../ir/nodes.js";
import { BaseEmitter } from "../base/expr.js";
import { CodeWriter } from "../base/writer.js";
import type { EmitOptions, EmittedFile } from "../emitter.js";

export class MatlabEmitter extends BaseEmitter {
  readonly target = "matlab" as const;
  readonly extension = "m";
  readonly needsTypes = false;

  private handlersOut: Program["handlers"] = [];

  constructor() {
    super();
    this.setOp("concat", { prec: 60, form: { kind: "infix", token: "+", space: true } });
    this.setOp("contains", { prec: 40, form: { kind: "call", name: "contains" } });
    this.setOp("startsWith", { prec: 40, form: { kind: "call", name: "startsWith" } });
    this.setOp("endsWith", { prec: 40, form: { kind: "call", name: "endsWith" } });
    this.setOp("band", { prec: 25, form: { kind: "call", name: "bitand" } });
    this.setOp("bor", { prec: 25, form: { kind: "call", name: "bitor" } });
    this.setOp("bxor", { prec: 25, form: { kind: "call", name: "bitxor" } });
    this.setOp("==", { prec: 30, form: { kind: "infix", token: "==", space: true } });
    this.setOp("!=", { prec: 30, form: { kind: "infix", token: "~=", space: true } });
    this.setOp("and", { prec: 20, form: { kind: "infix", token: "&&", space: true } });
    this.setOp("or", { prec: 15, form: { kind: "infix", token: "||", space: true } });
    this.setUnary("not", { prec: 90, form: { kind: "prefix", token: "~", space: false } });
  }

  protected override emitBinaryOpCustom(op: BinaryOp, left: Expr, right: Expr): string | null {
    const l = this.emitExpr(left, 0);
    const r = this.emitExpr(right, 0);
    switch (op) {
      case "intdiv":
        return `idivide(${l}, ${r})`;
      case "mod":
        return `rem(${l}, ${r})`;
      case "shl":
        return `bitshift(${l}, ${r})`;
      case "shr":
        return `bitshift(${l}, -(${r}))`;
      case "coalesce":
        return this.fail(
          "or-else requires statement-splitting; not yet wired for Matlab",
          left.pos,
        );
      default:
        return null;
    }
  }

  protected override emitUnaryOpCustom(op: UnaryOp, operand: Expr): string | null {
    if (op === "bnot") return `bitcmp(${this.emitExpr(operand, 0)})`;
    return null;
  }

  protected override realLiteral(v: number): string {
    return Number.isInteger(v) ? `${v}.0` : String(v);
  }

  protected override missingLiteral(): string {
    return "missing";
  }

  protected override listLiteral(items: Expr[]): string {
    // homogeneous numeric → array; mixed → cell (MATRIX-TYPES §3 n.2)
    const numeric = items.every(
      (i) => i.kind === "IntLit" || i.kind === "RealLit" || i.kind === "Unary",
    );
    const inner = items.map((i) => this.emitExpr(i)).join(", ");
    return numeric ? `[${inner}]` : `{${inner}}`;
  }

  protected override dictLiteral(entries: { key: Expr; value: Expr }[]): string {
    // containers.Map keys must be char rows (MATRIX-TYPES §5)
    for (const en of entries) {
      if (en.key.kind !== "StrLit") {
        this.fail("containers.Map keys must be string literals for Matlab", en.key.pos);
      }
    }
    const keys = entries.map((en) => this.emitExpr(en.key)).join(", ");
    const vals = entries.map((en) => this.emitExpr(en.value)).join(", ");
    return `containers.Map({${keys}}, {${vals}})`;
  }

  protected override emitIfExpr(_e: Expr & { kind: "IfExpr" }): string {
    // Unreachable on the happy path: statements hoist conditionals via
    // hoistConditionals before rendering (MATRIX-OPERATORS §7).
    return this.fail(
      "conditional expression reached rendering unhoisted (internal emitter error)",
      { line: 0, column: 0 },
    );
  }

  /**
   * Statement-splitting (MATRIX-OPERATORS §7): rewrite IfExpr and `or else`
   * nodes into fresh temp Identifiers assigned via if-blocks emitted before
   * the statement. Innermost-first so nested conditionals compose. Returns
   * the rewritten expression (temps render as plain identifiers).
   */
  private hoistConditionals(e: Expr, w: CodeWriter): Expr {
    const walk = (x: Expr): Expr => {
      switch (x.kind) {
        case "IfExpr": {
          const cond = walk(x.cond);
          const thenE = walk(x.then);
          const elseE = walk(x.else);
          const temp = this.freshTemp("Tern");
          w.open(`if ${this.emitExpr(cond)}`);
          w.line(`  ${temp} = ${this.emitExpr(thenE)};`);
          w.line("else");
          w.line(`  ${temp} = ${this.emitExpr(elseE)};`);
          w.close("end");
          return { kind: "Ident", name: temp, pos: x.pos };
        }
        case "Binary": {
          if (x.op === "coalesce") {
            // desugar: t = l; if ismissing(t), t = r; end (no double-eval)
            const left = walk(x.left);
            const right = walk(x.right);
            const temp = this.freshTemp("Co");
            w.line(`${temp} = ${this.emitExpr(left)};`);
            w.open(`if ismissing(${temp})`);
            w.line(`  ${temp} = ${this.emitExpr(right)};`);
            w.close("end");
            return { kind: "Ident", name: temp, pos: x.pos };
          }
          return { ...x, left: walk(x.left), right: walk(x.right) };
        }
        case "Unary":
          return { ...x, operand: walk(x.operand) };
        case "Call":
          return { ...x, args: x.args.map(walk) };
        case "Index":
          return { ...x, base: walk(x.base), index: walk(x.index) };
        default:
          return x;
      }
    };
    return walk(e);
  }

  protected override emitCoerce(e: Expr & { kind: "Coerce" }): string {
    const inner = this.emitExpr(e.expr, 0);
    if (e.to.kind === "scalar") {
      switch (e.to.name) {
        case "integer":
          return `int64(${inner})`;
        case "real":
          return `double(${inner})`;
        case "string":
          return `string(${inner})`;
        case "boolean":
          return `logical(${inner})`;
        default:
          break;
      }
    }
    return this.fail(`coercion to ${typeName(e.to)} not supported for matlab`, e.pos);
  }

  protected override emitAsk(prompt: Expr): string {
    return `input(${this.emitExpr(prompt)}, 's')`;
  }

  protected override zeroValue(t: EscType): string {
    switch (t.kind) {
      case "scalar":
        switch (t.name) {
          case "integer":
          case "real":
            return "0";
          case "boolean":
            return "false";
          case "string":
            return '""';
          case "missing":
            return "missing";
        }
        break;
      case "list":
        return "{}";
      case "dictionary":
        return "containers.Map()";
      case "optional":
        return "missing";
      case "record":
        this.fail("records not yet wired for matlab", { line: 0, column: 0 });
    }
  }

  protected override typeRender(t: EscType): string {
    return this.fail("type annotations are not emitted for matlab", { line: 0, column: 0 });
  }

  // -- statements ---------------------------------------------------------------

  protected emitStmt(s: Stmt, w: CodeWriter): void {
    switch (s.kind) {
      case "Put": {
        const target = this.emitExpr(s.target, 0);
        const value = this.emitExpr(this.hoistConditionals(s.value, w), 0);
        if (s.mode === "into") w.line(`${target} = ${value};`);
        else if (s.mode === "after") w.line(`${target} = ${target} + ${value};`);
        else w.line(`${target} = ${value} + ${target};`);
        break;
      }
      case "Arith": {
        const target = this.emitExpr(s.target, 0);
        const value = this.emitExpr(this.hoistConditionals(s.value, w), 0);
        const opTok = s.op === "add" ? "+" : s.op === "subtract" ? "-" : "*";
        if (s.op === "divide") w.line(`${target} = ${target} / ${value};`);
        else w.line(`${target} = ${target} ${opTok} ${value};`);
        break;
      }
      case "Assign":
        w.line(
          "${this.emitExpr(s.target, 0)} = ${this.emitExpr(this.hoistConditionals(s.value, w), 0)};",
        );
        break;
      case "If":
        this.emitIf(s, w);
        break;
      case "RepeatRange": {
        const from = this.emitExpr(s.from);
        const to = this.emitExpr(s.to);
        const range = s.step
          ? `${from}:${this.emitExpr(s.step)}:${to}`
          : descending(s.from, s.to)
            ? `${from}:-1:${to}`
            : `${from}:${to}`;
        w.open(`for ${s.varName} = ${range}`);
        this.emitBody(s.body, w);
        w.close("end");
        break;
      }
      case "RepeatWhile":
        w.open(`while ${this.emitExpr(s.cond)}`);
        this.emitBody(s.body, w);
        w.close("end");
        break;
      case "RepeatUntil":
        w.open(`while ~(${this.emitExpr(s.cond)})`);
        this.emitBody(s.body, w);
        w.close("end");
        break;
      case "RepeatForever":
        w.open("while true");
        this.emitBody(s.body, w);
        w.close("end");
        break;
      case "RepeatIn":
        w.open(`for ${s.varName} = ${this.emitExpr(s.list)}`);
        this.emitBody(s.body, w);
        w.close("end");
        break;
      case "RepeatTimes":
        w.open(`for escI = 1:(${this.emitExpr(s.count)})`);
        this.emitBody(s.body, w);
        w.close("end");
        break;
      case "ExitRepeat":
        w.line("break;");
        break;
      case "NextRepeat":
        w.line("continue;");
        break;
      case "LocalDecl":
        if (s.init) w.line(`${s.name} = ${this.emitExpr(this.hoistConditionals(s.init, w), 0)};`);
        else
          w.line(`${s.name} = ${this.zeroValue(s.type ?? { kind: "scalar", name: "missing" })};`);
        break;
      case "GlobalUse":
        w.line(`global ${s.names.join(" ")};`);
        break;
      case "Return":
        if (s.value) w.line(`escResult = ${this.emitExpr(this.hoistConditionals(s.value, w), 0)};`);
        w.line("return;");
        break;
      case "ExitHandler":
        w.line("return;");
        break;
      case "Answer":
        w.line(`disp(${this.emitExpr(this.hoistConditionals(s.value, w), 0)});`);
        break;
      case "ExprStmt":
        w.line(`${this.emitExpr(this.hoistConditionals(s.expr, w), 0)};`);
        break;
    }
  }

  private emitIf(s: Stmt & { kind: "If" }, w: CodeWriter): void {
    w.open(`if ${this.emitExpr(s.cond)}`);
    this.emitBody(s.then, w);
    for (const elif of s.elseIfs) {
      w.line(`elseif ${this.emitExpr(elif.cond)}`);
      w.open();
      this.emitBody(elif.body, w);
      w.close();
    }
    if (s.elseBody.length > 0) {
      w.line("else");
      w.open();
      this.emitBody(s.elseBody, w);
      w.close();
    }
    w.close("end");
  }

  // -- program: file-per-handler + main.m script ---------------------------------

  emit(program: Program, options?: EmitOptions): EmittedFile[] {
    this.handlersOut = program.handlers;
    const files: EmittedFile[] = [];
    const main = program.handlers.find((h) => h.isMain);
    const others = program.handlers.filter((h) => !h.isMain);

    for (const h of others) {
      const fw = new CodeWriter("    ");
      const returnsValue = bodyHasValueReturn(h.body);
      const outDecl = returnsValue || h.returns ? "escResult " : "";
      const params = h.params.map((p) => p.name).join(", ");
      fw.open(`function ${outDecl}= ${h.name}(${params})`);
      const globals = collectGlobalUses(h.body);
      if (globals.length > 0) fw.line(`global ${globals.join(" ")};`);
      if (returnsValue || h.returns) fw.line("escResult = missing;");
      this.emitBody(h.body, fw);
      fw.close("end");
      files.push({ path: `${h.name}.${this.extension}`, content: fw.toString() });
    }

    if (main) {
      const mw = new CodeWriter("    ");
      this.emitBody(main.body, mw);
      files.push({ path: "main.m", content: mw.toString() });
    }
    if (options?.baseName && options.baseName !== "main") {
      // rename main file per request
      const mainIdx = files.findIndex((f) => f.path === "main.m");
      if (mainIdx >= 0) files[mainIdx]!.path = `${options.baseName}.m`;
    }
    return files;
  }
}

function descending(from: Expr, to: Expr): boolean {
  if (from.kind === "IntLit" && to.kind === "IntLit") return from.value > to.value;
  return false;
}

function bodyHasValueReturn(stmts: Stmt[]): boolean {
  for (const s of stmts) {
    if (s.kind === "Return" && s.value) return true;
    if (s.kind === "If") {
      if (bodyHasValueReturn(s.then) || bodyHasValueReturn(s.elseBody)) return true;
      for (const e of s.elseIfs) if (bodyHasValueReturn(e.body)) return true;
    }
    if (
      s.kind === "RepeatRange" ||
      s.kind === "RepeatWhile" ||
      s.kind === "RepeatUntil" ||
      s.kind === "RepeatForever" ||
      s.kind === "RepeatIn" ||
      s.kind === "RepeatTimes"
    ) {
      if (bodyHasValueReturn(s.body)) return true;
    }
  }
  return false;
}

function collectGlobalUses(stmts: Stmt[]): string[] {
  const names = new Set<string>();
  for (const s of stmts) {
    if (s.kind === "GlobalUse") for (const n of s.names) names.add(n);
    if (s.kind === "If") {
      for (const n of collectGlobalUses(s.then)) names.add(n);
      for (const n of collectGlobalUses(s.elseBody)) names.add(n);
      for (const e of s.elseIfs) for (const n of collectGlobalUses(e.body)) names.add(n);
    }
    if (
      s.kind === "RepeatRange" ||
      s.kind === "RepeatWhile" ||
      s.kind === "RepeatUntil" ||
      s.kind === "RepeatForever" ||
      s.kind === "RepeatIn" ||
      s.kind === "RepeatTimes"
    ) {
      for (const n of collectGlobalUses(s.body)) names.add(n);
    }
  }
  return [...names];
}
