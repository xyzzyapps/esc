/**
 * JavaScript backend (tier 1, ES2020).
 * MATRIX deltas: contains → .includes(); ask → escAsk shim (Node has no
 * prompt — MATRIX-CORE §6 n.1); number is binary64 (MATRIX-TYPES §2 n.2).
 */
import type { BinaryOp, EscType, Expr, Program } from "../../ir/nodes.js";
import { type CBraceConfig, CBraceEmitter } from "../base/cbrace.js";
import { CodeWriter } from "../base/writer.js";
import type { EmitOptions, EmittedFile } from "../emitter.js";

export class JavaScriptEmitter extends CBraceEmitter {
  readonly target = "javascript" as const;
  readonly extension = "js";
  readonly needsTypes = false;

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
      declare: (type, name, init) => {
        // JS: untyped let; a typed annotation is a TS-only feature
        void type;
        return init !== null ? `let ${name} = ${init};` : `let ${name};`;
      },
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
      typeOf: (t) => this.jsType(t),
      null_: "null",
      tripCountDeclare: (n, init) => `let ${n} = ${init};`,
      countedLoopHead: (i, from, trip, step) =>
        `for (let ${i} = ${from}; ${trip}-- > 0; ${i} += ${step})`,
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
        return "new Map()";
      case "optional":
        return "null";
      case "record":
        this.fail("records not yet wired for javascript", { line: 0, column: 0 });
    }
  }

  private jsType(_t: EscType): string {
    // JS is untyped; type names only matter for TS annotations
    return "";
  }

  protected override memberAccess(): string {
    return ".";
  }

  protected override emitBinaryOpCustom(op: BinaryOp, left: Expr, right: Expr): string | null {
    // esc div truncates toward zero; JS / is real division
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

  protected override paramForm(_type: string, name: string): string {
    return name; // JS params carry no types
  }

  protected override handlerSignature(h: Program["handlers"][number], params: string): string {
    return `function ${h.name}(${params})`;
  }

  emit(program: Program, options?: EmitOptions): EmittedFile[] {
    const w = new CodeWriter("  ");
    const main = program.handlers.find((h) => h.isMain);
    const others = program.handlers.filter((h) => !h.isMain);

    for (const g of program.globals) {
      const init = g.init
        ? this.emitExpr(g.init)
        : this.config.zero(g.type ?? { kind: "scalar", name: "missing" });
      w.line(`let ${g.name} = ${init};`);
    }
    if (program.globals.length > 0) w.blank();

    for (const h of others) this.emitFunction(h, w);
    if (main) {
      if (others.length > 0 || program.globals.length > 0) w.blank();
      // main is wrapped in its own function + trailing call: emitter
      // scaffolding the importer recognizes; disambiguates globals from
      // main locals (CONCEPTS.md §5, tier-A invertibility)
      w.open(`function ${main.name}() {`);
      if (main.body.length === 0) w.line("");
      else this.emitBody(main.body, w);
      w.close("}");
      w.line(`${main.name}();`);
    }

    let content = w.toString();
    if (this.needsAppend) content = `${ESC_APPEND_SHIM}\n\n${content}`;
    if (this.needsAsk) {
      content =
        [
          "// esc shim: Node has no prompt(); fails only if executed.",
          "function escAsk(p) {",
          "  console.log(p);",
          '  throw new Error("ask is not supported in this runtime");',
          "}",
          "",
        ].join("\n") + content;
    }
    return [{ path: `${options?.baseName ?? "main"}.${this.extension}`, content }];
  }
}

/** after/before on strings and arrays (list append must not stringify). */
export const ESC_APPEND_SHIM = [
  "// esc shim: put after/before works on strings and arrays",
  "function escAppend(x, v) {",
  "  if (Array.isArray(x)) { x.push(v); return x; }",
  "  return x + v;",
  "}",
  "function escPrepend(x, v) {",
  "  if (Array.isArray(x)) { x.unshift(v); return x; }",
  "  return v + x;",
  "}",
].join("\n");
