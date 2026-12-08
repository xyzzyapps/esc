/**
 * C# backend (tier 1). Wraps in class EscProgram with static members;
 * Main(string[] args) entry. Pascal-case string methods per MATRIX-OPERATORS.
 */
import type { EscType, Expr, Program } from "../../ir/nodes.js";
import { type CBraceConfig, CBraceEmitter } from "../base/cbrace.js";
import { CodeWriter } from "../base/writer.js";
import type { EmitOptions, EmittedFile } from "../emitter.js";

export class CSharpEmitter extends CBraceEmitter {
  readonly target = "csharp" as const;
  readonly extension = "cs";
  readonly needsTypes = true;

  private needsAsk = false;

  constructor() {
    super();
    this.configure(this.buildConfig());
    this.setOp("contains", { prec: 40, form: { kind: "method", name: "Contains" } });
    this.setOp("startsWith", { prec: 40, form: { kind: "method", name: "StartsWith" } });
    this.setOp("endsWith", { prec: 40, form: { kind: "method", name: "EndsWith" } });
    // C# strings concatenate with + (MATRIX-OPERATORS §2)
    this.setOp("concat", { prec: 60, form: { kind: "infix", token: "+", space: true } });
    this.setOp("coalesce", { prec: 15, form: { kind: "infix", token: "??", space: true } });
  }

  private buildConfig(): CBraceConfig {
    return {
      intType: "long",
      realType: "double",
      boolType: "bool",
      stringType: "string",
      declare: (type, name, init) =>
        init !== null ? `${type ?? "var"} ${name} = ${init};` : `${type ?? "var"} ${name};`,
      forEach: (v, list) => ({ head: `foreach (var ${v} in ${list})` }),
      rangeHead: (i, from, to) => `for (long ${i} = ${from}; ${i} <= ${to}; ${i}++)`,
      timesHead: (i, n) => `for (long ${i} = 0; ${i} < ${n}; ${i}++)`,
      print: (e) => `Console.WriteLine(${e});`,
      concatToken: "+",
      pow: (a, b) => `Math.Pow(${a}, ${b})`,
      divideForm: (x, v) => `${x} /= (double)(${v})`,
      strOf: (e) => `Convert.ToString(${e})`,
      realOf: (e) => `(double)(${e})`,
      intOf: (e) => `(long)(${e})`,
      ask: (prompt) => {
        this.needsAsk = true;
        return `escAsk(${prompt})`;
      },
      zero: (t) => this.zeroOf(t),
      typeOf: (t) => this.csType(t),
      null_: "null",
    };
  }

  private zeroOf(t: EscType): string {
    switch (t.kind) {
      case "scalar":
        switch (t.name) {
          case "integer":
            return "0L";
          case "real":
            return "0.0";
          case "boolean":
            return "false";
          case "string":
            return '""';
          case "missing":
            return "null";
        }
        break;
      case "list":
        return "new List<object>()";
      case "dictionary":
        return "new Dictionary<object, object>()";
      case "optional":
        return "null";
      case "record":
        this.fail("records not yet wired for csharp", { line: 0, column: 0 });
    }
  }

  private csType(t: EscType): string {
    switch (t.kind) {
      case "scalar":
        switch (t.name) {
          case "integer":
            return "long";
          case "real":
            return "double";
          case "boolean":
            return "bool";
          case "string":
            return "string";
          case "missing":
            return "object";
        }
        break;
      case "list":
        return `List<${this.csType(t.of)}>`;
      case "dictionary":
        return `Dictionary<${this.csType(t.key)}, ${this.csType(t.value)}>`;
      case "optional":
        return `${this.csType(t.of)}?`;
      case "record":
        return this.fail("record types not yet wired for csharp", { line: 0, column: 0 });
    }
  }

  protected override listLiteral(items: Expr[]): string {
    return `new List<object> { ${items.map((i) => this.emitExpr(i)).join(", ")} }`;
  }

  protected override dictLiteral(entries: { key: Expr; value: Expr }[]): string {
    // object/object + indexer initializer keeps mixed keys/values legal (MATRIX-TYPES §5)
    const pairs = entries.map((en) => `[${this.emitExpr(en.key)}] = ${this.emitExpr(en.value)}`);
    return `new Dictionary<object, object> { ${pairs.join(", ")} }`;
  }

  protected override handlerSignature(h: Program["handlers"][number], params: string): string {
    const ret = h.returns ? this.config.typeOf(h.returns) : "void";
    return `public static ${ret} ${h.name}(${params})`;
  }

  emit(program: Program, options?: EmitOptions): EmittedFile[] {
    const w = new CodeWriter("    ");
    const main = program.handlers.find((h) => h.isMain);
    const others = program.handlers.filter((h) => !h.isMain);

    w.line("using System;");
    w.line("using System.Collections.Generic;");
    w.blank();
    w.line("public class EscProgram {");
    w.push();

    for (const g of program.globals) {
      const type = this.config.typeOf(g.type ?? { kind: "scalar", name: "missing" });
      const init = g.init
        ? this.emitExpr(g.init)
        : this.config.zero(g.type ?? { kind: "scalar", name: "missing" });
      w.line(`static ${type} ${g.name} = ${init};`);
    }
    if (program.globals.length > 0) w.blank();

    for (const h of others) {
      this.emitFunction(h, w);
      w.blank();
    }

    if (main) {
      w.open("public static void Main(string[] args) {");
      this.emitBody(main.body, w);
      w.close("}");
    }

    if (this.needsAsk) {
      w.blank();
      for (const l of [
        "// esc shim: ask via Console (MATRIX-CORE §6).",
        "static string escAsk(string prompt) {",
        "    Console.WriteLine(prompt);",
        '    return Console.ReadLine() ?? "";',
        "}",
      ]) {
        w.line(l);
      }
    }

    w.pop();
    w.line("}");

    return [
      { path: `${options?.baseName ?? "EscProgram"}.${this.extension}`, content: w.toString() },
    ];
  }
}
