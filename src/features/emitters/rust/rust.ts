/**
 * Rust backend (tier 2). let-mut locals, method string ops, format! concat,
 * f64::powf casts (MATRIX-OPERATORS §1/§5); Option/unwrap_or for coalesce;
 * #![allow(non_snake_case)] keeps esc names verbatim (MATRIX-FUNCTIONS §1).
 */
import type { BinaryOp, EscType, Expr, Program, Stmt, UnaryOp } from "../../ir/nodes.js";
import { typeName } from "../../ir/nodes.js";
import { type CBraceConfig, CBraceEmitter } from "../base/cbrace.js";
import { CodeWriter } from "../base/writer.js";
import type { EmitOptions, EmittedFile } from "../emitter.js";

export class RustEmitter extends CBraceEmitter {
  readonly target = "rust" as const;
  readonly extension = "rs";
  readonly needsTypes = true;

  private needsAsk = false;
  private typeEnv = new Map<string, EscType>();
  private globals: Program["globals"] = [];

  constructor() {
    super();
    this.configure(this.buildConfig());
    this.setOp("concat", { prec: 60, form: { kind: "call", name: "format!" } });
    this.setOp("contains", { prec: 40, form: { kind: "method", name: "contains" } });
    this.setOp("startsWith", { prec: 40, form: { kind: "method", name: "starts_with" } });
    this.setOp("endsWith", { prec: 40, form: { kind: "method", name: "ends_with" } });
    this.setOp("coalesce", { prec: 15, form: { kind: "method", name: "unwrap_or" } });
    this.setUnary("not", { prec: 90, form: { kind: "prefix", token: "!", space: false } });
    this.setUnary("bnot", { prec: 90, form: { kind: "prefix", token: "!", space: false } });
    this.setOp("pow", {
      prec: 80,
      right: true,
      form: { kind: "infix", token: "POW", space: true },
    });
  }

