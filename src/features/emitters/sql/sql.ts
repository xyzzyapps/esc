/**
 * SQL backend (tier 3). Implements the subset contract in MATRIX-CORE §7:
 * scalar/CTE chains for variables, CASE WHEN for conditionals, and
 * structured compile-time errors for everything SQL cannot express.
 * Output is always grammatically valid SQLite/ANSI SQL.
 */
import type { EscType, Expr, Program, Stmt } from "../../ir/nodes.js";
import { typeName } from "../../ir/nodes.js";
import { BaseEmitter } from "../base/expr.js";
import { CodeWriter } from "../base/writer.js";
import type { EmitOptions, EmittedFile } from "../emitter.js";

export class SqlEmitter extends BaseEmitter {
  readonly target = "sql" as const;
  readonly extension = "sql";
  readonly needsTypes = false;

  private cteNames = new Set<string>();

  constructor() {
    super();
    this.setOp("==", { prec: 30, form: { kind: "infix", token: "=", space: true } });
    this.setOp("and", { prec: 20, form: { kind: "infix", token: "AND", space: true } });
    this.setOp("or", { prec: 15, form: { kind: "infix", token: "OR", space: true } });
    this.setUnary("not", { prec: 90, form: { kind: "prefix", token: "NOT", space: true } });
    this.setOp("concat", { prec: 60, form: { kind: "infix", token: "||", space: true } });
    this.setOp("coalesce", { prec: 15, form: { kind: "call", name: "COALESCE" } });
    this.setUnary("bnot", { prec: 90, form: { kind: "prefix", token: "~", space: false } });
  }

  protected override emitBinaryOpCustom(op: string, left: Expr, right: Expr): string | null {
    const l = this.emitExpr(left, 0);
    const r = this.emitExpr(right, 0);
    switch (op) {
      case "realdiv":
        return `(${l} * 1.0) / (${r} * 1.0)`;
      case "contains":
        return `instr(${l}, ${r}) > 0`;
      case "startsWith":
        return `substr(${l}, 1, length(${r})) = ${r}`;
      case "endsWith":
        return `substr(${l}, -length(${r})) = ${r}`;
      default:
        return null;
    }
  }

  protected override ident(name: string): string {
    if (this.cteNames.has(name)) return `(SELECT v FROM ${name})`;
    return this.fail(
      `unknown identifier '${name}' in SQL (only CTE-bound variables may be referenced)`,
      {
        line: 0,
        column: 0,
      },
    );
  }

  protected override boolLiteral(v: boolean): string {
    return v ? "1" : "0";
  }

  protected override stringLiteral(s: string): string {
    return `'${s.replace(/'/g, "''")}'`; // SQL doubling (MATRIX-TYPES §4 n.2)
  }

  protected override missingLiteral(): string {
    return "NULL";
  }

  protected override emitIfExpr(e: Expr & { kind: "IfExpr" }): string {
    return `CASE WHEN ${this.emitExpr(e.cond)} THEN ${this.emitExpr(e.then)} ELSE ${this.emitExpr(e.else)} END`;
  }

  protected override emitCoerce(e: Expr & { kind: "Coerce" }): string {
    const inner = this.emitExpr(e.expr, 100);
    if (e.to.kind === "scalar") {
      switch (e.to.name) {
        case "integer":
          return `CAST(${inner} AS INTEGER)`;
        case "real":
          return `CAST(${inner} AS REAL)`;
        case "string":
          return `CAST(${inner} AS TEXT)`;
        default:
          break;
      }
    }
    return this.fail(`coercion to ${typeName(e.to)} not supported for SQL`, e.pos);
  }

  protected override emitAsk(_prompt: Expr): string {
    return this.fail("ask (I/O) is not expressible in SQL (MATRIX-CORE §7)", {
      line: 0,
      column: 0,
    });
  }

  protected override dictLiteral(_entries: { key: Expr; value: Expr }[]): string {
    return this.fail("dictionary literals are not expressible in SQL (MATRIX-TYPES §7)", {
      line: 0,
      column: 0,
    });
  }

  protected override zeroValue(t: EscType): string {
    return this.fail(
      `local declarations without initializers are not supported for SQL (type ${typeName(t)})`,
      {
        line: 0,
        column: 0,
      },
    );
  }

  protected override typeRender(t: EscType): string {
    return this.fail(`type annotations are not supported for SQL (${typeName(t)})`, {
      line: 0,
      column: 0,
    });
  }

  /** Not used on the happy path (emitBodyCollect handles the CTE chain);
   * any statement reaching this hook is outside the SQL subset. */
  protected emitStmt(s: Stmt, _w: CodeWriter): void {
    this.fail(`'${s.kind}' is not expressible in SQL (MATRIX-CORE §7)`, s.pos);
  }

  emit(program: Program, options?: EmitOptions): EmittedFile[] {
    const main = program.handlers.find((h) => h.isMain);
    if (!main)
      return this.fail("SQL output requires an implicit or explicit 'on main' body", {
        line: 1,
        column: 1,
      });
    if (program.handlers.some((h) => !h.isMain)) {
      return this.fail(
        "handlers are not supported for SQL (stored functions are dialect-specific)",
        main.pos,
      );
    }
    if (program.globals.length > 0) {
      return this.fail("globals are not supported for SQL", program.globals[0]!.pos);
    }

    const w = new CodeWriter("  ");
    // Collect CTEs by pre-walking the body; the final SELECT closes the chain.
    const bodyW = new CodeWriter("  ");
    const ctes: string[] = [];
    this.emitBodyCollect(main.body, ctes, bodyW);

    if (ctes.length > 0) {
      w.line(`WITH ${ctes.map((c) => c.replace(/,$/, "")).join(",\n")}`);
    }
    // bodyW contains the final SELECT
    const content = w.toString() + bodyW.toString();
    return [{ path: `${options?.baseName ?? "main"}.${this.extension}`, content }];
  }

  private emitBodyCollect(stmts: Stmt[], ctes: string[], w: CodeWriter): void {
    for (const s of stmts) {
      if (s.kind === "LocalDecl" || s.kind === "Assign" || s.kind === "Put") {
        const name =
          s.kind === "LocalDecl" ? s.name : s.target.kind === "Ident" ? s.target.name : null;
        const value =
          s.kind === "LocalDecl"
            ? s.init
            : s.kind === "Assign"
              ? s.value
              : s.mode === "into"
                ? s.value
                : null;
        if (!name || !value)
          this.fail("only simple scalar variables with initializers are supported in SQL", s.pos);
        this.cteNames.add(name);
        ctes.push(`${name} AS (SELECT (${this.emitExpr(value)}) AS v)`);
        continue;
      }
      if (s.kind === "Answer") {
        w.line(`SELECT ${this.emitExpr(s.value)};`);
        continue;
      }
      this.fail(
        `'${s.kind}' is not expressible in SQL (MATRIX-CORE §7); loops, handlers and I/O are compile-time errors here`,
        s.pos,
      );
    }
  }
}
