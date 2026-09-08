/**
 * Objective-C backend (tier 2). C-family core with NSString objects:
 * @"..." literals (MATRIX-TYPES §4), stringByAppendingString concat,
 * hasPrefix/hasSuffix/containsString (MATRIX-OPERATORS §5), BOOL YES/NO,
 * NSLog answer with declaration-tracked formats, @autoreleasepool main.
 */
import type { BinaryOp, EscType, Expr, Program, Stmt } from "../../ir/nodes.js";
import { type CBraceConfig, CBraceEmitter } from "../base/cbrace.js";
import { CodeWriter } from "../base/writer.js";
import { inferValueType } from "../c/infer.js";
import type { EmitOptions, EmittedFile } from "../emitter.js";

export class ObjectiveCEmitter extends CBraceEmitter {
  readonly target = "objectivec" as const;
  readonly extension = "m";
  readonly needsTypes = true;

  private needsAsk = false;
  private typeEnv = new Map<string, EscType>();
  private handlerReturns = new Map<string, EscType>();
  private globals: Program["globals"] = [];

  constructor() {
    super();
    this.configure(this.buildConfig());
    this.setOp("concat", { prec: 60, form: { kind: "infix", token: "CONCAT", space: true } });
    this.setOp("contains", { prec: 40, form: { kind: "method", name: "containsString" } });
    this.setOp("startsWith", { prec: 40, form: { kind: "method", name: "hasPrefix" } });
    this.setOp("endsWith", { prec: 40, form: { kind: "method", name: "hasSuffix" } });
    this.setOp("pow", { prec: 80, right: true, form: { kind: "call", name: "pow" } });
    this.setUnary("not", { prec: 90, form: { kind: "prefix", token: "!", space: false } });
  }

