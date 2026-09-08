/**
 * Common Lisp backend (tier 3). Fully prefix emission with per-node parens
 * (precedence is irrelevant in CL). Handler bodies become
 * `(defun name (params) (block name (let (locals) (progn ...))))`;
 * `return` uses defun's implicit block; loops use the `loop` macro with a
 * `(block escBodyN ...)` wrapper for `next repeat` (MATRIX-LOOPS §4).
 */
import type { BinaryOp, EscType, Expr, Program, Stmt, UnaryOp } from "../../ir/nodes.js";
import { typeName } from "../../ir/nodes.js";
import { BaseEmitter } from "../base/expr.js";
import { CodeWriter } from "../base/writer.js";
import type { EmitOptions, EmittedFile } from "../emitter.js";

export class LispEmitter extends BaseEmitter {
  readonly target = "lisp" as const;
  readonly extension = "lisp";
  readonly needsTypes = false;

  private needsAsk = false;
  private blockStack: string[] = [];

  constructor() {
    super();
    this.setOp("intdiv", { prec: 70, form: { kind: "call", name: "esc-trunc" } });
    this.setOp("pow", { prec: 80, right: true, form: { kind: "call", name: "expt" } });
    this.setOp("concat", { prec: 60, form: { kind: "call", name: "esc-concat" } });
    this.setOp("contains", { prec: 40, form: { kind: "call", name: "esc-contains" } });
    this.setOp("startsWith", { prec: 40, form: { kind: "call", name: "esc-starts-with" } });
    this.setOp("endsWith", { prec: 40, form: { kind: "call", name: "esc-ends-with" } });
    this.setOp("band", { prec: 25, form: { kind: "call", name: "logand" } });
    this.setOp("bor", { prec: 25, form: { kind: "call", name: "logior" } });
    this.setOp("bxor", { prec: 25, form: { kind: "call", name: "logxor" } });
    this.setOp("shl", { prec: 55, form: { kind: "call", name: "esc-shl" } });
    this.setOp("shr", { prec: 55, form: { kind: "call", name: "esc-shr" } });
    this.setOp("==", { prec: 30, form: { kind: "call", name: "equalp" } });
    this.setOp("!=", { prec: 30, form: { kind: "call", name: "esc-not-equalp" } });
    this.setOp("coalesce", { prec: 15, form: { kind: "call", name: "or" } });
    this.setUnary("neg", { prec: 90, form: { kind: "call", name: "-" } });
    this.setUnary("not", { prec: 90, form: { kind: "call", name: "not" } });
    this.setUnary("bnot", { prec: 90, form: { kind: "call", name: "lognot" } });
  }

  /** CL is fully parenthesized: every node renders as a form, no parens pass. */
  protected override precOf(_e: Expr): number {
    return 100;
  }

  protected override emitBinaryOpCustom(op: BinaryOp, left: Expr, right: Expr): string | null {
    const l = this.emitExpr(left, 0);
    const r = this.emitExpr(right, 0);
    switch (op) {
      case "+":
        return `(+ ${l} ${r})`;
      case "realdiv":
        return `(/ (coerce ${l} 'double-float) (coerce ${r} 'double-float))`;
      case "mod":
        return `(rem ${l} ${r})`;
      case "<":
        return `(< ${l} ${r})`;
      case ">":
        return `(> ${l} ${r})`;
      case "<=":
        return `(<= ${l} ${r})`;
      case ">=":
        return `(>= ${l} ${r})`;
      case "and":
        return `(and ${l} ${r})`;
      case "or":
        return `(or ${l} ${r})`;
      default:
        return null;
    }
  }

  protected override emitUnaryOpCustom(op: UnaryOp, operand: Expr): string | null {
    if (op === "neg") return `(- ${this.emitExpr(operand, 0)})`;
    return null;
  }

  protected override boolLiteral(v: boolean): string {
    return v ? "t" : "nil";
  }

  protected override missingLiteral(): string {
    return "nil";
  }

  protected override realLiteral(v: number): string {
    return Number.isInteger(v) ? `${v}.0d0` : String(v);
  }

  protected override listLiteral(items: Expr[]): string {
    return `(list ${items.map((i) => this.emitExpr(i)).join(" ")})`;
  }

  protected override dictLiteral(entries: { key: Expr; value: Expr }[]): string {
    // hash-table shim: build in expression position with a let (MATRIX-TYPES §5)
    const sets = entries
      .map((en) => `(setf (gethash ${this.emitExpr(en.key)} h) ${this.emitExpr(en.value)})`)
      .join(" ");
    return `(let ((h (make-hash-table :test 'equal))) ${sets} h)`;
  }

