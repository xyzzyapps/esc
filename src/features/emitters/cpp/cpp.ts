/**
 * C++ backend (tier 2). std::string with native + concat; find/compare
 * string ops (MATRIX-OPERATORS §5); std::cout answer (type-agnostic);
 * prototypes for any-order handlers; vector<any> for dynamic lists.
 */
import type { BinaryOp, EscType, Expr, Program, Stmt } from "../../ir/nodes.js";
import { typeName } from "../../ir/nodes.js";
import { type CBraceConfig, CBraceEmitter } from "../base/cbrace.js";
import { CodeWriter } from "../base/writer.js";
import type { EmitOptions, EmittedFile } from "../emitter.js";

export class CppEmitter extends CBraceEmitter {
  readonly target = "cpp" as const;
  readonly extension = "cpp";
  readonly needsTypes = true;

  private typeEnv = new Map<string, EscType>();
  private globals: Program["globals"] = [];

  constructor() {
    super();
    this.configure(this.buildConfig());
    this.setOp("concat", { prec: 60, form: { kind: "infix", token: "+", space: true } });
    this.setOp("pow", { prec: 80, right: true, form: { kind: "call", name: "std::pow" } });
    this.setUnary("not", { prec: 90, form: { kind: "prefix", token: "!", space: false } });
  }

