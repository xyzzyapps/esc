/**
 * Go backend (tier 1).
 * MATRIX deltas: no ternary → IIFE with `any` (MATRIX-OPERATORS §7);
 * unary bitwise-not is `^` (MATRIX-OPERATORS §4 n.1); string ops via the
 * `strings` package; imports collected from feature usage.
 */
import type { BinaryOp, EscType, Expr, Program, Stmt } from "../../ir/nodes.js";
import { type CBraceConfig, CBraceEmitter } from "../base/cbrace.js";
import { CodeWriter } from "../base/writer.js";
import type { EmitOptions, EmittedFile } from "../emitter.js";

export class GoEmitter extends CBraceEmitter {
  readonly target = "go" as const;
  readonly extension = "go";
  readonly needsTypes = true;

  private imports = new Set<string>();
  private needsAsk = false;
  private declared = new Set<string>(); // names known to be in scope (Go needs := vs =)

  constructor() {
    super();
    this.configure(this.buildConfig());
    this.setOp("contains", { prec: 40, form: { kind: "call", name: "strings.Contains" } });
    this.setOp("startsWith", { prec: 40, form: { kind: "call", name: "strings.HasPrefix" } });
    this.setOp("endsWith", { prec: 40, form: { kind: "call", name: "strings.HasSuffix" } });
    this.setOp("mod", { prec: 70, form: { kind: "infix", token: "%", space: true } });
    // Go strings concatenate with + (MATRIX-OPERATORS §2)
    this.setOp("concat", { prec: 60, form: { kind: "infix", token: "+", space: true } });
  }

  private buildConfig(): CBraceConfig {
    return {
      intType: "int64",
      realType: "float64",
      boolType: "bool",
      stringType: "string",
      declare: (type, name, init) => {
        if (init !== null) return type ? `var ${name} ${type} = ${init}` : `${name} := ${init}`;
        return `var ${name} ${type ?? "any"}`;
      },
      forEach: (v, list) => ({ head: `for _, ${v} := range ${list}` }),
      rangeHead: (i, from, to) => `for ${i} := ${from}; ${i} <= ${to}; ${i}++`,
      timesHead: (i, n) => `for ${i} := int64(0); ${i} < ${n}; ${i}++`,
      print: (e) => {
        this.imports.add("fmt");
        return `fmt.Println(${e})`;
      },
      concatToken: "+",
      pow: (a, b) => {
        this.imports.add("math");
        return `math.Pow(${a}, ${b})`;
      },
      divideForm: (x, v) => `${x} = float64(${x}) / float64(${v})`,
      strOf: (e) => {
        this.imports.add("fmt");
        return `fmt.Sprintf("%v", ${e})`;
      },
      realOf: (e) => `float64(${e})`,
      intOf: (e) => `int64(${e})`,
      ask: (prompt) => {
        this.needsAsk = true;
        return `escAsk(${prompt})`;
      },
      zero: (t) => this.zeroOf(t),
      typeOf: (t) => this.goType(t),
      null_: "nil",
      tripCountDeclare: (n, init) => `var ${n} int64 = ${init}`,
      countedLoopHead: (i, from, trip, step) =>
        `for ${i} := ${from}; ${trip} > 0; ${i}, ${trip} = ${i}+${step}, ${trip}-1`,
      whileHead: (cond) => `for ${cond}`,
      untilHead: (cond) => `for !(${cond})`,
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
        return `[]${this.goType(t.of)}{}`;
      case "dictionary":
        return `map[${this.goType(t.key)}]${this.goType(t.value)}{}`;
      case "optional":
        return "nil";
      case "record":
        this.fail("records not yet wired for go", { line: 0, column: 0 });
    }
  }

  private goType(t: EscType): string {
    switch (t.kind) {
      case "scalar":
        switch (t.name) {
          case "integer":
            return "int64";
          case "real":
            return "float64";
          case "boolean":
            return "bool";
          case "string":
            return "string";
          case "missing":
            return "any";
        }
        break;
      case "list":
        return `[]${this.goType(t.of)}`;
      case "dictionary":
        return `map[${this.goType(t.key)}]${this.goType(t.value)}`;
      case "optional":
        return `*${this.goType(t.of)}`;
      case "record":
        return this.fail("record types not yet wired for go", { line: 0, column: 0 });
    }
  }

