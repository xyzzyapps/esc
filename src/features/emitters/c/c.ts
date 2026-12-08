/**
 * C backend (tier 2).
 * MATRIX deltas: realdiv with explicit double casts (MATRIX-OPERATORS §1);
 * string ops via esc_shim.h (MATRIX-OPERATORS §5); printf format selection
 * via a declaration-tracking type environment (unannotated expressions get
 * a precise "annotate" error per the MATRIX-CORE diagnostics contract);
 * prototypes for all handlers (MATRIX-FUNCTIONS §2).
 */
import type { BinaryOp, EscType, Expr, Program, Stmt } from "../../ir/nodes.js";
import { typeName } from "../../ir/nodes.js";
import { type CBraceConfig, CBraceEmitter } from "../base/cbrace.js";
import { PRIMARY } from "../base/expr.js";
import { CodeWriter } from "../base/writer.js";
import type { EmitOptions, EmittedFile } from "../emitter.js";
import { inferValueType } from "./infer.js";
import { ESC_SHIM_H } from "./shim.js";

export class CEmitter extends CBraceEmitter {
  readonly target = "c" as const;
  readonly extension = "c";
  readonly needsTypes = true;

  private needsMath = false;
  private needsAsk = false;
  private typeEnv = new Map<string, EscType>();
  private handlerReturns = new Map<string, EscType>();

  constructor() {
    super();
    this.configure(this.buildConfig());
    this.setOp("realdiv", { prec: 70, form: { kind: "infix", token: "/", space: true } }); // custom below
    this.setOp("concat", { prec: 60, form: { kind: "call", name: "esc_strcat" } });
    this.setOp("contains", { prec: 40, form: { kind: "call", name: "esc_contains" } });
    this.setOp("startsWith", { prec: 40, form: { kind: "call", name: "esc_startswith" } });
    this.setOp("endsWith", { prec: 40, form: { kind: "call", name: "esc_endswith" } });
    this.setOp("pow", { prec: 80, right: true, form: { kind: "call", name: "pow" } });
    this.setUnary("not", { prec: 90, form: { kind: "prefix", token: "!", space: false } });
  }

  private buildConfig(): CBraceConfig {
    return {
      intType: "long long",
      realType: "double",
      boolType: "bool",
      stringType: "const char*",
      declare: (type, name, init) => `${type ?? "/* untyped */"} ${name} = ${init ?? "0"};`,
      forEach: (v, list) => {
        // C lists need the shim list type; not wired in v1
        this.fail("list iteration requires the esc list shim; not yet wired for C", {
          line: 0,
          column: 0,
        });
      },
      rangeHead: (i, from, to) => `for (long long ${i} = ${from}; ${i} <= ${to}; ${i}++)`,
      timesHead: (i, n) => `for (long long ${i} = 0; ${i} < ${n}; ${i}++)`,
      print: (e) => `printf("%s\\n", ${e});`, // replaced by typed printAnswer
      concatToken: "+",
      pow: (a, b) => {
        this.needsMath = true;
        return `pow(${a}, ${b})`;
      },
      divideForm: (x, v) => `${x} /= (double)(${v})`,
      strOf: (e) => e, // custom coercion below
      realOf: (e) => `(double)(${e})`,
      intOf: (e) => `(long long)(${e})`,
      ask: (prompt) => {
        this.needsAsk = true;
        return `esc_readline(${prompt})`;
      },
      zero: (t) => this.zeroOf(t),
      typeOf: (t) => this.cType(t),
      null_: "NULL",
    };
  }

  private zeroOf(t: EscType): string {
    switch (t.kind) {
      case "scalar":
        switch (t.name) {
          case "integer":
            return "0";
          case "real":
            return "0.0";
          case "boolean":
            return "false";
          case "string":
            return '""';
          case "missing":
            return "NULL";
        }
        break;
      case "list":
        return `${this.cListType(t).replace(/\*$/, "")}_new()`;
      case "dictionary":
        return "EscDict_new()";
      case "optional":
        return "NULL";
      case "record":
        this.fail("records not yet wired for C", { line: 0, column: 0 });
    }
  }

  private cScalarOf(t: EscType): "integer" | "real" | "string" | null {
    if (t.kind === "list" && t.of.kind === "scalar") {
      if (t.of.name === "integer" || t.of.name === "real" || t.of.name === "string")
        return t.of.name;
    }
    return null;
  }