  private buildConfig(): CBraceConfig {
    return {
      intType: "std::int64_t",
      realType: "double",
      boolType: "bool",
      stringType: "std::string",
      declare: (type, name, init) => `${type ?? "auto"} ${name} = ${init ?? "std::int64_t{}"};`,
      forEach: (v, list) => ({ head: `for (const auto& ${v} : ${list})` }),
      rangeHead: (i, from, to) => `for (std::int64_t ${i} = ${from}; ${i} <= ${to}; ${i}++)`,
      timesHead: (i, n) => `for (std::int64_t ${i} = 0; ${i} < ${n}; ${i}++)`,
      print: (e) => `std::cout << ${e} << std::endl;`,
      concatToken: "+",
      pow: (a, b) => `std::pow(${a}, ${b})`,
      divideForm: (x, v) => `${x} /= (double)(${v})`,
      strOf: (e) => `std::to_string(${e})`,
      realOf: (e) => `(double)(${e})`,
      intOf: (e) => `(std::int64_t)(${e})`,
      ask: (prompt) => `esc_readline(${prompt})`,
      zero: (t) => this.zeroOf(t),
      typeOf: (t) => this.cppType(t),
      null_: "std::nullopt",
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
            return "std::nullopt";
        }
        break;
      case "list":
        return "std::vector<std::any>()";
      case "dictionary":
        return this.fail("dictionary types need annotated K/V; not yet wired for C++", {
          line: 0,
          column: 0,
        });
      case "optional":
        return "std::nullopt";
      case "record":
        this.fail("records not yet wired for C++", { line: 0, column: 0 });
    }
  }

  private cppType(t: EscType): string {
    switch (t.kind) {
      case "scalar":
        switch (t.name) {
          case "integer":
            return "std::int64_t";
          case "real":
            return "double";
          case "boolean":
            return "bool";
          case "string":
            return "std::string";
          case "missing":
            return "std::any";
        }
        break;
      case "list":
        return `std::vector<${this.cppType(t.of)}>`;
      case "dictionary":
        return `std::unordered_map<${this.cppType(t.key)}, ${this.cppType(t.value)}>`;
      case "optional":
        return `std::optional<${this.cppType(t.of)}>`;
      case "record":
        return this.fail("record types not yet wired for C++", { line: 0, column: 0 });
    }
  }

  protected override emitBinaryOpCustom(op: BinaryOp, left: Expr, right: Expr): string | null {
    const l = this.emitExpr(left, 0);
    const r = this.emitExpr(right, 0);
    switch (op) {
      case "realdiv":
        return `((double)(${l})) / ((double)(${r}))`;
      case "contains":
        return `(${l}).find(${r}) != std::string::npos`;
      case "startsWith":
        return `(${l}).rfind(${r}, 0) == 0`;
      case "endsWith":
        return `(${l}).size() >= (${r}).size() && (${l}).compare((${l}).size() - (${r}).size()) == 0`;
      case "coalesce":
        return `(${l}).value_or(${r})`;
      default:
        return super.emitBinaryOpCustom(op, left, right);
    }
  }

  protected override emitCoerce(e: Expr & { kind: "Coerce" }): string {
    if (e.to.kind === "scalar" && e.to.name === "string") {
      const inner = e.expr;
      if (inner.kind === "Ident") {
        const t = this.typeEnv.get(inner.name);
        if (t?.kind === "scalar" && t.name === "boolean") {
          // MATRIX-TYPES §6 n.2: bools stringify as words, not 1/0
          return `((${this.emitExpr(inner)}) ? "true" : "false")`;
        }
        if (t?.kind === "scalar" && t.name === "string") return this.emitExpr(inner);
      }
    }
    return super.emitCoerce(e);
  }

  protected override listLiteral(items: Expr[]): string {
    return `std::vector<std::any>{${items.map((i) => this.emitExpr(i)).join(", ")}}`;
  }

  protected override dictLiteral(entries: { key: Expr; value: Expr }[]): string {
    // initializer-list construction of unordered_map; string keys only
    // (MATRIX-TYPES §5 n.6). Value type is inferred so the literal matches
    // annotated `dictionary of string to T` declarations.
    for (const en of entries) {
      if (en.key.kind !== "StrLit") {
        this.fail("unordered_map keys must be string literals for C++", en.key.pos);
      }
    }
    const kind = this.literalValueKind(entries.map((en) => en.value));
    const V =
      kind === "string"
        ? "std::string"
        : kind === "real"
          ? "double"
          : kind === "integer"
            ? "long long"
            : "std::any";
    const pairs = entries.map((en) => `{${this.emitExpr(en.key)}, ${this.emitExpr(en.value)}}`);
    return `std::unordered_map<std::string, ${V}>{${pairs.join(", ")}}`;
  }

  private literalValueKind(values: Expr[]): "string" | "real" | "integer" | null {
    if (values.length === 0) return null;
    const kindOf = (e: Expr): string | null => {
      if (e.kind === "StrLit") return "string";
      if (e.kind === "IntLit") return "integer";
      if (e.kind === "RealLit") return "real";
      return null;
    };
    const first = values[0] ? kindOf(values[0]) : null;
    if (first && values.every((v) => kindOf(v) === first))
      return first as "string" | "real" | "integer";
    return null;
  }

  protected override emitStmt(s: Stmt, w: CodeWriter): void {
    if (s.kind === "LocalDecl" && s.type) this.typeEnv.set(s.name, s.type);
    if (s.kind === "LocalDecl" && s.type?.kind === "dictionary" && s.init?.kind === "DictLit") {
      // annotated dict literal: build the declared unordered_map directly,
      // coercing values to the declared value type where unambiguous
      const V = s.type.value;
      const coerce = (en: { key: Expr; value: Expr }): string => {
        const text = this.emitExpr(en.value);
        if (
          V.kind === "scalar" &&
          V.name === "string" &&
          (en.value.kind === "IntLit" || en.value.kind === "RealLit")
        )
          return `std::to_string(${text})`;
        if (V.kind === "scalar" && V.name === "string" && en.value.kind === "BoolLit")
          return `std::string(${text} ? "true" : "false")`;
        return text;
      };
      const pairs = s.init.entries
        .map((en) => `{${this.emitExpr(en.key)}, ${coerce(en)}}`)
        .join(", ");
      w.line(`${this.cppType(s.type)} ${this.ident(s.name)}{${pairs}};`);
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

  emit(program: Program, options?: EmitOptions): EmittedFile[] {
    this.globals = program.globals;
    for (const g of program.globals)
      this.typeEnv.set(g.name, g.type ?? { kind: "scalar", name: "missing" });

    const w = new CodeWriter("    ");
    const main = program.handlers.find((h) => h.isMain);
    const others = program.handlers.filter((h) => !h.isMain);

    w.line("#include <any>");
    w.line("#include <cmath>");
    w.line("#include <cstdint>");
    w.line("#include <iostream>");
    w.line("#include <string>");
    w.line("#include <vector>");
    w.blank();

    for (const g of program.globals) {
      const type = this.config.typeOf(g.type ?? { kind: "scalar", name: "missing" });
      const init = g.init
        ? this.emitExpr(g.init)
        : this.config.zero(g.type ?? { kind: "scalar", name: "missing" });
      w.line(`static ${type} ${g.name} = ${init};`);
    }
    if (program.globals.length > 0) w.blank();

    // prototypes (MATRIX-FUNCTIONS §2: C++ uses the same uniform rule)
    for (const h of others) w.line(`${this.prototypeOf(h)};`);
    if (others.length > 0) w.blank();

    for (const h of others) {
      this.emitFunction(h, w);
      w.blank();
    }
    if (main) {
      w.open("int main() {");
      this.emitBody(main.body, w);
      w.line("return 0;");
      w.close("}");
    }

    return [{ path: `${options?.baseName ?? "main"}.${this.extension}`, content: w.toString() }];
  }

  private prototypeOf(h: Program["handlers"][number]): string {
    const params = h.params
      .map((p) => {
        if (!p.type)
          return this.fail(
            `untyped parameter '${p.name}' requires a type annotation for C++`,
            p.pos,
          );
        return `${this.config.typeOf(p.type)} ${p.name}`;
      })
      .join(", ");
    const ret = h.returns ? this.config.typeOf(h.returns) : "void";
    return `${ret} ${h.name}(${params})`;
  }
}
