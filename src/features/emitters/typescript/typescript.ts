/**
 * TypeScript backend (tier 1): JS semantics + type annotations (MATRIX-TYPES).
 * ask/answer follows MATRIX-CORE §6 (same escAsk shim as JS).
 */
import type { BinaryOp, EscType, Expr, Program } from "../../ir/nodes.js";
import { type CBraceConfig, CBraceEmitter } from "../base/cbrace.js";
import { CodeWriter } from "../base/writer.js";
import type { EmitOptions, EmittedFile } from "../emitter.js";
import { ESC_APPEND_SHIM } from "../javascript/javascript.js";

export class TypeScriptEmitter extends CBraceEmitter {
  readonly target = "typescript" as const;
  readonly extension = "ts";
  readonly needsTypes = false; // annotations emitted when known

  private needsAsk = false;
  private needsAppend = false;

  constructor() {
    super();
    this.configure(this.buildConfig());
    this.setOp("contains", { prec: 40, form: { kind: "method", name: "includes" } });
    this.setOp("concat", { prec: 60, form: { kind: "infix", token: "+", space: true } });
    this.setOp("coalesce", { prec: 15, form: { kind: "infix", token: "??", space: true } });
  }

  private buildConfig(): CBraceConfig {
    return {
      intType: "number",
      realType: "number",
      boolType: "boolean",
      stringType: "string",
      declare: (type, name, init) =>
        init !== null
          ? `let ${name}${type ? `: ${type}` : ""} = ${init};`
          : `let ${name}${type ? `: ${type}` : ""};`,
      forEach: (v, list) => ({ head: `for (const ${v} of ${list})` }),
      rangeHead: (i, from, to) => `for (let ${i} = ${from}; ${i} <= ${to}; ${i}++)`,
      timesHead: (i, n) => `for (let ${i} = 0; ${i} < ${n}; ${i}++)`,
      print: (e) => `console.log(${e});`,
      concatToken: "+",
      appendForm: (target, value, mode) => {
        this.needsAppend = true;
        return mode === "after"
          ? `escAppend(${target}, ${value})`
          : `escPrepend(${target}, ${value})`;
      },
      pow: (a, b) => `${a} ** ${b}`,
      divideForm: (x, v) => `${x} /= ${v}`,
      strOf: (e) => `String(${e})`,
      realOf: (e) => `(${e}) * 1.0`,
      intOf: (e) => `Math.trunc(${e})`,
      ask: (prompt) => {
        this.needsAsk = true;
        return `escAsk(${prompt})`;
      },
      zero: (t) => this.zeroOf(t),
      typeOf: (t) => this.tsType(t),
      null_: "null",
      tripCountDeclare: (n, init) => `let ${n}: number = ${init};`,
      countedLoopHead: (i, from, trip, step) =>
        `for (let ${i} = ${from}; ${trip}-- > 0; ${i} += ${step})`,
    };
  }

  private zeroOf(t: EscType): string {
    switch (t.kind) {
      case "list":
        return "[]";
      case "dictionary":
        return "new Map()";
      case "optional":
        return "null";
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
      case "record":
        this.fail("records not yet wired for typescript", { line: 0, column: 0 });
    }
  }

  private tsType(t: EscType): string {
    switch (t.kind) {
      case "scalar":
        switch (t.name) {
          case "integer":
          case "real":
            return "number";
          case "boolean":
            return "boolean";
          case "string":
            return "string";
          case "missing":
            return "null";
        }
        break;
      case "list":
        return `${this.tsType(t.of)}[]`;
      case "dictionary":
        return `Map<${this.tsType(t.key)}, ${this.tsType(t.value)}>`;
      case "optional":
        return `${this.tsType(t.of)} | null`;
      case "record":
        return `{ ${t.fields.map((f) => `${f.name}: ${this.tsType(f.type)}`).join("; ")} }`;
    }
  }

  protected override emitBinaryOpCustom(op: BinaryOp, left: Expr, right: Expr): string | null {
    // esc div truncates toward zero; TS / is real division
    // (MATRIX-OPERATORS §1 n.1)
    if (op === "intdiv") {
      return `Math.trunc((${this.emitExpr(left)}) / (${this.emitExpr(right)}))`;
    }
    return super.emitBinaryOpCustom(op, left, right);
  }

  protected override listLiteral(items: Expr[]): string {
    return `[${items.map((i) => this.emitExpr(i)).join(", ")}]`; // native JS arrays
  }

  protected override dictLiteral(entries: { key: Expr; value: Expr }[]): string {
    // Map keeps non-string keys and iteration order (MATRIX-TYPES §5)
    const pairs = entries.map((en) => `[${this.emitExpr(en.key)}, ${this.emitExpr(en.value)}]`);
    return `new Map([${pairs.join(", ")}])`;
  }

  protected override paramForm(type: string, name: string): string {
    return `${name}: ${type}`;
  }

  protected override handlerSignature(h: Program["handlers"][number], params: string): string {
    const ret = h.returns ? `: ${this.config.typeOf(h.returns)}` : "";
    return `function ${h.name}(${params})${ret}`;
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
      w.line(`let ${g.name}${type ? `: ${type}` : ""} = ${init};`);
    }
    if (program.globals.length > 0) w.blank();

    for (const h of others) this.emitFunction(h, w);
    if (others.length > 0) w.blank();
    if (main) this.emitBody(main.body, w);

    let content = w.toString();
    if (this.needsAppend) content = `${ESC_APPEND_SHIM}\n\n${content}`;
    if (this.needsAsk) {
      content =
        [
          "// esc shim: Node has no prompt(); fails only if executed.",
          "function escAsk(p: string): string {",
          "  console.log(p);",
          '  throw new Error("ask is not supported in this runtime");',
          "}",
          "",
        ].join("\n") + content;
    }
    return [{ path: `${options?.baseName ?? "main"}.${this.extension}`, content }];
  }
}