  private buildConfig(): CBraceConfig {
    return {
      intType: "i64",
      realType: "f64",
      boolType: "bool",
      stringType: "String",
      declare: (type, name, init) =>
        `let mut ${name}${type ? `: ${type}` : ""} = ${init ?? "Default::default()"};`,
      forEach: (v, list) => ({ head: `for ${v} in &${list}` }),
      rangeHead: (i, from, to) => `for ${i} in (${from})..=(${to})`,
      timesHead: (i, n) => `for ${i} in 0..(${n})`,
      print: (e) => `println!("{}", ${e});`,
      concatToken: "+",
      pow: (a, b) => `((${a}) as f64).powf((${b}) as f64)`,
      divideForm: (x, v) => `${x} = (${x} as f64) / (${v} as f64)`,
      strOf: (e) => `${e}.to_string()`,
      realOf: (e) => `(${e}) as f64`,
      intOf: (e) => `(${e}) as i64`,
      ask: (prompt) => {
        this.needsAsk = true;
        return `esc_ask(${prompt})`;
      },
      zero: (t) => this.zeroOf(t),
      typeOf: (t) => this.rsType(t),
      null_: "None",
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
            return 'String::from("")';
          case "missing":
            return "None";
        }
        break;
      case "list":
        return "Vec::new()";
      case "dictionary":
        return "std::collections::HashMap::new()";
      case "optional":
        return "None";
      case "record":
        this.fail("records not yet wired for rust", { line: 0, column: 0 });
    }
  }

  private rsType(t: EscType): string {
    switch (t.kind) {
      case "scalar":
        switch (t.name) {
          case "integer":
            return "i64";
          case "real":
            return "f64";
          case "boolean":
            return "bool";
          case "string":
            return "String";
          case "missing":
            return "()";
        }
        break;
      case "list":
        return `Vec<${this.rsType(t.of)}>`;
      case "dictionary":
        return `std::collections::HashMap<${this.rsType(t.key)}, ${this.rsType(t.value)}>`;
      case "optional":
        return `Option<${this.rsType(t.of)}>`;
      case "record":
        return this.fail("record types not yet wired for rust", { line: 0, column: 0 });
    }
  }

  protected override emitBinaryOpCustom(op: BinaryOp, left: Expr, right: Expr): string | null {
    const l = this.emitExpr(left, 0);
    const r = this.emitExpr(right, 0);
    switch (op) {
      case "pow":
        return `((${l}) as f64).powf((${r}) as f64)`;
      case "realdiv":
        return `(${l}) as f64 / (${r}) as f64`;
      case "concat":
        return `format!("{}{}", ${l}, ${r})`;
      case "coalesce":
        return `${l}.unwrap_or(${r})`;
      default:
        return super.emitBinaryOpCustom(op, left, right);
    }
  }

  protected override emitUnaryOpCustom(op: UnaryOp, operand: Expr): string | null {
    // esc bnot maps to Rust's `!` for integers (MATRIX-OPERATORS §4)
    if (op === "bnot") return `!${this.emitExpr(operand, 90)}`;
    return super.emitUnaryOpCustom(op, operand);
  }

  protected override listLiteral(items: Expr[]): string {
    return `vec![${items.map((i) => this.emitExpr(i)).join(", ")}]`;
  }

  protected override dictLiteral(entries: { key: Expr; value: Expr }[]): string {
    // HashMap::from of (k, v) tuples (MATRIX-TYPES §5)
    const pairs = entries.map((en) => `(${this.emitExpr(en.key)}, ${this.emitExpr(en.value)})`);
    return `std::collections::HashMap::from([${pairs.join(", ")}])`;
  }

  protected override emitStmt(s: Stmt, w: CodeWriter): void {
    if (s.kind === "LocalDecl" && s.type) this.typeEnv.set(s.name, s.type);
    super.emitStmt(s, w);
  }

  protected override emitFunction(h: Program["handlers"][number], w: CodeWriter): void {
    for (const p of h.params) if (p.type) this.typeEnv.set(p.name, p.type);
    super.emitFunction(h, w);
    this.typeEnv.clear();
    for (const g of this.globals)
      this.typeEnv.set(g.name, g.type ?? { kind: "scalar", name: "missing" });
  }

  protected override paramForm(type: string, name: string): string {
    return `${name}: ${type}`;
  }

  protected override handlerSignature(h: Program["handlers"][number], params: string): string {
    const ret = h.returns ? ` -> ${this.config.typeOf(h.returns)}` : "";
    return `fn ${h.name}(${params})${ret}`;
  }

  protected override voidTypeName(): string {
    return "()";
  }

  emit(program: Program, options?: EmitOptions): EmittedFile[] {
    this.globals = program.globals;
    for (const g of program.globals)
      this.typeEnv.set(g.name, g.type ?? { kind: "scalar", name: "missing" });

    const w = new CodeWriter("    ");
    const main = program.handlers.find((h) => h.isMain);
    const others = program.handlers.filter((h) => !h.isMain);

    w.line("#![allow(non_snake_case)]");
    w.line("#![allow(non_upper_case_globals)]");
    if (this.needsAsk) w.line("use std::io::Write;");
    w.blank();

    // Rust globals with interior mutability: Mutex per MATRIX-FUNCTIONS §3 n.3
    for (const g of program.globals) {
      const type = this.config.typeOf(g.type ?? { kind: "scalar", name: "missing" });
      const init = g.init
        ? this.emitExpr(g.init)
        : this.config.zero(g.type ?? { kind: "scalar", name: "missing" });
      w.line(`static ${g.name}: std::sync::Mutex<${type}> = std::sync::Mutex::new(${init});`);
    }
    if (program.globals.length > 0) w.blank();

    for (const h of others) {
      this.emitFunction(h, w);
      w.blank();
    }
    if (main) {
      w.open("fn main() {");
      this.emitBody(main.body, w);
      w.close("}");
    }

    let content = w.toString();
    if (this.needsAsk) {
      content =
        [
          "// esc shim: ask via stdin (MATRIX-CORE §6).",
          "fn esc_ask(prompt: &str) -> String {",
          '    println!("{}", prompt);',
          "    let mut line = String::new();",
          "    std::io::stdin().read_line(&mut line).unwrap();",
          "    line.trim_end_matches(['\\n', '\\r']).to_string()",
          "}",
          "",
        ].join("\n") + content;
    }
    return [{ path: `${options?.baseName ?? "main"}.${this.extension}`, content }];
  }
}
