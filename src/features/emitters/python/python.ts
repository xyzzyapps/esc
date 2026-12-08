/**
 * Python backend (tier 1). MATRIX mappings used:
 *   - operators: MATRIX-OPERATORS §1-§8 (int(a/b) truncating div,
 *     math.fmod-based mod, ** power, `in` for contains)
 *   - types: MATRIX-TYPES §2-§4 (int/float/bool/str/list/dict/None)
 *   - loops: MATRIX-LOOPS §2-§3 (range/while/for-in)
 *   - handlers: MATRIX-FUNCTIONS §1 (def, script-style main)
 */
import type { BinaryOp, EscType, Expr, Program, Stmt, UnaryOp } from "../../ir/nodes.js";
import { BaseEmitter } from "../base/expr.js";
import { CodeWriter } from "../base/writer.js";
import type { EmitOptions, EmittedFile } from "../emitter.js";

export class PythonEmitter extends BaseEmitter {
  readonly target = "python" as const;
  readonly extension = "py";
  readonly needsTypes = false;

  private needsMath = false;
  private needsIdiv = false;
  private needsMod = false;
  private needsAppend = false;

  constructor() {
    super();
    this.configureOps();
  }

  private configureOps(): void {
    this.setOp("pow", { prec: 80, right: true, form: { kind: "infix", token: "**", space: true } });
    this.setOp("concat", { prec: 60, form: { kind: "infix", token: "+", space: true } });
    this.setOp("contains", {
      prec: 40,
      form: { kind: "infix", token: "in", space: true, swap: true },
    });
    this.setOp("startsWith", { prec: 40, form: { kind: "method", name: "startswith" } });
    this.setOp("endsWith", { prec: 40, form: { kind: "method", name: "endswith" } });
    this.setOp("band", { prec: 25, form: { kind: "infix", token: "&", space: true } });
    this.setOp("bor", { prec: 25, form: { kind: "infix", token: "|", space: true } });
    this.setOp("bxor", { prec: 25, form: { kind: "infix", token: "^", space: true } });
    this.setOp("shl", { prec: 55, form: { kind: "infix", token: "<<", space: true } });
    this.setOp("shr", { prec: 55, form: { kind: "infix", token: ">>", space: true } });
    this.setOp("==", { prec: 30, form: { kind: "infix", token: "==", space: true } });
    this.setOp("!=", { prec: 30, form: { kind: "infix", token: "!=", space: true } });
    this.setOp("and", { prec: 20, form: { kind: "infix", token: "and", space: true } });
    this.setOp("or", { prec: 15, form: { kind: "infix", token: "or", space: true } });
    this.setOp("coalesce", { prec: 15, form: { kind: "infix", token: "??", space: true } }); // custom below
    this.setUnary("not", { prec: 90, form: { kind: "prefix", token: "not", space: true } });
    this.setUnary("bnot", { prec: 90, form: { kind: "prefix", token: "~" } });
  }

  protected override emitBinaryOpCustom(op: BinaryOp, left: Expr, right: Expr): string | null {
    switch (op) {
      case "intdiv": {
        // esc div truncates toward zero; Python // floors (MATRIX-OPERATORS §1 n.1)
        this.needsIdiv = true;
        return `esc_idiv(${this.emitExpr(left)}, ${this.emitExpr(right)})`;
      }
      case "mod": {
        // sign-of-dividend remainder (MATRIX-OPERATORS §1 n.5)
        this.needsMod = true;
        this.needsMath = true;
        return `esc_mod(${this.emitExpr(left)}, ${this.emitExpr(right)})`;
      }
      case "coalesce": {
        // a if a is not None else b (MATRIX-OPERATORS §8). Inline only when
        // re-evaluating the left operand is safe; otherwise bind it once.
        const l = this.emitExpr(left, 2);
        const r = this.emitExpr(right, 2);
        if (this.isPure(left)) return `${l} if ${l} is not None else ${r}`;
        const v = this.freshTemp("Co");
        return `(lambda ${v}: ${v} if ${v} is not None else ${r})(${l})`;
      }
      default:
        return null;
    }
  }

  protected override emitUnaryOpCustom(op: UnaryOp, operand: Expr): string | null {
    if (op === "not" && operand.kind === "Binary" && operand.op === "==") {
      // small nicety: not (a == b) → a != b keeps output idiomatic
      return `${this.emitExpr(operand.left)} != ${this.emitExpr(operand.right)}`;
    }
    return null;
  }

  protected override realLiteral(v: number): string {
    if (Number.isInteger(v)) return `${v}.0`;
    return String(v);
  }

  protected override boolLiteral(v: boolean): string {
    return v ? "True" : "False";
  }

  protected override missingLiteral(): string {
    return "None";
  }

  protected override listLiteral(items: Expr[]): string {
    return `[${items.map((i) => this.emitExpr(i)).join(", ")}]`;
  }

