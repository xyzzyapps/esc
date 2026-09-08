/**
 * PHP backend (tier 1). Variables carry the `$` prefix (ident override);
 * function names do not. MATRIX deltas: strict `===` equality
 * (MATRIX-OPERATORS §2 n.1), intdiv()/fmod(), `.` concat, str_contains.
 */
import type { EscType, Expr, Program } from "../../ir/nodes.js";
import { type CBraceConfig, CBraceEmitter } from "../base/cbrace.js";
import { CodeWriter } from "../base/writer.js";
import type { EmitOptions, EmittedFile } from "../emitter.js";

export class PhpEmitter extends CBraceEmitter {
  readonly target = "php" as const;
  readonly extension = "php";
  readonly needsTypes = false;

  constructor() {
    super();
    this.configure(this.buildConfig());
    this.setOp("contains", { prec: 40, form: { kind: "call", name: "str_contains" } });
    this.setOp("startsWith", { prec: 40, form: { kind: "call", name: "str_starts_with" } });
    this.setOp("endsWith", { prec: 40, form: { kind: "call", name: "str_ends_with" } });
    this.setOp("==", { prec: 30, form: { kind: "infix", token: "===", space: true } });
    this.setOp("!=", { prec: 30, form: { kind: "infix", token: "!==", space: true } });
    this.setOp("concat", { prec: 60, form: { kind: "infix", token: ".", space: true } });
    this.setOp("coalesce", { prec: 15, form: { kind: "infix", token: "??", space: true } });
    this.setUnary("not", { prec: 90, form: { kind: "prefix", token: "!", space: false } });
  }

  private buildConfig(): CBraceConfig {
    return {
      intType: "int",
      realType: "float",
      boolType: "bool",
      stringType: "string",
      declare: (type, name, init) => {
        // PHP has no typed local-variable syntax; types apply to params only
        void type;
        return `$${name} = ${init ?? "null"};`;
      },
      forEach: (v, list) => ({ head: `foreach (${list} as $${v})` }),
      rangeHead: (i, from, to) => `for ($${i} = ${from}; $${i} <= ${to}; $${i}++)`,
      timesHead: (i, n) => `for ($${i} = 0; $${i} < ${n}; $${i}++)`,
      print: (e) => `echo ${e}, PHP_EOL;`,
      concatToken: ".",
      pow: (a, b) => `${a} ** ${b}`,
      divideForm: (x, v) => `${x} /= ${v}`,
      strOf: (e) => `(string)(${e})`,
      realOf: (e) => `(float)(${e})`,
      intOf: (e) => `(int)(${e})`,
      ask: (prompt) => `readline(${prompt})`,
      zero: (t) => this.zeroOf(t),
      typeOf: (t) => this.phpType(t),
      null_: "null",
      tripCountDeclare: (n, init) => `$${n} = ${init};`,
      countedLoopHead: (i, from, trip, step) =>
        `for ($${i} = ${from}; $${trip}-- > 0; $${i} += ${step})`,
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
            return "''";
          case "missing":
            return "null";
        }
        break;
      case "list":
        return "[]";
      case "dictionary":
        return "[]";
      case "optional":
        return "null";
      case "record":
        this.fail("records not yet wired for php", { line: 0, column: 0 });
    }
  }

  private phpType(t: EscType): string {
    switch (t.kind) {
      case "scalar":
        switch (t.name) {
          case "integer":
            return "int";
          case "real":
            return "float";
          case "boolean":
            return "bool";
          case "string":
            return "string";
          case "missing":
            return "mixed";
        }
        break;
      case "list":
        return "array";
      case "dictionary":
        return "array";
      case "optional":
        return `?${this.phpType(t.of)}`;
      case "record":
        return this.fail("record types not yet wired for php", { line: 0, column: 0 });
    }
  }

  protected override ident(name: string): string {
    return `$${name}`;
  }

  protected override funcIdent(name: string): string {
    return name; // PHP functions are not $-prefixed
  }

  protected override listLiteral(items: Expr[]): string {
    return `[${items.map((i) => this.emitExpr(i)).join(", ")}]`;
  }

  protected override dictLiteral(entries: { key: Expr; value: Expr }[]): string {
    // PHP arrays are ordered dictionaries (MATRIX-TYPES §5)
    const pairs = entries.map((en) => `${this.emitExpr(en.key)} => ${this.emitExpr(en.value)}`);
    return `[${pairs.join(", ")}]`;
  }

  protected override paramForm(type: string, name: string): string {
    return `${type} ${this.ident(name)}`;
  }

  protected override handlerSignature(h: Program["handlers"][number], params: string): string {
    const ret = h.returns ? `: ${this.config.typeOf(h.returns)}` : "";
    return `function ${h.name}(${params})${ret}`;
  }

  emit(program: Program, options?: EmitOptions): EmittedFile[] {
    const w = new CodeWriter("    ");
    const main = program.handlers.find((h) => h.isMain);
    const others = program.handlers.filter((h) => !h.isMain);

    w.line("<?php");
    w.blank();
    for (const g of program.globals) {
      const init = g.init
        ? this.emitExpr(g.init)
        : this.config.zero(g.type ?? { kind: "scalar", name: "missing" });
      w.line(`$${g.name} = ${init};`);
    }
    if (program.globals.length > 0) w.blank();

    for (const h of others) this.emitFunction(h, w);
    if (main) this.emitBody(main.body, w);

    return [{ path: `${options?.baseName ?? "main"}.${this.extension}`, content: w.toString() }];
  }
}