  private cType(t: EscType): string {
    switch (t.kind) {
      case "scalar":
        switch (t.name) {
          case "integer":
            return "long long";
          case "real":
            return "double";
          case "boolean":
            return "bool";
          case "string":
            return "const char*";
          case "missing":
            return "void*";
        }
        break;
      case "list":
        return this.cListType(t);
      case "dictionary":
        // string→string EscDict shim (MATRIX-TYPES §5)
        if (
          t.key.kind === "scalar" &&
          t.key.name === "string" &&
          t.value.kind === "scalar" &&
          t.value.name === "string"
        )
          return "EscDict*";
        return this.fail(
          "C dictionaries are string-to-string in v1; annotate 'dictionary of string to string'",
          { line: 0, column: 0 },
        );
      case "optional":
        return `${this.cType(t.of)}*`;
      case "record":
        return this.fail("record types not yet wired for C", { line: 0, column: 0 });
    }
  }

  // -- typed printf / string coercion (needs the declaration environment) ----

  protected override emitStmt(s: Stmt, w: CodeWriter): void {
    if (s.kind === "LocalDecl" && s.type) this.typeEnv.set(s.name, s.type);
    if (s.kind === "RepeatRange") this.typeEnv.set(s.varName, { kind: "scalar", name: "integer" });
    if (s.kind === "RepeatIn") {
      this.emitListForEach(s, w);
      return;
    }
    if (
      (s.kind === "Put" || s.kind === "Assign") &&
      s.target.kind === "Ident" &&
      s.value.kind === "Index"
    ) {
      // v gets the element type of the indexed list
      if (s.value.base.kind === "Ident") {
        const lt = this.typeEnv.get(s.value.base.name);
        const elem = lt ? this.cScalarOf(lt) : null;
        if (elem && !this.typeEnv.has(s.target.name)) {
          this.typeEnv.set(s.target.name, { kind: "scalar", name: elem });
        }
      }
    }
    if (
      (s.kind === "Put" || s.kind === "Assign") &&
      s.target.kind === "Index" &&
      s.target.base.kind === "Ident"
    ) {
      const bt = this.typeEnv.get(s.target.base.name);
      if (bt?.kind === "dictionary") {
        // put v into d["k"] → EscDict_put
        const key = this.cKeyStr(s.target.index);
        const val = this.cToStr(s.value);
        w.line(`EscDict_put(${s.target.base.name}, ${key}, ${val});`);
        return;
      }
    }
    if (
      s.kind === "Put" &&
      s.mode === "into" &&
      s.target.kind === "Ident" &&
      !this.typeEnv.has(s.target.name) &&
      s.value.kind === "DictLit"
    ) {
      // first put of a dict literal declares an EscDict
      this.typeEnv.set(s.target.name, {
        kind: "dictionary",
        key: { kind: "scalar", name: "string" },
        value: { kind: "scalar", name: "string" },
      });
      w.line(`EscDict* ${s.target.name} = ${this.emitExpr(s.value, 0)};`);
      return;
    }
    if (s.kind === "Put" && s.target.kind === "Ident") {
      const lt = this.typeEnv.get(s.target.name);
      if (s.mode !== "into" && lt?.kind === "list") {
        const prefix = this.listPrefix(lt);
        const v = this.emitExpr(s.value, 0);
        if (s.mode === "after") w.line(`${prefix}_push(${s.target.name}, ${v});`);
        else w.line(`${prefix}_insert(${s.target.name}, 0, ${v});`);
        return;
      }
      if (s.mode !== "into" && lt?.kind === "scalar" && lt.name === "string") {
        // strings are immutable in C: after/before rebuild via esc_strcat
        const t = s.target.name;
        const v = this.cToStr(s.value);
        w.line(
          s.mode === "after" ? `${t} = esc_strcat(${t}, ${v});` : `${t} = esc_strcat(${v}, ${t});`,
        );
        return;
      }
      if (s.mode === "into" && !lt) {
        // first put to an undeclared variable = declaration (C needs types);
        // register BEFORE rendering the value so nested reads resolve
        const inferred = inferValueType(s.value, this.handlerReturns);
        if (!inferred) {
          this.fail(
            `cannot infer the type of '${s.target.name}' in C; declare it with 'local ${s.target.name} as ...' or coerce the value`,
            s.pos,
          );
        }
        const T = this.config.typeOf({ kind: "scalar", name: inferred });
        this.typeEnv.set(s.target.name, { kind: "scalar", name: inferred });
        w.line(`${T} ${s.target.name} = ${this.emitExpr(s.value, 0)};`);
        return;
      }
    }
    if ((s.kind === "Put" || s.kind === "Assign") && s.target.kind === "Ident") {
      // type inference for printf formatting (variable already declared)
      const inferred = inferValueType(s.value, this.handlerReturns);
      if (inferred && !this.typeEnv.has(s.target.name)) {
        this.typeEnv.set(s.target.name, { kind: "scalar", name: inferred });
      }
    }
    if (s.kind === "Answer") {
      w.line(this.printAnswer(s.value));
      return;
    }
    super.emitStmt(s, w);
  }