  protected override emitBinaryOpCustom(op: BinaryOp, left: Expr, right: Expr): string | null {
    // esc div truncates toward zero; int64() truncates real division and is
    // identity on int64 operands (MATRIX-OPERATORS §1 n.1)
    if (op === "intdiv") {
      return `int64((${this.emitExpr(left)}) / (${this.emitExpr(right)}))`;
    }
    // Go has no ternary: IIFE with `any` result (MATRIX-OPERATORS §7).
    if (op === "coalesce") {
      const l = this.emitExpr(left, 0);
      const r = this.emitExpr(right, 0);
      return `func() any { if ${l} != nil { return ${l} }; return ${r} }()`;
    }
    return super.emitBinaryOpCustom(op, left, right);
  }

  protected override listLiteral(items: Expr[]): string {
    // Dynamic lists: `[]any{...}` keeps iteration (`range`) valid without a
    // type checker. Refinement to typed slices lands with the type checker.
    return `[]any{${items.map((i) => this.emitExpr(i)).join(", ")}}`;
  }

  protected override dictLiteral(entries: { key: Expr; value: Expr }[]): string {
    // Dynamic map: `map[any]any{...}` (MATRIX-TYPES §5); typed maps land
    // with the type checker.
    const pairs = entries.map((en) => `${this.emitExpr(en.key)}: ${this.emitExpr(en.value)}`);
    return `map[any]any{${pairs.join(", ")}}`;
  }

  protected override paramForm(type: string, name: string): string {
    return `${name} ${type}`;
  }

  protected override handlerSignature(h: Program["handlers"][number], params: string): string {
    const ret = h.returns ? ` ${this.config.typeOf(h.returns)}` : "";
    return `func ${h.name}(${params})${ret}`;
  }

  protected override emitFunction(h: Program["handlers"][number], w: CodeWriter): void {
    for (const p of h.params) this.declared.add(p.name);
    super.emitFunction(h, w);
  }

  protected override emitStmt(s: Stmt, w: CodeWriter): void {
    if (s.kind === "LocalDecl") this.declared.add(s.name);
    if (s.kind === "RepeatRange" || s.kind === "RepeatIn") this.declared.add(s.varName);
    // first put to an undeclared variable: Go needs `:=` (short declaration)
    if (
      s.kind === "Put" &&
      s.mode === "into" &&
      s.target.kind === "Ident" &&
      !this.declared.has(s.target.name)
    ) {
      w.line(`${s.target.name} := ${this.emitExpr(s.value, 0)};`);
      this.declared.add(s.target.name);
      return;
    }
    super.emitStmt(s, w);
  }

  emit(program: Program, options?: EmitOptions): EmittedFile[] {
    const w = new CodeWriter("	");
    w.line("package main");
    w.blank();

    const main = program.handlers.find((h) => h.isMain);
    const others = program.handlers.filter((h) => !h.isMain);

    for (const g of program.globals) {
      const type = this.config.typeOf(g.type ?? { kind: "scalar", name: "missing" });
      const init = g.init
        ? this.emitExpr(g.init)
        : this.config.zero(g.type ?? { kind: "scalar", name: "missing" });
      w.line(`var ${g.name} ${type} = ${init}`);
      this.declared.add(g.name);
    }
    if (program.globals.length > 0) w.blank();

    for (const h of others) this.emitFunction(h, w);
    if (main) {
      if (others.length > 0) w.blank();
      w.open("func main() {");
      this.emitBody(main.body, w);
      w.close("}");
    }

    let content = w.toString();
    const imports: string[] = [];
    if (this.needsAsk) {
      imports.push('"bufio"', '"os"', '"strings"');
      content =
        [
          "// esc shim: ask via stdin (MATRIX-CORE §6).",
          "func escAsk(prompt string) string {",
          "	fmt.Println(prompt)",
          "	reader := bufio.NewReader(os.Stdin)",
          "	line, _ := reader.ReadString('\\n')",
          '	return strings.TrimRight(line, "\\r\\n")',
          "}",
          "",
        ].join("\n") + content;
    }
    if (this.imports.size > 0) {
      for (const i of [...this.imports].sort()) imports.push(`"${i}"`);
    }
    if (imports.length > 0) {
      const block = ["import (", ...imports.map((i) => `\t${i}`), ")", ""].join("\n");
      content = content.replace("package main\n\n", `package main\n\n${block}`);
    }
    return [{ path: `${options?.baseName ?? "main"}.${this.extension}`, content }];
  }
}
