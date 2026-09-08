/**
 * IR → esc source printer. Used for round-trip tests (source → IR →
 * source → same IR) and for debugging dumps. Output is canonical
 * (lowercase keywords, minimal parens per esc precedence).
 */
import type { EscType, Expr, Handler, Program, Stmt } from "./nodes.js";
import { typeName } from "./nodes.js";

/** Render an expression with minimal parenthesization. */
export function printExpr(e: Expr): string {
  switch (e.kind) {
    case "IntLit":
      return e.value.toString();
    case "RealLit":
      return formatReal(e.value);
    case "BoolLit":
      return e.value ? "true" : "false";
    case "StrLit":
      return JSON.stringify(e.value);
    case "MissingLit":
      return "missing";
    case "Ident":
      return e.name;
    case "Binary":
      return `${printExpr(e.left)} ${binaryWord(e.op)} ${printExpr(e.right)}`;
    case "Unary":
      return `${unaryWord(e.op)} ${printExpr(e.operand)}`;
    case "Call":
      return `${e.name}(${e.args.map(printExpr).join(", ")})`;
    case "Index":
      return `${printExpr(e.base)}[${printExpr(e.index)}]`;
    case "Member":
      return `${printExpr(e.obj)}.${e.name}`;
    case "IfExpr":
      return `if ${printExpr(e.cond)} then ${printExpr(e.then)} else ${printExpr(e.else)}`;
    case "ListLit":
      return `[${e.items.map(printExpr).join(", ")}]`;
    case "DictLit":
      return `{${e.entries.map((en) => `${printExpr(en.key)}: ${printExpr(en.value)}`).join(", ")}}`;
    case "RecordLit":
      return `make record ${e.fields.map((f) => `${f.name} ${printExpr(f.value)}`).join(", ")}`;
    case "Coerce":
      return `${printExpr(e.expr)} as ${printType(e.to)}`;
    case "AskExpr":
      return `ask ${printExpr(e.prompt)}`;
  }
}

function formatReal(v: number): string {
  if (!Number.isInteger(v)) return String(v);
  return `${v}.0`; // keep it a real literal on re-parse
}

function binaryWord(op: string): string {
  const words: Record<string, string> = {
    pow: "^",
    realdiv: "/",
    intdiv: "div",
    concat: "&",
    band: "band",
    bor: "bor",
    bxor: "bxor",
    shl: "<<",
    shr: ">>",
    startsWith: "starts with",
    endsWith: "ends with",
    coalesce: "or else",
  };
  return words[op] ?? op;
}

function unaryWord(op: string): string {
  return op === "neg" ? "-" : op === "not" ? "not" : "bnot";
}

export function printType(t: EscType): string {
  return typeName(t);
}

export function printStmt(s: Stmt, indent = 0): string {
  const pad = "  ".repeat(indent);
  switch (s.kind) {
    case "Put":
      return `${pad}put ${printExpr(s.value)} ${s.mode} ${printExpr(s.target)}`;
    case "Arith": {
      const word =
        s.op === "add"
          ? `add ${printExpr(s.value)} to ${printExpr(s.target)}`
          : s.op === "subtract"
            ? `subtract ${printExpr(s.value)} from ${printExpr(s.target)}`
            : s.op === "multiply"
              ? `multiply ${printExpr(s.target)} by ${printExpr(s.value)}`
              : `divide ${printExpr(s.target)} by ${printExpr(s.value)}`;
      return `${pad}${word}`;
    }
    case "Assign":
      return `${pad}${printExpr(s.target)} = ${printExpr(s.value)}`;
    case "If": {
      const lines = [`${pad}if ${printExpr(s.cond)}`];
      lines.push(...s.then.map((st) => printStmt(st, indent + 1)));
      for (const elif of s.elseIfs) {
        lines.push(`${pad}else if ${printExpr(elif.cond)}`);
        lines.push(...elif.body.map((st) => printStmt(st, indent + 1)));
      }
      if (s.elseBody.length > 0) {
        lines.push(`${pad}else`);
        lines.push(...s.elseBody.map((st) => printStmt(st, indent + 1)));
      }
      lines.push(`${pad}end if`);
      return lines.join("\n");
    }
    case "RepeatRange": {
      const step = s.step ? ` by ${printExpr(s.step)}` : "";
      const lines = [
        `${pad}repeat with ${s.varName} = ${printExpr(s.from)} to ${printExpr(s.to)}${step}`,
      ];
      lines.push(...s.body.map((st) => printStmt(st, indent + 1)));
      lines.push(`${pad}end repeat`);
      return lines.join("\n");
    }
    case "RepeatWhile": {
      const lines = [`${pad}repeat while ${printExpr(s.cond)}`];
      lines.push(...s.body.map((st) => printStmt(st, indent + 1)));
      lines.push(`${pad}end repeat`);
      return lines.join("\n");
    }
    case "RepeatUntil": {
      const lines = [`${pad}repeat until ${printExpr(s.cond)}`];
      lines.push(...s.body.map((st) => printStmt(st, indent + 1)));
      lines.push(`${pad}end repeat`);
      return lines.join("\n");
    }
    case "RepeatForever": {
      const lines = [`${pad}repeat forever`];
      lines.push(...s.body.map((st) => printStmt(st, indent + 1)));
      lines.push(`${pad}end repeat`);
      return lines.join("\n");
    }
    case "RepeatIn": {
      const lines = [`${pad}repeat with ${s.varName} in ${printExpr(s.list)}`];
      lines.push(...s.body.map((st) => printStmt(st, indent + 1)));
      lines.push(`${pad}end repeat`);
      return lines.join("\n");
    }
    case "RepeatTimes": {
      const lines = [`${pad}repeat ${printExpr(s.count)} times`];
      lines.push(...s.body.map((st) => printStmt(st, indent + 1)));
      lines.push(`${pad}end repeat`);
      return lines.join("\n");
    }
    case "ExitRepeat":
      return `${pad}exit repeat`;
    case "NextRepeat":
      return `${pad}next repeat`;
    case "LocalDecl": {
      const type = s.type ? ` as ${printType(s.type)}` : "";
      const init = s.init ? ` = ${printExpr(s.init)}` : "";
      return `${pad}local ${s.name}${type}${init}`;
    }
    case "GlobalUse":
      return `${pad}global ${s.names.join(", ")}`;
    case "Return":
      return s.value ? `${pad}return ${printExpr(s.value)}` : `${pad}return`;
    case "ExitHandler":
      return `${pad}exit`;
    case "Answer":
      return `${pad}answer ${printExpr(s.value)}`;
    case "ExprStmt":
      return `${pad}${printExpr(s.expr)}`;
  }
}

function printHandler(h: Handler): string {
  const params = h.params
    .map((p) => (p.type ? `${p.name} as ${printType(p.type)}` : p.name))
    .join(", ");
  const returns = h.returns ? ` returns ${printType(h.returns)}` : "";
  const lines = [`on ${h.name}${params ? ` ${params}` : ""}${returns}`];
  lines.push(...h.body.map((s) => printStmt(s, 1)));
  lines.push(`end ${h.name}`);
  return lines.join("\n");
}

export function printProgram(p: Program): string {
  const parts: string[] = [];
  for (const g of p.globals) {
    const type = g.type ? ` as ${printType(g.type)}` : "";
    const init = g.init ? ` = ${printExpr(g.init)}` : "";
    parts.push(`global ${g.name}${type}${init}`);
  }
  for (const h of p.handlers) parts.push(printHandler(h));
  return parts.join("\n\n") + (parts.length > 0 ? "\n" : "");
}