  protected override recordLiteral(): string {
    // Records compile to @dataclass in the preamble (MATRIX-TYPES §3); the
    // record-type registry is wired with the full record feature.
    this.fail("record literals are not yet wired for python", { line: 0, column: 0 });
  }

  protected override emitIfExpr(e: Expr & { kind: "IfExpr" }): string {
    const cond = this.emitExpr(e.cond, 2);
    const thenE = this.emitExpr(e.then, 2);
    const elseE = this.emitExpr(e.else, 2);
    return `${thenE} if ${cond} else ${elseE}`;
  }

  protected override emitCoerce(e: Expr & { kind: "Coerce" }): string {
    const inner = this.emitExpr(e.expr, 100);
    const t = e.to;
    if (t.kind === "scalar") {
      switch (t.name) {
        case "integer":
          return `int(${inner})`;
        case "real":
          return `float(${inner})`;
        case "string":
          return `str(${inner})`;
        case "boolean":
          return `${inner} != 0`;
        case "missing":
          return "None";
      }
    }
    this.fail(`coercion to ${t.kind} not supported for python`, e.pos);
  }

  protected override emitAsk(prompt: Expr): string {
    return `input(${this.emitExpr(prompt)})`;
  }

  protected override zeroValue(t: EscType): string {
    switch (t.kind) {
      case "scalar":
        switch (t.name) {
          case "integer":
            return "0";
          case "real":
            return "0.0";
          case "boolean":
            return "False";
          case "string":
            return '""';
          case "missing":
            return "None";
        }
        break;
      case "list":
        return "[]";
      case "dictionary":
        return "{}";
      case "optional":
        return "None";
      case "record":
        this.fail("record zero values not yet wired for python", { line: 0, column: 0 });
    }
  }

  // -- statements -------------------------------------------------------------

  protected emitStmt(s: Stmt, w: CodeWriter): void {
    switch (s.kind) {
      case "Put":
        this.emitPut(s, w);
        break;
      case "Arith":
        this.emitArith(s, w);
        break;
      case "Assign":
        w.line(`${this.emitExpr(s.target)} = ${this.emitExpr(s.value)}`);
        break;
      case "If":
        this.emitIf(s, w);
        break;
      case "RepeatRange": {
        // esc ranges are inclusive: python range(a, b + s, s) where the
        // default step 1 gives range(a, b + 1) (MATRIX-LOOPS §2)
        const end = this.emitExpr(s.to, 55);
        const step = s.step ? this.emitExpr(s.step) : null;
        const head = step
          ? `for ${s.varName} in range(${this.emitExpr(s.from)}, ${end} + ${step}, ${step}):`
          : `for ${s.varName} in range(${this.emitExpr(s.from)}, ${end} + 1):`;
        w.open(head);
        this.emitBody(s.body, w);
        w.close();
        break;
      }
      case "RepeatWhile":
        w.open(`while ${this.emitExpr(s.cond, 2)}:`);
        this.emitBody(s.body, w);
        w.close();
        break;
      case "RepeatUntil":
        w.open(`while not ${this.emitExpr(s.cond, 90)}:`);
        this.emitBody(s.body, w);
        w.close();
        break;
      case "RepeatForever":
        w.open("while True:");
        this.emitBody(s.body, w);
        w.close();
        break;
      case "RepeatIn":
        w.open(`for ${s.varName} in ${this.emitExpr(s.list)}:`);
        this.emitBody(s.body, w);
        w.close();
        break;
      case "RepeatTimes":
        w.open(`for escI in range(${this.emitExpr(s.count)}):`);
        this.emitBody(s.body, w);
        w.close();
        break;
      case "ExitRepeat":
        w.line("break");
        break;
      case "NextRepeat":
        w.line("continue");
        break;
      case "LocalDecl": {
        const annotation = s.type ? `${s.name}: ${this.pyType(s.type)}` : null;
        if (s.init) {
          w.line(
            annotation
              ? `${annotation} = ${this.emitExpr(s.init)}`
              : `${s.name} = ${this.emitExpr(s.init)}`,
          );
        } else if (annotation) {
          w.line(annotation);
        } else {
          w.line(`${s.name} = None`);
        }
        break;
      }
      case "GlobalUse":
        w.line(`global ${s.names.join(", ")}`);
        break;
      case "Return":
        w.line(s.value ? `return ${this.emitExpr(s.value)}` : "return");
        break;
      case "ExitHandler":
        w.line("return");
        break;
      case "Answer":
        w.line(`print(${this.emitExpr(s.value)})`);
        break;
      case "ExprStmt":
        w.line(this.emitExpr(s.expr));
        break;
    }
  }

  private emitPut(s: Stmt & { kind: "Put" }, w: CodeWriter): void {
    const target = this.emitExpr(s.target);
    const value = this.emitExpr(s.value);
    if (s.mode === "into") {
      w.line(`${target} = ${value}`);
      return;
    }
    // put after/before: append/prepend for strings AND lists (MATRIX-CORE §3)
    this.needsAppend = true;
    const fn = s.mode === "after" ? "esc_append" : "esc_prepend";
    w.line(`${target} = ${fn}(${target}, ${value})`);
  }