  private listPrefix(t: EscType): string {
    const ct = this.cListType(t);
    return ct.replace(/\*$/, "");
  }

  /** for-each over a typed shim list (MATRIX-LOOPS §3 n.3). */
  private emitListForEach(s: Stmt & { kind: "RepeatIn" }, w: CodeWriter): void {
    if (s.list.kind !== "Ident") {
      this.fail("list iteration requires a simple list variable in C", s.pos);
      return;
    }
    const lt = this.typeEnv.get(s.list.name);
    if (!lt || lt.kind !== "list") {
      this.fail(`'${s.list.name}' is not a known list variable in C`, s.pos);
      return;
    }
    const elem = this.cScalarOf(lt);
    if (!elem) {
      this.fail(`list element type ${typeName(lt.of)} not supported for C iteration`, s.pos);
      return;
    }
    const T = elem === "integer" ? "long long" : elem === "real" ? "double" : "const char*";
    this.typeEnv.set(s.varName, { kind: "scalar", name: elem });
    w.open(`for (size_t escJ = 0; escJ < (${s.list.name})->len; escJ++) {`);
    w.line(`${T} ${s.varName} = (${s.list.name})->items[escJ];`);
    this.emitBody(s.body, w);
    w.close("}");
  }

  protected override emitFunction(h: Program["handlers"][number], w: CodeWriter): void {
    for (const p of h.params) if (p.type) this.typeEnv.set(p.name, p.type);
    super.emitFunction(h, w);
    this.typeEnv.clear(); // params are function-scoped; globals re-added below
    for (const g of this.globals)
      this.typeEnv.set(g.name, g.type ?? { kind: "scalar", name: "missing" });
  }

  private globals: Program["globals"] = [];

  private printAnswer(e: Expr): string {
    const fmt = this.formatFor(e);
    return `printf("${fmt}\\n", ${this.emitExpr(e)});`;
  }

  private formatFor(e: Expr): string {
    if (e.kind === "StrLit") return "%s";
    if (e.kind === "IntLit") return "%lld";
    if (e.kind === "RealLit") return "%f";
    if (e.kind === "BoolLit") return "%d";
    if (e.kind === "Binary" && e.op === "concat") return "%s"; // concat is string-typed by construction
    if (e.kind === "IfExpr") return this.formatFor(e.then);
    if (e.kind === "Index" && e.base.kind === "Ident") {
      const t = this.typeEnv.get(e.base.name);
      if (t?.kind === "dictionary") return "%s"; // EscDict reads are strings
    }
    if (e.kind === "Call") {
      const t = this.handlerReturns.get(e.name);
      if (t?.kind === "scalar") {
        switch (t.name) {
          case "integer":
            return "%lld";
          case "real":
            return "%f";
          case "boolean":
            return "%d";
          case "string":
            return "%s";
          default:
            break;
        }
      }
    }
    if (e.kind === "Ident") {
      const t = this.typeEnv.get(e.name);
      if (t?.kind === "scalar") {
        switch (t.name) {
          case "integer":
            return "%lld";
          case "real":
            return "%f";
          case "boolean":
            return "%d";
          case "string":
            return "%s";
          default:
            break;
        }
      }
    }
    return this.fail(
      "cannot infer printf format in C; annotate the expression (as string / as integer / as real)",
      e.pos,
    );
  }

