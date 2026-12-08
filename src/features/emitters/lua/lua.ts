/**
 * Lua backend (Phase 7 — extensibility proof: added using ONLY the existing
 * matrix + emitter framework, no core changes).
 *
 * MATRIX deltas: `^` power is native; bitwise ops native since 5.3;
 * div/mod through `esc_idiv`/`esc_mod` shims (Lua `//` and `%` floor);
 * `..` concat; goto-continue (Lua has no continue); ternary via the
 * `(c and {a} or {b})[1]` idiom; 1-based ipairs.
 */
import type { BinaryOp, EscType, Expr, Program, Stmt, UnaryOp } from "../../ir/nodes.js";
import { typeName } from "../../ir/nodes.js";
import { BaseEmitter } from "../base/expr.js";
import { CodeWriter } from "../base/writer.js";
import type { EmitOptions, EmittedFile } from "../emitter.js";

export class LuaEmitter extends BaseEmitter {
  readonly target = "lua" as const;
  readonly extension = "lua";
  readonly needsTypes = false;

  private shims = new Set<"idiv" | "mod">();

  constructor() {
    super();
    this.setOp("pow", { prec: 80, right: true, form: { kind: "infix", token: "^", space: true } });
    this.setOp("concat", { prec: 60, form: { kind: "infix", token: "..", space: true } });
    this.setOp("intdiv", { prec: 70, form: { kind: "call", name: "esc_idiv" } });
    this.setOp("mod", { prec: 70, form: { kind: "call", name: "esc_mod" } });
    this.setOp("band", { prec: 25, form: { kind: "infix", token: "&", space: true } });
    this.setOp("bor", { prec: 25, form: { kind: "infix", token: "|", space: true } });
    this.setOp("bxor", { prec: 25, form: { kind: "infix", token: "~", space: true } });
    this.setOp("shl", { prec: 55, form: { kind: "infix", token: "<<", space: true } });
    this.setOp("shr", { prec: 55, form: { kind: "infix", token: ">>", space: true } });
    this.setOp("!=", { prec: 30, form: { kind: "infix", token: "~=", space: true } });
    this.setOp("and", { prec: 20, form: { kind: "infix", token: "and", space: true } });
    this.setOp("or", { prec: 15, form: { kind: "infix", token: "or", space: true } });
    this.setUnary("bnot", { prec: 90, form: { kind: "prefix", token: "~", space: false } });
  }

  protected override emitBinaryOpCustom(op: BinaryOp, left: Expr, right: Expr): string | null {
    const l = this.emitExpr(left, 0);
    const r = this.emitExpr(right, 0);
    switch (op) {
      case "intdiv":
        this.shims.add("idiv");
        return `esc_idiv(${l}, ${r})`;
      case "mod":
        this.shims.add("idiv");
        this.shims.add("mod");
        return `esc_mod(${l}, ${r})`;
      case "contains":
        return `(string.find(${l}, ${r}, 1, true) ~= nil)`;
      case "startsWith":
        return `(string.sub(${l}, 1, #${r}) == ${r})`;
      case "endsWith":
        return `(string.sub(${l}, -#${r}) == ${r})`;
      case "coalesce":
        // `a or b` is wrong: false is falsy in Lua, but only nil is missing.
        // The IIFE evaluates the left once and the right lazily.
        return `(function(escV) if escV == nil then return ${r} else return escV end end)(${l})`;
      default:
        return null;
    }
  }

  protected override realLiteral(v: number): string {
    return Number.isInteger(v) ? `${v}.0` : String(v);
  }

  /** Lua tables are 1-based: shift list indices, keep dictionary keys raw. */
  protected override indexRead(e: Expr & { kind: "Index" }): string {
    if (e.base.kind === "Ident") {
      const t = this.valueTypes.get(e.base.name);
      const idx = this.emitExpr(e.index);
      if (t?.kind === "dictionary") return `${e.base.name}[${idx}]`;
      if (t?.kind === "list") return `${e.base.name}[(${idx}) + 1]`;
    }
    return super.indexRead(e);
  }