  private emitArith(s: Stmt & { kind: "Arith" }, w: CodeWriter): void {
    const target = this.emitExpr(s.target);
    const value = this.emitExpr(s.value);
    switch (s.op) {
      case "add":
        w.line(`${target} += ${value}`);
        break;
      case "subtract":
        w.line(`${target} -= ${value}`);
        break;
      case "multiply":
        w.line(`${target} *= ${value}`);
        break;
      case "divide":
        w.line(`${target} /= ${value}`);
        break;
    }
  }

  private emitIf(s: Stmt & { kind: "If" }, w: CodeWriter): void {
    w.open(`if ${this.emitExpr(s.cond, 2)}:`);
    this.emitBody(s.then, w);
    w.close();
    // elif/else must start at the same column as `if` (Python grammar)
    for (const elif of s.elseIfs) {
      w.open(`elif ${this.emitExpr(elif.cond, 2)}:`);
      this.emitBody(elif.body, w);
      w.close();
    }
    if (s.elseBody.length > 0) {
      w.open("else:");
      this.emitBody(s.elseBody, w);
      w.close();
    }
  }

  private pyType(t: EscType): string {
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
            return "str";
          case "missing":
            return "None";
        }
        break;
      case "list":
        return `list[${this.pyType(t.of)}]`;
      case "dictionary":
        return `dict[${this.pyType(t.key)}, ${this.pyType(t.value)}]`;
      case "optional":
        return `${this.pyType(t.of)} | None`;
      case "record":
        this.fail("record types not yet wired for python", { line: 0, column: 0 });
    }
  }

  // -- program --------------------------------------------------------------

  emit(program: Program, options?: EmitOptions): EmittedFile[] {
    const w = new CodeWriter("    ");
    const main = program.handlers.find((h) => h.isMain);
    const others = program.handlers.filter((h) => !h.isMain);

    // globals first (module scope), then handler defs, then main wrapped in
    // its own def + trailing call — the wrapper is emitter scaffolding the
    // importer recognizes, and it disambiguates globals from main locals
    // (CONCEPTS.md §5, tier-A invertibility).
    for (const g of program.globals) {
      const annotation = g.type ? `${g.name}: ${this.pyType(g.type)}` : null;
      const init = g.init
        ? this.emitExpr(g.init)
        : this.zeroValue(g.type ?? { kind: "scalar", name: "missing" });
      w.line(annotation ? `${annotation} = ${init}` : `${g.name} = ${init}`);
    }
    if (program.globals.length > 0) w.blank();

    for (const h of others) this.emitHandler(h, w);
    if (main) {
      if (others.length > 0 || program.globals.length > 0) w.blank();
      this.emitHandler(main, w);
      w.line(`${main.name}()`);
    }

    let content = w.toString();
    const helpers: string[] = [];
    if (this.needsIdiv || this.needsMod) helpers.push(PY_IDIV);
    if (this.needsMod) helpers.push(PY_MOD);
    if (this.needsAppend) helpers.push(PY_APPEND);
    if (helpers.length > 0) content = `${helpers.join("\n\n")}\n\n${content}`;
    if (this.needsMath) content = `import math\n\n${content}`;
    if (this.shim.length > 0) content = `${this.shim.join("\n")}\n\n${content}`;
    return [{ path: `${options?.baseName ?? "main"}.${this.extension}`, content }];
  }

  private emitHandler(h: Program["handlers"][number], w: CodeWriter): void {
    const params = h.params
      .map((p) => (p.type ? `${p.name}: ${this.pyType(p.type)}` : p.name))
      .join(", ");
    const ret = h.returns ? ` -> ${this.pyType(h.returns)}` : "";
    w.open(`def ${h.name}(${params})${ret}:`);
    if (h.body.length === 0) w.line("pass");
    else this.emitBody(h.body, w);
    w.close();
  }
}

/* Runtime shims for lowerings Python cannot express with native operators. */

const PY_IDIV = `def esc_idiv(a, b):
    """Truncating integer division (Python // floors)."""
    if isinstance(a, int) and isinstance(b, int):
        q = abs(a) // abs(b)
        return q if (a < 0) == (b < 0) else -q
    return int(a / b)`;

const PY_MOD = `def esc_mod(a, b):
    """Dividend-sign remainder (Python % keeps the divisor's sign)."""
    if isinstance(a, int) and isinstance(b, int):
        return a - esc_idiv(a, b) * b
    return int(math.fmod(a, b))`;

const PY_APPEND = `def esc_append(x, v):
    """put after: append for lists, concatenate otherwise."""
    if isinstance(x, list):
        x.append(v)
        return x
    return x + v

def esc_prepend(x, v):
    """put before: prepend for lists, concatenate otherwise."""
    if isinstance(x, list):
        x.insert(0, v)
        return x
    return v + x`;
