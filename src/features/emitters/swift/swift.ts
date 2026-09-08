/**
 * Swift backend (tier 1).
 * MATRIX deltas: starts with → hasPrefix, ends with → hasSuffix
 * (MATRIX-OPERATORS §5); pow via Foundation pow(); range loops use
 * `a...b` (closed range); repeat n times uses 0..<n.
 */
import type { EscType, Expr, Program } from "../../ir/nodes.js";
import { type CBraceConfig, CBraceEmitter } from "../base/cbrace.js";
import { CodeWriter } from "../base/writer.js";
import type { EmitOptions, EmittedFile } from "../emitter.js";

export class SwiftEmitter extends CBraceEmitter {
  readonly target = "swift" as const;
  readonly extension = "swift";
  readonly needsTypes = true;

  private needsFoundation = false;
  private needsAsk = false;

  constructor() {
    super();
    this.configure(this.buildConfig());
    this.setOp("contains", { prec: 40, form: { kind: "method", name: "contains" } });
    this.setOp("startsWith", { prec: 40, form: { kind: "method", name: "hasPrefix" } });
    this.setOp("endsWith", { prec: 40, form: { kind: "method", name: "hasSuffix" } });
    this.setOp("pow", { prec: 80, right: true, form: { kind: "call", name: "pow" } });
    // Swift strings concatenate with + (MATRIX-OPERATORS §2)
    this.setOp("concat", { prec: 60, form: { kind: "infix", token: "+", space: true } });
    this.setOp("coalesce", { prec: 15, form: { kind: "infix", token: "??", space: true } });
  }

  private buildConfig(): CBraceConfig {
    return {
      intType: "Int",
      realType: "Double",
      boolType: "Bool",
      stringType: "String",
      declare: (type, name, init) =>
        init !== null
          ? `var ${name}${type ? `: ${type}` : ""} = ${init}`
          : `var ${name}${type ? `: ${type}` : ""}`,
      forEach: (v, list) => ({ head: `for ${v} in ${list}` }),
      rangeHead: (i, from, to) => `for ${i} in (${from})...(${to})`,
      timesHead: (i, n) => `for ${i} in 0..<(${n})`,
      print: (e) => `print(${e})`,
      concatToken: "+",
      pow: (a, b) => {
        this.needsFoundation = true;
        return `pow(${a}, ${b})`;
      },
      divideForm: (x, v) => `${x} = Double(${x}) / Double(${v})`,
      strOf: (e) => `String(${e})`,
      realOf: (e) => `Double(${e})`,
      intOf: (e) => `Int(${e})`,
      ask: (prompt) => {
        this.needsAsk = true;
        return `escAsk(${prompt})`;
      },
      zero: (t) => this.zeroOf(t),
      typeOf: (t) => this.swiftType(t),
      null_: "nil",
      tripCountDeclare: (n, init) => `var ${n} = ${init}`,
      countedLoopHead: (i, from, trip, step) =>
        `for ${i} in stride(from: (${from}), to: ((${from}) + ((${trip}) * (${step}))), by: ${step})`,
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
            return "nil";
        }
        break;
      case "list":
        return "[]";
      case "dictionary":
        return "[:]";
      case "optional":
        return "nil";
      case "record":
        this.fail("records not yet wired for swift", { line: 0, column: 0 });
    }
  }

  private swiftType(t: EscType): string {
    switch (t.kind) {
      case "scalar":
        switch (t.name) {
          case "integer":
            return "Int";
          case "real":
            return "Double";
          case "boolean":
            return "Bool";
          case "string":
            return "String";
          case "missing":
            return "Any";
        }
        break;
      case "list":
        return `[${this.swiftType(t.of)}]`;
      case "dictionary":
        return `[${this.swiftType(t.key)}: ${this.swiftType(t.value)}]`;
      case "optional":
        return `${this.swiftType(t.of)}?`;
      case "record":
        return this.fail("record types not yet wired for swift", { line: 0, column: 0 });
    }
  }

  protected override listLiteral(items: Expr[]): string {
    return `[${items.map((i) => this.emitExpr(i)).join(", ")}]`; // Swift array literal
  }

  protected override dictLiteral(entries: { key: Expr; value: Expr }[]): string {
    // Swift dictionary literal collides with esc list syntax; fine at emit (MATRIX-TYPES §5)
    const pairs = entries.map((en) => `${this.emitExpr(en.key)}: ${this.emitExpr(en.value)}`);
    return `[${pairs.join(", ")}]`;
  }

  protected override paramForm(type: string, name: string): string {
    return `${name}: ${type}`;
  }

  protected override handlerSignature(h: Program["handlers"][number], params: string): string {
    const ret = h.returns ? ` -> ${this.config.typeOf(h.returns)}` : "";
    return `func ${h.name}(${params})${ret}`;
  }

  emit(program: Program, options?: EmitOptions): EmittedFile[] {
    const w = new CodeWriter("    ");
    const main = program.handlers.find((h) => h.isMain);
    const others = program.handlers.filter((h) => !h.isMain);

    for (const g of program.globals) {
      const type = this.config.typeOf(g.type ?? { kind: "scalar", name: "missing" });
      const init = g.init
        ? this.emitExpr(g.init)
        : this.config.zero(g.type ?? { kind: "scalar", name: "missing" });
      w.line(`var ${g.name}: ${type} = ${init}`);
    }
    if (program.globals.length > 0) w.blank();

    for (const h of others) this.emitFunction(h, w);
    if (others.length > 0) w.blank();
    if (main) this.emitBody(main.body, w);

    let content = w.toString();
    if (this.needsAsk) {
      content =
        [
          "// esc shim: ask via stdin (MATRIX-CORE §6).",
          "func escAsk(_ prompt: String) -> String {",
          "    print(prompt)",
          '    guard let line = readLine() else { return "" }',
          "    return line",
          "}",
          "",
        ].join("\n") + content;
    }
    if (this.needsFoundation) content = `import Foundation\n\n${content}`;
    return [{ path: `${options?.baseName ?? "main"}.${this.extension}`, content }];
  }
}
