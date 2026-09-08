/**
 * Java backend (tier 1). Wraps everything in class EscProgram with static
 * members (MATRIX-FUNCTIONS §1); static main(String[] args) for on main.
 * contains/startsWith/endsWith are String methods; ask uses a Scanner shim.
 */
import type { EscType, Expr, Program } from "../../ir/nodes.js";
import { type CBraceConfig, CBraceEmitter } from "../base/cbrace.js";
import { CodeWriter } from "../base/writer.js";
import type { EmitOptions, EmittedFile } from "../emitter.js";

export class JavaEmitter extends CBraceEmitter {
  readonly target = "java" as const;
  readonly extension = "java";
  readonly needsTypes = true;

  private needsAsk = false;

  constructor() {
    super();
    this.configure(this.buildConfig());
    // Java strings concatenate with + (MATRIX-OPERATORS §2)
    this.setOp("concat", { prec: 60, form: { kind: "infix", token: "+", space: true } });
  }

  private buildConfig(): CBraceConfig {
    return {
      intType: "long",
      realType: "double",
      boolType: "boolean",
      stringType: "String",
      declare: (type, name, init) =>
        init !== null ? `${type ?? "var"} ${name} = ${init};` : `${type ?? "var"} ${name};`,
      forEach: (v, list) => ({ head: `for (var ${v} : ${list})` }),
      rangeHead: (i, from, to) => `for (long ${i} = ${from}; ${i} <= ${to}; ${i}++)`,
      timesHead: (i, n) => `for (long ${i} = 0; ${i} < ${n}; ${i}++)`,
      print: (e) => `System.out.println(${e});`,
      concatToken: "+",
      pow: (a, b) => `Math.pow(${a}, ${b})`,
      divideForm: (x, v) => `${x} /= (double) (${v})`,
      strOf: (e) => `String.valueOf(${e})`,
      realOf: (e) => `(double) (${e})`,
      intOf: (e) => `(long) (${e})`,
      ask: (prompt) => {
        this.needsAsk = true;
        return `escReadLine(${prompt})`;
      },
      zero: (t) => this.zeroOf(t),
      typeOf: (t) => this.javaType(t),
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
        return "new java.util.ArrayList<>()";
      case "dictionary":
        return "new java.util.HashMap<>()";
      case "optional":
        return "null";
      case "record":
        this.fail("records not yet wired for java", { line: 0, column: 0 });
    }
  }

  private javaType(t: EscType): string {
    switch (t.kind) {
      case "scalar":
        switch (t.name) {
          case "integer":
            return "long";
          case "real":
            return "double";
          case "boolean":
            return "boolean";
          case "string":
            return "String";
          case "missing":
            return "Object";
        }
        break;
      case "list":
        return `java.util.List<${boxed(this.javaType(t.of))}>`;
      case "dictionary":
        return `java.util.HashMap<${boxed(this.javaType(t.key))}, ${boxed(this.javaType(t.value))}>`;
      case "optional":
        return this.javaType(t.of);
      case "record":
        return this.fail("record types not yet wired for java", { line: 0, column: 0 });
    }
  }

  protected override listLiteral(items: Expr[]): string {
    // List.of is immutable but iterable; mutation lands with the type checker
    return `java.util.List.of(${items.map((i) => this.emitExpr(i)).join(", ")})`;
  }

  protected override dictLiteral(entries: { key: Expr; value: Expr }[]): string {
    // Map.of is immutable, ≤10 pairs (MATRIX-TYPES §5)
    const flat = entries.flatMap((en) => [this.emitExpr(en.key), this.emitExpr(en.value)]);
    return `java.util.Map.of(${flat.join(", ")})`;
  }

  protected override handlerSignature(h: Program["handlers"][number], params: string): string {
    const ret = h.returns ? this.config.typeOf(h.returns) : "void";
    return `public static ${ret} ${h.name}(${params})`;
  }

  emit(program: Program, options?: EmitOptions): EmittedFile[] {
    const w = new CodeWriter("    ");
    const main = program.handlers.find((h) => h.isMain);
    const others = program.handlers.filter((h) => !h.isMain);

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
      w.open("public static void main(String[] args) {");
      this.emitBody(main.body, w);
      w.close("}");
    }

    if (this.needsAsk) {
      w.blank();
      for (const l of [
        "// esc shim: ask via Scanner (MATRIX-CORE §6).",
        "static java.util.Scanner escScanner = new java.util.Scanner(System.in);",
        "static String escReadLine(String prompt) {",
        "    System.out.println(prompt);",
        '    return escScanner.hasNextLine() ? escScanner.nextLine() : "";',
        "}",
      ]) {
        w.line(l);
      }
    }

    w.pop();
    w.line("}");

    return [
      {
        path: `EscProgram.${this.extension}`,
        content: w.toString(),
      },
    ];
  }
}

/** Java generics need boxed types for collections. */
function boxed(t: string): string {
  switch (t) {
    case "long":
      return "Long";
    case "double":
      return "Double";
    case "boolean":
      return "Boolean";
    default:
      return t;
  }
}