  protected override emitBinaryOpCustom(op: BinaryOp, left: Expr, right: Expr): string | null {
    if (op === "realdiv") {
      // esc divide is real; C needs explicit casts (MATRIX-OPERATORS §1)
      return `((double)(${this.emitExpr(left)})) / ((double)(${this.emitExpr(right)}))`;
    }
    if (op === "mod") return `${this.emitExpr(left, 71)} % ${this.emitExpr(right, 71)}`;
    return super.emitBinaryOpCustom(op, left, right);
  }

  protected override emitCoerce(e: Expr & { kind: "Coerce" }): string {
    if (e.to.kind === "scalar" && e.to.name === "string") {
      const inner = e.expr;
      if (inner.kind === "StrLit") return this.emitExpr(inner);
      if (inner.kind === "Ident") {
        const t = this.typeEnv.get(inner.name);
        if (t?.kind === "scalar") {
          if (t.name === "integer") return `esc_int_to_str(${this.emitExpr(inner)})`;
          if (t.name === "real") return `esc_real_to_str(${this.emitExpr(inner)})`;
          if (t.name === "string") return this.emitExpr(inner);
          if (t.name === "boolean") return `((${this.emitExpr(inner)}) ? "true" : "false")`;
        }
      }
      return this.fail(
        "cannot infer 'as string' lowering in C; annotate the variable or use a literal",
        e.pos,
      );
    }
    return super.emitCoerce(e);
  }

  /** Typed list shims: integer/real/string lists (MATRIX-TYPES §3). */
  private cListType(t: EscType): string {
    if (t.kind !== "list")
      return this.fail(`expected list type, got ${typeName(t)}`, { line: 0, column: 0 });
    if (t.of.kind === "scalar") {
      switch (t.of.name) {
        case "integer":
          return "EscIntList*";
        case "real":
          return "EscRealList*";
        case "string":
          return "EscStrList*";
        default:
          break;
      }
    }
    return this.fail(`list of ${typeName(t.of)} not supported for C (scalar elements only in v1)`, {
      line: 0,
      column: 0,
    });
  }

  /** Infer the element kind of a list literal from its items. */
  private literalElemKind(items: Expr[]): "integer" | "real" | "string" | null {
    if (items.length === 0) return null;
    const kinds = items.map((i) => {
      if (
        i.kind === "IntLit" ||
        (i.kind === "Unary" && i.op === "neg" && i.operand.kind === "IntLit")
      )
        return "integer";
      if (
        i.kind === "RealLit" ||
        (i.kind === "Unary" && i.op === "neg" && i.operand.kind === "RealLit")
      )
        return "real";
      if (i.kind === "StrLit") return "string";
      if (i.kind === "Ident") {
        const t = this.typeEnv.get(i.name);
        if (t?.kind === "scalar") return t.name;
      }
      return null;
    });
    const first = kinds[0];
    if (first && kinds.every((k) => k === first)) return first as "integer" | "real" | "string";
    return null;
  }

  protected override indexRead(e: Expr & { kind: "Index" }): string {
    if (e.base.kind === "Ident") {
      const lt = this.typeEnv.get(e.base.name);
      if (lt?.kind === "list") {
        return `(${e.base.name})->items[${this.emitExpr(e.index)}]`;
      }
      if (lt?.kind === "dictionary") {
        return `EscDict_get(${e.base.name}, ${this.cKeyStr(e.index)})`;
      }
    }
    return this.indexForm(this.emitExpr(e.base, PRIMARY), this.emitExpr(e.index));
  }

  protected override listLiteral(items: Expr[]): string {
    const kind = this.literalElemKind(items);
    if (!kind) {
      return this.fail(
        "cannot infer list element type for C; annotate the variable (list of integer / real / string)",
        { line: 0, column: 0 },
      );
    }
    const rendered = items.map((i) => {
      const text = this.emitExpr(i, 0);
      if (kind === "integer") return `(long long)(${text})`;
      if (kind === "real") return `(double)(${text})`;
      return text;
    });
    const lit =
      kind === "integer"
        ? "EscIntList_lit"
        : kind === "real"
          ? "EscRealList_lit"
          : "EscStrList_lit";
    return `${lit}(${items.length}, ${rendered.join(", ")})`;
  }