  /** Indexed put/assign with the same list-vs-dictionary split. */
  private emitIndexedAssign(
    target: Expr,
    value: Expr,
    w: CodeWriter,
    mode: "into" | "after" | "before",
  ): boolean {
    if (target.kind === "Index" && target.base.kind === "Ident") {
      const base = target.base.name;
      const bt = this.valueTypes.get(base);
      const v = this.emitExpr(value, 0);
      if (bt?.kind === "dictionary") {
        w.line(`${base}[${this.emitExpr(target.index)}] = ${v}`);
        return true;
      }
      if (bt?.kind === "list") {
        if (mode === "into") w.line(`${base}[(${this.emitExpr(target.index)}) + 1] = ${v}`);
        else if (mode === "after") w.line(`table.insert(${base}, ${v})`);
        else w.line(`table.insert(${base}, 1, ${v})`);
        return true;
      }
    }
    if (target.kind === "Ident") {
      const t = this.valueTypes.get(target.name);
      if (t?.kind === "list" && mode !== "into") {
        const v = this.emitExpr(value, 0);
        if (mode === "after") w.line(`table.insert(${target.name}, ${v})`);
        else w.line(`table.insert(${target.name}, 1, ${v})`);
        return true;
      }
      if (mode === "into") this.noteValueType(target.name, undefined, value);
    }
    return false;
  }

  protected override missingLiteral(): string {
    return "nil";
  }

  protected override listLiteral(items: Expr[]): string {
    return `{${items.map((i) => this.emitExpr(i)).join(", ")}}`;
  }

  protected override dictLiteral(entries: { key: Expr; value: Expr }[]): string {
    // table with explicit keys: {["a"] = 1} (MATRIX-TYPES §5)
    const pairs = entries.map((en) => `[${this.emitExpr(en.key)}] = ${this.emitExpr(en.value)}`);
    return `{${pairs.join(", ")}}`;
  }

  protected override emitIfExpr(e: Expr & { kind: "IfExpr" }): string {
    // Lua has no ternary; the table idiom is the canonical substitute
    return `(${this.emitExpr(e.cond, 0)} and {${this.emitExpr(e.then, 0)}} or {${this.emitExpr(e.else, 0)}})[1]`;
  }

  protected override emitCoerce(e: Expr & { kind: "Coerce" }): string {
    const inner = this.emitExpr(e.expr, 0);
    if (e.to.kind === "scalar") {
      switch (e.to.name) {
        case "integer":
          // esc div truncates toward zero; Lua floors — explicit trunc form
          return `(${inner} >= 0 and math.floor(${inner}) or math.ceil(${inner}))`;
        case "real":
          return `${inner} + 0.0`;
        case "string":
          return `tostring(${inner})`;
        case "boolean":
          return `(${inner} ~= 0)`;
        default:
          break;
      }
    }
    return this.fail(`coercion to ${typeName(e.to)} not supported for lua`, e.pos);
  }