  protected override emitIfExpr(e: Expr & { kind: "IfExpr" }): string {
    return `(if ${this.emitExpr(e.cond)} ${this.emitExpr(e.then)} ${this.emitExpr(e.else)})`;
  }

  protected override emitCoerce(e: Expr & { kind: "Coerce" }): string {
    const inner = this.emitExpr(e.expr, 0);
    if (e.to.kind === "scalar") {
      switch (e.to.name) {
        case "integer":
          return `(truncate ${inner})`;
        case "real":
          return `(coerce ${inner} 'double-float)`;
        case "string":
          return `(princ-to-string ${inner})`;
        case "boolean":
          return `(and ${inner} t)`;
        default:
          break;
      }
    }
    return this.fail(`coercion to ${typeName(e.to)} not supported for lisp`, e.pos);
  }

  protected override emitAsk(prompt: Expr): string {
    this.needsAsk = true;
    return `(esc-ask ${this.emitExpr(prompt)})`;
  }

  protected override zeroValue(t: EscType): string {
    switch (t.kind) {
      case "scalar":
        return t.name === "boolean"
          ? "nil"
          : t.name === "string"
            ? '""'
            : t.name === "real"
              ? "0.0d0"
              : "0";
      default:
        return "nil";
    }
  }

  protected override typeRender(t: EscType): string {
    return this.fail("type annotations are not emitted for lisp", { line: 0, column: 0 });
  }

  // -- statements ---------------------------------------------------------------

  protected emitStmt(s: Stmt, w: CodeWriter): void {
    switch (s.kind) {
      case "Put": {
        const target = this.emitExpr(s.target, 0);
        const value = this.emitExpr(s.value, 0);
        if (s.mode === "into") w.line(`(setf ${target} ${value})`);
        else if (s.mode === "after")
          w.line(`(setf ${target} (concatenate 'string ${target} ${value}))`);
        else w.line(`(setf ${target} (concatenate 'string ${value} ${target}))`);
        break;
      }
      case "Arith": {
        const target = this.emitExpr(s.target, 0);
        const value = this.emitExpr(s.value, 0);
        if (s.op === "add") w.line(`(incf ${target} ${value})`);
        else if (s.op === "subtract") w.line(`(decf ${target} ${value})`);
        else if (s.op === "multiply") w.line(`(setf ${target} (* ${target} ${value}))`);
        else
          w.line(
            `(setf ${target} (/ (coerce ${target} 'double-float) (coerce ${value} 'double-float)))`,
          );
        break;
      }
      case "Assign":
        w.line(`(setf ${this.emitExpr(s.target, 0)} ${this.emitExpr(s.value, 0)})`);
        break;
      case "If":
        this.emitIf(s, w);
        break;
      case "RepeatRange":
        w.open(
          `(loop for ${s.varName} from ${this.emitExpr(s.from)} to ${this.emitExpr(s.to)}${s.step ? ` by ${this.emitExpr(s.step)}` : ""} do`,
        );
        this.emitLoopBody(s.body, w);
        w.close(")");
        break;
      case "RepeatWhile":
        w.open(`(loop while ${this.emitExpr(s.cond)} do`);
        this.emitLoopBody(s.body, w);
        w.close(")");
        break;
      case "RepeatUntil":
        w.open(`(loop until ${this.emitExpr(s.cond)} do`);
        this.emitLoopBody(s.body, w);
        w.close(")");
        break;
      case "RepeatForever":
        w.open("(loop do");
        this.emitLoopBody(s.body, w);
        w.close(")");
        break;
      case "RepeatIn":
        w.open(`(loop for ${s.varName} in ${this.emitExpr(s.list)} do`);
        this.emitLoopBody(s.body, w);
        w.close(")");
        break;
      case "RepeatTimes":
        w.open(`(loop repeat ${this.emitExpr(s.count)} do`);
        this.emitLoopBody(s.body, w);
        w.close(")");
        break;
      case "ExitRepeat":
        w.line("(loop-finish)");
        break;
      case "NextRepeat":
        w.line(`(return-from ${this.blockStack[this.blockStack.length - 1]} nil)`);
        break;
      case "LocalDecl":
        // locals are hoisted into the enclosing let; only init assignment here
        if (s.init) w.line(`(setf ${s.name} ${this.emitExpr(s.init, 0)})`);
        break;
      case "GlobalUse":
        break;
      case "Return":
        w.line(
          s.value
            ? `(return-from ${this.currentHandler} ${this.emitExpr(s.value, 0)})`
            : `(return-from ${this.currentHandler} nil)`,
        );
        break;
      case "ExitHandler":
        w.line(`(return-from ${this.currentHandler} nil)`);
        break;
      case "Answer":
        w.line(`(format t "~&~a~%" ${this.emitExpr(s.value, 0)})`);
        break;
      case "ExprStmt":
        w.line(this.emitExpr(s.expr, 0));
        break;
    }
  }