  private buildConfig(): CBraceConfig {
    return {
      intType: "long long",
      realType: "double",
      boolType: "BOOL",
      stringType: "NSString*",
      declare: (type, name, init) => `${type ?? "id"} ${name} = ${init ?? "nil"};`,
      forEach: (v, list) => {
        this.fail("list iteration requires the esc list shim; not yet wired for ObjC", {
          line: 0,
          column: 0,
        });
      },
      rangeHead: (i, from, to) => `for (long long ${i} = ${from}; ${i} <= ${to}; ${i}++)`,
      timesHead: (i, n) => `for (long long ${i} = 0; ${i} < ${n}; ${i}++)`,
      print: (e) => `NSLog(@"%@", ${e});`, // replaced by typed printAnswer
      concatToken: "+",
      pow: (a, b) => `pow(${a}, ${b})`,
      divideForm: (x, v) => `${x} /= (double)(${v})`,
      strOf: (e) => e, // custom coercion below
      realOf: (e) => `(double)(${e})`,
      intOf: (e) => `(long long)(${e})`,
      ask: (prompt) => {
        this.needsAsk = true;
        return `esc_readline([${prompt} UTF8String])`;
      },
      zero: (t) => this.zeroOf(t),
      typeOf: (t) => this.ocType(t),
      null_: "nil",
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
            return "NO";
          case "string":
            return '@""';
          case "missing":
            return "nil";
        }
        break;
      case "list":
        this.fail("list types require the esc list shim; not yet wired for ObjC", {
          line: 0,
          column: 0,
        });
        break;
      case "dictionary":
        this.fail("dictionary types not yet wired for ObjC", { line: 0, column: 0 });
        break;
      case "optional":
        return "nil";
      case "record":
        this.fail("records not yet wired for ObjC", { line: 0, column: 0 });
    }
  }

  private ocType(t: EscType): string {
    switch (t.kind) {
      case "scalar":
        switch (t.name) {
          case "integer":
            return "long long";
          case "real":
            return "double";
          case "boolean":
            return "BOOL";
          case "string":
            return "NSString*";
          case "missing":
            return "id";
        }
        break;
      case "list":
      case "dictionary":
        return "NSArray*";
      case "optional":
        return "NSObject*";
      case "record":
        return this.fail("record types not yet wired for ObjC", { line: 0, column: 0 });
    }
  }

  protected override boolLiteral(v: boolean): string {
    return v ? "YES" : "NO"; // MATRIX-TYPES §4
  }

  protected override stringLiteral(s: string): string {
    return `@"${JSON.stringify(s).slice(1, -1).replace(/\\"/g, '\\"')}"`;
  }

  protected override methodCall(recv: string, name: string, arg: string): string {
    return `[${recv} ${name}: ${arg}]`; // ObjC bracket syntax for methods
  }

  protected override emitBinaryOpCustom(op: BinaryOp, left: Expr, right: Expr): string | null {
    const l = this.emitExpr(left, 0);
    const r = this.emitExpr(right, 0);
    switch (op) {
      case "concat":
        return `[${l} stringByAppendingString: ${r}]`;
      case "realdiv":
        return `((double)(${l})) / ((double)(${r}))`;
      case "coalesce":
        return `(${l} == nil) ? ${r} : ${l}`;
      default:
        return super.emitBinaryOpCustom(op, left, right);
    }
  }

  protected override emitStmt(s: Stmt, w: CodeWriter): void {
    if (s.kind === "LocalDecl" && s.type) this.typeEnv.set(s.name, s.type);
    if (s.kind === "RepeatRange") this.typeEnv.set(s.varName, { kind: "scalar", name: "integer" });
    if ((s.kind === "Put" || s.kind === "Assign") && s.target.kind === "Ident") {
      const inferred = inferValueType(s.value);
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

  protected override emitFunction(h: Program["handlers"][number], w: CodeWriter): void {
    for (const p of h.params) if (p.type) this.typeEnv.set(p.name, p.type);
    super.emitFunction(h, w);
    this.typeEnv.clear();
    for (const g of this.globals)
      this.typeEnv.set(g.name, g.type ?? { kind: "scalar", name: "missing" });
  }

  private printAnswer(e: Expr): string {
    const fmt = this.formatFor(e);
    return `NSLog(@"${fmt}", ${this.emitExpr(e)});`;
  }

  private formatFor(e: Expr): string {
    if (e.kind === "StrLit") return "%@";
    if (e.kind === "IntLit") return "%lld";
    if (e.kind === "RealLit") return "%f";
    if (e.kind === "BoolLit") return "%d";
    if (e.kind === "Binary" && e.op === "concat") return "%@";
    if (e.kind === "IfExpr") return this.formatFor(e.then);
    if (e.kind === "Index" && e.base.kind === "Ident") {
      const t = this.typeEnv.get(e.base.name);
      if (t?.kind === "dictionary") return "%@"; // dict reads are objects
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
            return "%@";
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
            return "%@";
          default:
            break;
        }
      }
    }
    return this.fail(
      "cannot infer NSLog format in ObjC; annotate the expression (as string / as integer / as real)",
      e.pos,
    );
  }

  protected override emitCoerce(e: Expr & { kind: "Coerce" }): string {
    if (e.to.kind === "scalar" && e.to.name === "string") {
      const inner = e.expr;
      if (inner.kind === "StrLit") return this.emitExpr(inner);
      if (inner.kind === "Ident") {
        const t = this.typeEnv.get(inner.name);
        if (t?.kind === "scalar") {
          if (t.name === "integer") {
            return `[NSString stringWithFormat:@"%lld", ${this.emitExpr(inner)}]`;
          }
          if (t.name === "real") {
            return `[NSString stringWithFormat:@"%f", ${this.emitExpr(inner)}]`;
          }
          if (t.name === "string") return this.emitExpr(inner);
          if (t.name === "boolean") {
            return `((${this.emitExpr(inner)}) ? @"true" : @"false")`;
          }
        }
      }
      return this.fail("cannot infer 'as string' lowering in ObjC; annotate the variable", e.pos);
    }
    return super.emitCoerce(e);
  }

  protected override listLiteral(_items: Expr[]): string {
    return this.fail("list literals require the esc list shim; not yet wired for ObjC", {
      line: 0,
      column: 0,
    });
  }

  protected override dictLiteral(entries: { key: Expr; value: Expr }[]): string {
    // @{ key: value } with boxed scalars; keys must be strings (MATRIX-TYPES §5)
    const pairs = entries.map((en) => {
      if (en.key.kind !== "StrLit") {
        this.fail("NSDictionary keys must be string literals for ObjC", en.key.pos);
      }
      const key = this.emitExpr(en.key);
      const val =
        en.value.kind === "StrLit" ? this.emitExpr(en.value) : `@(${this.emitExpr(en.value)})`;
      return `${key}: ${val}`;
    });
    return `@{${pairs.join(", ")}}`;
  }

  emit(program: Program, options?: EmitOptions): EmittedFile[] {
    this.globals = program.globals;
    for (const g of program.globals)
      this.typeEnv.set(g.name, g.type ?? { kind: "scalar", name: "missing" });
    for (const h of program.handlers) if (h.returns) this.handlerReturns.set(h.name, h.returns);

    const w = new CodeWriter("    ");
    const main = program.handlers.find((h) => h.isMain);
    const others = program.handlers.filter((h) => !h.isMain);

    w.line("#import <Foundation/Foundation.h>");
    if (this.needsAsk) w.line('#include "esc_shim.h"');
    w.blank();

    for (const g of program.globals) {
      const type = this.config.typeOf(g.type ?? { kind: "scalar", name: "missing" });
      const init = g.init
        ? this.emitExpr(g.init)
        : this.config.zero(g.type ?? { kind: "scalar", name: "missing" });
      w.line(`static ${type} ${g.name} = ${init};`);
    }
    if (program.globals.length > 0) w.blank();

    for (const h of others) w.line(`${this.prototypeOf(h)};`);
    if (others.length > 0) w.blank();

    for (const h of others) {
      this.emitFunction(h, w);
      w.blank();
    }
    if (main) {
      w.open("int main(void) {");
      w.open("@autoreleasepool {");
      this.emitBody(main.body, w);
      w.line("return 0;");
      w.close("}");
      w.close("}");
    }

    return [{ path: `${options?.baseName ?? "main"}.${this.extension}`, content: w.toString() }];
  }

  private prototypeOf(h: Program["handlers"][number]): string {
    const params = h.params
      .map((p) => {
        if (!p.type)
          return this.fail(
            `untyped parameter '${p.name}' requires a type annotation for ObjC`,
            p.pos,
          );
        return `${this.config.typeOf(p.type)} ${p.name}`;
      })
      .join(", ");
    const ret = h.returns ? this.config.typeOf(h.returns) : "void";
    return `${ret} ${h.name}(${params})`;
  }
}