  protected override emitAsk(prompt: Expr): string {
    return `esc_ask(${this.emitExpr(prompt, 0)})`;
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
            return "nil";
        }
        break;
      case "list":
      case "dictionary":
        return "{}";
      case "optional":
        return "nil";
      case "record":
        this.fail("records not yet wired for lua", { line: 0, column: 0 });
    }
  }

  protected override typeRender(t: EscType): string {
    return this.fail("type annotations are not emitted for lua", { line: 0, column: 0 });
  }

  // -- statements -------------------------------------------------------------

  protected emitStmt(s: Stmt, w: CodeWriter): void {
    switch (s.kind) {
      case "Put": {
        if (this.emitIndexedAssign(s.target, s.value, w, s.mode)) break;
        const target = this.emitExpr(s.target, 0);
        const value = this.emitExpr(s.value, 0);
        if (s.mode === "into") w.line(`${target} = ${value}`);
        else if (s.mode === "after") w.line(`${target} = ${target} .. ${value}`);
        else w.line(`${target} = ${value} .. ${target}`);
        break;
      }
      case "Arith": {
        const target = this.emitExpr(s.target, 0);
        const value = this.emitExpr(s.value, 0);
        const opTok =
          s.op === "add" ? "+" : s.op === "subtract" ? "-" : s.op === "multiply" ? "*" : "/";
        w.line(`${target} = ${target} ${opTok} ${value}`);
        break;
      }
      case "Assign":
        if (!this.emitIndexedAssign(s.target, s.value, w, "into")) {
          w.line(`${this.emitExpr(s.target, 0)} = ${this.emitExpr(s.value, 0)}`);
        }
        break;
      case "If":
        this.emitIf(s, w);
        break;
      case "RepeatRange":
        this.valueTypes.set(s.varName, { kind: "scalar", name: "integer" });
        w.open(
          `for ${s.varName} = ${this.emitExpr(s.from)}, ${this.emitExpr(s.to)}${s.step ? `, ${this.emitExpr(s.step)}` : ""} do`,
        );
        this.emitBody(s.body, w);
        w.line("::continue::");
        w.close("end");
        break;
      case "RepeatIn": {
        const lt = s.list.kind === "Ident" ? this.valueTypes.get(s.list.name) : undefined;
        if (lt?.kind === "list") this.valueTypes.set(s.varName, lt.of);
        w.open(`for _, ${s.varName} in ipairs(${this.emitExpr(s.list)}) do`);
        this.emitBody(s.body, w);
        w.line("::continue::");
        w.close("end");
        break;
      }
      case "RepeatTimes":
        w.open(`for escI = 1, ${this.emitExpr(s.count)} do`);
        this.emitBody(s.body, w);
        w.line("::continue::");
        w.close("end");
        break;
      case "RepeatWhile":
        w.open(`while ${this.emitExpr(s.cond, 2)} do`);
        this.emitBody(s.body, w);
        w.line("::continue::");
        w.close("end");
        break;
      case "RepeatUntil":
        w.open(`while not (${this.emitExpr(s.cond, 2)}) do`);
        this.emitBody(s.body, w);
        w.line("::continue::");
        w.close("end");
        break;
      case "RepeatForever":
        w.open("while true do");
        this.emitBody(s.body, w);
        w.line("::continue::");
        w.close("end");
        break;
      case "ExitRepeat":
        w.line("break");
        break;
      case "NextRepeat":
        w.line("goto continue");
        break;
      case "LocalDecl":
        this.noteValueType(s.name, s.type, s.init);
        if (s.init) w.line(`local ${s.name} = ${this.emitExpr(s.init, 0)}`);
        else w.line(`local ${s.name}`);
        break;
      case "GlobalUse":
        break;
      case "Return":
        w.line(s.value ? `return ${this.emitExpr(s.value, 0)}` : "return");
        break;
      case "ExitHandler":
        w.line("do return end");
        break;
      case "Answer":
        w.line(`print(${this.emitExpr(s.value, 0)})`);
        break;
      case "ExprStmt":
        w.line(this.emitExpr(s.expr, 0));
        break;
    }
  }

  private emitIf(s: Stmt & { kind: "If" }, w: CodeWriter): void {
    w.open(`if ${this.emitExpr(s.cond, 2)} then`);
    this.emitBody(s.then, w);
    for (const elif of s.elseIfs) {
      w.line(`elseif ${this.emitExpr(elif.cond, 2)} then`);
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

  emit(program: Program, options?: EmitOptions): EmittedFile[] {
    const w = new CodeWriter("  ");
    const main = program.handlers.find((h) => h.isMain);
    const others = program.handlers.filter((h) => !h.isMain);

    for (const g of program.globals) {
      this.noteValueType(g.name, g.type, g.init);
      const init = g.init
        ? this.emitExpr(g.init, 0)
        : this.zeroValue(g.type ?? { kind: "scalar", name: "missing" });
      w.line(`${g.name} = ${init}`);
    }
    if (program.globals.length > 0) w.blank();
    const globalEnv = this.snapshotValueTypes();

    for (const h of others) {
      this.restoreValueTypes(globalEnv);
      for (const p of h.params) if (p.type) this.valueTypes.set(p.name, p.type);
      const params = h.params.map((p) => p.name).join(", ");
      w.open(`function ${h.name}(${params})`);
      this.emitBody(h.body, w);
      w.close("end");
      w.blank();
    }
    if (main) {
      this.restoreValueTypes(globalEnv);
      this.emitBody(main.body, w);
    }

    let content = w.toString();
    const preamble: string[] = [];
    if (this.shims.has("idiv")) preamble.push(LUA_IDIV);
    if (this.shims.has("mod")) preamble.push(LUA_MOD);
    if (content.includes("esc_ask(") && !content.includes("function esc_ask")) {
      preamble.push(LUA_ASK);
    }
    if (preamble.length > 0) content = `${preamble.join("\n\n")}\n\n${content}`;
    return [{ path: `${options?.baseName ?? "main"}.${this.extension}`, content }];
  }
}

const LUA_ASK = [
  "-- esc shim: ask via stdin (MATRIX-CORE §6).",
  "function esc_ask(prompt)",
  "  io.write(prompt)",
  '  return io.read() or ""',
  "end",
].join("\n");

const LUA_IDIV = [
  "-- esc shim: truncating integer division (Lua // floors)",
  "function esc_idiv(a, b)",
  "  local q = a // b",
  "  if q * b ~= a and (a < 0) ~= (b < 0) then q = q + 1 end",
  "  return q",
  "end",
].join("\n");

const LUA_MOD = [
  "-- esc shim: dividend-sign remainder (Lua % keeps the divisor's sign)",
  "function esc_mod(a, b)",
  "  return a - esc_idiv(a, b) * b",
  "end",
].join("\n");