  private currentHandler = "main";

  /** Loop bodies are wrapped in a named block so `next repeat` can return. */
  private emitLoopBody(body: Stmt[], w: CodeWriter): void {
    const blockName = `escBody${this.blockStack.length + 1}`;
    this.blockStack.push(blockName);
    w.open(`(block ${blockName}`);
    this.emitBody(body, w);
    w.close(")");
    this.blockStack.pop();
  }

  private emitIf(s: Stmt & { kind: "If" }, w: CodeWriter): void {
    w.open(`(if ${this.emitExpr(s.cond)}`);
    w.open("(progn");
    this.emitBody(s.then, w);
    w.close(")");
    if (s.elseIfs.length > 0) {
      // else-if chain nests into the else position
      this.emitElseIfChain(s.elseIfs[0]!.cond, s.elseIfs[0]!.body, 0, s, w);
    } else if (s.elseBody.length > 0) {
      w.open("(progn");
      this.emitBody(s.elseBody, w);
      w.close(")");
    } else {
      w.line("nil");
    }
    w.close(")");
  }

  private emitElseIfChain(
    cond: Expr,
    body: Stmt[],
    idx: number,
    s: Stmt & { kind: "If" },
    w: CodeWriter,
  ): void {
    w.open(`(if ${this.emitExpr(cond)}`);
    w.open("(progn");
    this.emitBody(body, w);
    w.close(")");
    const next = s.elseIfs[idx + 1];
    if (next) {
      this.emitElseIfChain(next.cond, next.body, idx + 1, s, w);
    } else if (s.elseBody.length > 0) {
      w.open("(progn");
      this.emitBody(s.elseBody, w);
      w.close(")");
    } else {
      w.line("nil");
    }
    w.close(")");
  }

  // -- program ---------------------------------------------------------------

  emit(program: Program, options?: EmitOptions): EmittedFile[] {
    const w = new CodeWriter("  ");
    const main = program.handlers.find((h) => h.isMain);
    const others = program.handlers.filter((h) => !h.isMain);

    for (const g of program.globals) {
      const init = g.init ? this.emitExpr(g.init, 0) : this.config_zero();
      w.line(`(defparameter ${g.name} ${init})`);
    }
    if (program.globals.length > 0) w.blank();

    for (const h of others) {
      this.emitDefun(h, w);
      w.blank();
    }
    if (main) {
      w.open("(progn");
      this.currentHandler = "main";
      this.emitBody(this.prepared(main.body), w);
      w.close(")");
    }

    let content = w.toString();
    const shims = [
      "(defun esc-trunc (a b) (truncate (/ a b)))",
      "(defun esc-concat (a b) (concatenate 'string a b))",
      "(defun esc-contains (s sub) (and (search sub s) t))",
      "(defun esc-not-equalp (a b) (not (equalp a b)))",
      "(defun esc-shl (a n) (ash a n))",
      "(defun esc-shr (a n) (ash a (- n)))",
      "(defun esc-starts-with (s prefix) (and (>= (length s) (length prefix)) (string= s prefix :end1 (length prefix))))",
      "(defun esc-ends-with (s suffix) (and (>= (length s) (length suffix)) (string= s suffix :start1 (- (length s) (length suffix)))))",
    ];
    if (this.needsAsk) {
      shims.push(
        '(defun esc-ask (prompt) (format t "~a" prompt) (finish-output) (or (read-line nil nil "") ""))',
      );
    }
    content = `;; esc runtime shims (generated)\n${shims.join("\n")}\n\n${content}`;
    return [{ path: `${options?.baseName ?? "main"}.${this.extension}`, content }];
  }

  private config_zero(): string {
    return "nil";
  }

  /** Pre-scan: collect local names for the enclosing `let` (MATRIX-FUNCTIONS §3). */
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

  /** Mark statements where the emitter knows a shim is needed. */
  private prepared(body: Stmt[]): Stmt[] {
    return body;
  }

  private emitDefun(h: Program["handlers"][number], w: CodeWriter): void {
    const locals: string[] = [];
    this.collectLocals(h.body, locals);
    this.currentHandler = h.name;
    const params = h.params.map((p) => p.name).join(" ");
    w.open(`(defun ${h.name} (${params})`);
    if (locals.length > 0) {
      w.open(`(let (${locals.join(" ")})`);
      w.open("(progn");
      this.emitBody(h.body, w);
      w.close(")");
      w.close(")");
    } else {
      w.open("(progn");
      this.emitBody(h.body, w);
      w.close(")");
    }
    w.close(")");
  }
}
