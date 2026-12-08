/**
 * Dart backend (tier 1).
 * MATRIX deltas: mod → a.remainder(b) (MATRIX-OPERATORS §1 n.8); pow via
 * math.pow with dart:math import; ask via dart:io stdin shim.
 */
import type { EscType, Expr, Program } from "../../ir/nodes.js";
import { type CBraceConfig, CBraceEmitter } from "../base/cbrace.js";
import { CodeWriter } from "../base/writer.js";
import type { EmitOptions, EmittedFile } from "../emitter.js";

export class DartEmitter extends CBraceEmitter {
  readonly target = "dart" as const;
  readonly extension = "dart";
  readonly needsTypes = false;

  private needsMath = false;
  private needsIo = false;

  constructor() {
    super();
    this.configure(this.buildConfig());
    this.setOp("mod", { prec: 70, form: { kind: "method", name: "remainder" } });
    // Dart strings concatenate with +; ~/ is truncating int division
    // (MATRIX-OPERATORS §1 n.1, §2)
    this.setOp("concat", { prec: 60, form: { kind: "infix", token: "+", space: true } });
    this.setOp("intdiv", { prec: 70, form: { kind: "infix", token: "~/", space: true } });
    this.setOp("coalesce", { prec: 15, form: { kind: "infix", token: "??", space: true } });
  }

  private buildConfig(): CBraceConfig {
    return {
      intType: "int",
      realType: "double",
      boolType: "bool",
      stringType: "String",
      declare: (type, name, init) =>
        init !== null
          ? `${type ? `${type} ` : "var "}${name} = ${init};`
          : `${type ?? "var"} ${name};`,
      forEach: (v, list) => ({ head: `for (var ${v} in ${list})` }),
      rangeHead: (i, from, to) => `for (var ${i} = ${from}; ${i} <= ${to}; ${i}++)`,
      timesHead: (i, n) => `for (var ${i} = 0; ${i} < ${n}; ${i}++)`,
      print: (e) => `print(${e});`,
      concatToken: "+",
      pow: (a, b) => {
        this.needsMath = true;
        return `math.pow(${a}, ${b})`;
      },
      divideForm: (x, v) => `${x} /= ${v}`,
      strOf: (e) => `${e}.toString()`,
      realOf: (e) => `(${e}).toDouble()`,
      intOf: (e) => `(${e}).toInt()`,
      ask: (prompt) => {
        this.needsIo = true;
        return `escAsk(${prompt})`;
      },
      zero: (t) => this.zeroOf(t),
      typeOf: (t) => this.dartType(t),
      null_: "null",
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
            return "null";
        }
        break;
      case "list":
        return "[]";
      case "dictionary":
        return "{}";
      case "optional":
        return "null";
      case "record":
        this.fail("records not yet wired for dart", { line: 0, column: 0 });
    }
  }

  private dartType(t: EscType): string {
    switch (t.kind) {
      case "scalar":
        switch (t.name) {
          case "integer":
            return "int";
          case "real":
            return "double";
          case "boolean":
            return "bool";
          case "string":
            return "String";
          case "missing":
            return "dynamic";
        }
        break;
      case "list":
        return `List<${this.dartType(t.of)}>`;
      case "dictionary":
        return `Map<${this.dartType(t.key)}, ${this.dartType(t.value)}>`;
      case "optional":
        return `${this.dartType(t.of)}?`;
      case "record":
        return this.fail("record types not yet wired for dart", { line: 0, column: 0 });
    }
  }

  protected override listLiteral(items: Expr[]): string {
    // Dynamic lists: List<dynamic> keeps `for-in` valid without type info.
    return `[${items.map((i) => this.emitExpr(i)).join(", ")}]`;
  }

  protected override dictLiteral(entries: { key: Expr; value: Expr }[]): string {
    // Dynamic map: Map<dynamic, dynamic> literal (MATRIX-TYPES §5)
    const pairs = entries.map((en) => `${this.emitExpr(en.key)}: ${this.emitExpr(en.value)}`);
    return `{${pairs.join(", ")}}`;
  }

  protected override paramForm(type: string, name: string): string {
    return `${type} ${name}`;
  }

  protected override handlerSignature(h: Program["handlers"][number], params: string): string {
    const ret = h.returns ? this.config.typeOf(h.returns) : "void";
    return `${ret} ${h.name}(${params})`;
  }

  emit(program: Program, options?: EmitOptions): EmittedFile[] {
    const w = new CodeWriter("  ");
    const main = program.handlers.find((h) => h.isMain);
    const others = program.handlers.filter((h) => !h.isMain);

    for (const g of program.globals) {
      const type = g.type ? this.config.typeOf(g.type) : null;
      const init = g.init
        ? this.emitExpr(g.init)
        : this.config.zero(g.type ?? { kind: "scalar", name: "missing" });
      w.line(type ? `${type} ${g.name} = ${init};` : `var ${g.name} = ${init};`);
    }
    if (program.globals.length > 0) w.blank();

    for (const h of others) this.emitFunction(h, w);
    if (main) {
      if (others.length > 0) w.blank();
      w.open("void main() {");
      this.emitBody(main.body, w);
      w.close("}");
    }

    let content = w.toString();
    const imports: string[] = [];
    if (this.needsMath) imports.push("import 'dart:math' as math;");
    if (this.needsIo) imports.push("import 'dart:io';");
    if (this.needsIo) {
      content =
        [
          "// esc shim: ask via stdin (MATRIX-CORE §6).",
          "String escAsk(String prompt) {",
          "  stdout.write(prompt);",
          '  return stdin.readLineSync(encoding: utf8) ?? "";',
          "}",
          "",
        ].join("\n") + content;
    }
    if (imports.length > 0) content = `${imports.join("\n")}\n\n${content}`;
    return [{ path: `${options?.baseName ?? "main"}.${this.extension}`, content }];
  }
}