  /** Stringify a dict entry value for the string→string EscDict shim. */
  private cToStr(e: Expr): string {
    if (e.kind === "StrLit") return this.emitExpr(e);
    if (e.kind === "IntLit") return `esc_int_to_str(${this.emitExpr(e)})`;
    if (e.kind === "RealLit") return `esc_real_to_str(${this.emitExpr(e)})`;
    if (e.kind === "BoolLit") return `((${this.emitExpr(e)}) ? "true" : "false")`;
    if (e.kind === "AskExpr") return this.emitExpr(e); // esc_readline returns char*
    if (e.kind === "Binary" && e.op === "concat") return this.emitExpr(e); // esc_strcat
    if (e.kind === "Call") {
      const t = this.handlerReturns.get(e.name);
      if (t?.kind === "scalar" && t.name === "string") return this.emitExpr(e);
    }
    if (e.kind === "Ident") {
      const t = this.typeEnv.get(e.name);
      if (t?.kind === "scalar") {
        if (t.name === "integer") return `esc_int_to_str(${this.emitExpr(e)})`;
        if (t.name === "real") return `esc_real_to_str(${this.emitExpr(e)})`;
        if (t.name === "string") return this.emitExpr(e);
        if (t.name === "boolean") return `((${this.emitExpr(e)}) ? "true" : "false")`;
      }
    }
    return this.fail(
      "cannot convert dict entry to string in C; use string/integer/real/boolean values",
      e.pos,
    );
  }

  private cKeyStr(e: Expr): string {
    if (e.kind === "StrLit") return this.emitExpr(e);
    if (e.kind === "Ident") {
      const t = this.typeEnv.get(e.name);
      if (t?.kind === "scalar" && t.name === "string") return this.emitExpr(e);
    }
    return this.fail("dict keys must be strings in C", e.pos);
  }

  protected override dictLiteral(entries: { key: Expr; value: Expr }[]): string {
    // EscDict string→string shim (MATRIX-TYPES §5)
    const flat = entries.flatMap((en) => [this.cKeyStr(en.key), this.cToStr(en.value)]);
    return `EscDict_lit(${entries.length}, ${flat.join(", ")})`;
  }

  emit(program: Program, options?: EmitOptions): EmittedFile[] {
    this.globals = program.globals;
    for (const g of program.globals)
      this.typeEnv.set(g.name, g.type ?? { kind: "scalar", name: "missing" });
    for (const h of program.handlers) if (h.returns) this.handlerReturns.set(h.name, h.returns);

    const w = new CodeWriter("    ");
    const main = program.handlers.find((h) => h.isMain);
    const others = program.handlers.filter((h) => !h.isMain);

    w.line("#include <stdio.h>");
    w.line("#include <stdlib.h>");
    w.line("#include <math.h>");
    w.line('#include "esc_shim.h"');
    w.blank();

    // globals at file scope (MATRIX-FUNCTIONS §3)
    for (const g of program.globals) {
      const type = this.config.typeOf(g.type ?? { kind: "scalar", name: "missing" });
      const init = g.init
        ? this.emitExpr(g.init)
        : this.config.zero(g.type ?? { kind: "scalar", name: "missing" });
      w.line(`static ${type} ${g.name} = ${init};`);
    }
    if (program.globals.length > 0) w.blank();

    // prototypes first: mutual recursion + any-order declarations (MATRIX-FUNCTIONS §2)
    for (const h of others) w.line(`${this.prototypeOf(h)};`);
    if (others.length > 0) w.blank();

    for (const h of others) {
      this.emitFunction(h, w);
      w.blank();
    }
    if (main) {
      w.open("int main(void) {");
      this.emitBody(main.body, w);
      w.line("return 0;");
      w.close("}");
    }

    const shimFile: EmittedFile = { path: "esc_shim.h", content: ESC_SHIM_H };
    return [
      shimFile,
      { path: `${options?.baseName ?? "main"}.${this.extension}`, content: w.toString() },
    ];
  }

  private prototypeOf(h: Program["handlers"][number]): string {
    const params = h.params
      .map((p) => {
        if (!p.type)
          return this.fail(`untyped parameter '${p.name}' requires a type annotation for C`, p.pos);
        return `${this.config.typeOf(p.type)} ${p.name}`;
      })
      .join(", ");
    const ret = h.returns ? this.config.typeOf(h.returns) : "void";
    return `${ret} ${h.name}(${params})`;
  }
}
