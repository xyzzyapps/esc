/**
 * Concept-model hub (v1.2 architecture, docs/CONCEPTS.md).
 *
 * The IR is the concept model; esc is one rendering of it (the printer),
 * the 20 backends are the others. This module formalizes:
 *   - the concept packet registry (ontology as data),
 *   - the fidelity tiers of the two-tier contract,
 *   - the normalization function N (CONCEPTS.md §4) used by the tier-A
 *     round-trip equality: N(IR(import(E(p)))) == N(IR(p)).
 */
import type { Expr, Handler, Program, Stmt } from "../ir/nodes.js";

// ---------------------------------------------------------------------------
// Fidelity tiers (CONCEPTS.md §3)
// ---------------------------------------------------------------------------

/** exact: construct maps 1:1; normalized: maps after N; unmodeled: no packet. */
export type Fidelity = "exact" | "normalized" | "unmodeled";

/** A fidelity annotation collected during import (tier B, CONCEPTS.md §3). */
export interface FidelityNote {
  tier: Fidelity;
  /** Concept packet id, e.g. "loop.times" or "error.propagation". */
  concept: string;
  message: string;
}

// ---------------------------------------------------------------------------
// Concept packet registry (CONCEPTS.md §2; keep in sync with the doc)
// ---------------------------------------------------------------------------

export interface ConceptPacket {
  id: string;
  summary: string;
  english: string;
  ir: string[];
  targets: string[];
  tier: Fidelity;
}

const ALL = (ts: string[]) => ts;

/** Modeled concepts (tier exact/normalized). Mirrors CONCEPTS.md §2.1. */
const MODELED: ConceptPacket[] = [
  {
    id: "value.integer",
    summary: "arbitrary-precision integer",
    english: "42",
    ir: ["IntLit"],
    targets: ALL([]),
    tier: "exact",
  },
  {
    id: "value.real",
    summary: "binary64 real",
    english: "3.5",
    ir: ["RealLit"],
    targets: ALL([]),
    tier: "exact",
  },
  {
    id: "value.boolean",
    summary: "boolean",
    english: "true / false",
    ir: ["BoolLit"],
    targets: ALL([]),
    tier: "exact",
  },
  {
    id: "value.string",
    summary: "immutable string",
    english: '"..."',
    ir: ["StrLit"],
    targets: ALL([]),
    tier: "exact",
  },
  {
    id: "value.missing",
    summary: "missing value",
    english: "missing",
    ir: ["MissingLit"],
    targets: ALL([]),
    tier: "exact",
  },
  {
    id: "value.list",
    summary: "ordered list",
    english: "[a, b, c]",
    ir: ["ListLit"],
    targets: ALL([]),
    tier: "exact",
  },
  {
    id: "value.dictionary",
    summary: "key→value dictionary",
    english: "{K: V}",
    ir: ["DictLit"],
    targets: ALL([]),
    tier: "exact",
  },
  {
    id: "value.record",
    summary: "record with named fields",
    english: "make record f v",
    ir: ["RecordLit"],
    targets: ALL([]),
    tier: "exact",
  },
  {
    id: "op.arithmetic",
    summary: "+ - *",
    english: "a + b",
    ir: ["Binary"],
    targets: ALL([]),
    tier: "exact",
  },
  {
    id: "op.divide",
    summary: "real divide / truncating div",
    english: "a divide b / a div b",
    ir: ["Binary"],
    targets: ALL([]),
    tier: "exact",
  },
  {
    id: "op.remainder",
    summary: "dividend-sign remainder",
    english: "a mod b",
    ir: ["Binary"],
    targets: ALL([]),
    tier: "exact",
  },
  {
    id: "op.power",
    summary: "right-assoc power",
    english: "a ^ b",
    ir: ["Binary"],
    targets: ALL([]),
    tier: "exact",
  },
  {
    id: "op.concat",
    summary: "string concatenation",
    english: "a & b",
    ir: ["Binary"],
    targets: ALL([]),
    tier: "exact",
  },
  {
    id: "op.substring-test",
    summary: "contains / starts with / ends with",
    english: "s contains t",
    ir: ["Binary"],
    targets: ALL([]),
    tier: "exact",
  },
  {
    id: "op.bitwise",
    summary: "band bor bxor bnot shl shr",
    english: "a band b",
    ir: ["Binary", "Unary"],
    targets: ALL([]),
    tier: "exact",
  },
  {
    id: "op.comparison",
    summary: "is / is not / less / greater",
    english: "a is less than b",
    ir: ["Binary"],
    targets: ALL([]),
    tier: "exact",
  },
  {
    id: "op.logic",
    summary: "and / or / not",
    english: "a and b",
    ir: ["Binary", "Unary"],
    targets: ALL([]),
    tier: "exact",
  },
  {
    id: "op.coalesce",
    summary: "missing-coalesce",
    english: "a otherwise b",
    ir: ["Binary"],
    targets: ALL([]),
    tier: "exact",
  },
  {
    id: "convert.explicit",
    summary: "explicit coercion",
    english: "x as integer",
    ir: ["Coerce"],
    targets: ALL([]),
    tier: "exact",
  },
  {
    id: "read.input",
    summary: "line input",
    english: 'ask "prompt"',
    ir: ["AskExpr"],
    targets: ALL([]),
    tier: "exact",
  },
  {
    id: "read.element",
    summary: "index / member read",
    english: "xs[i] / obj.f",
    ir: ["Index", "Member"],
    targets: ALL([]),
    tier: "exact",
  },
  {
    id: "cond.expression",
    summary: "conditional expression",
    english: "if c then a else b",
    ir: ["IfExpr"],
    targets: ALL([]),
    tier: "exact",
  },
  {
    id: "stmt.assign",
    summary: "put into / after / before",
    english: "put v into x",
    ir: ["Put"],
    targets: ALL([]),
    tier: "exact",
  },
  {
    id: "stmt.assign-op",
    summary: "add/subtract/multiply/divide into",
    english: "add v to x",
    ir: ["Arith"],
    targets: ALL([]),
    tier: "normalized",
  },
  {
    id: "stmt.branch",
    summary: "if / else if / else",
    english: "if c ... end if",
    ir: ["If"],
    targets: ALL([]),
    tier: "exact",
  },
  {
    id: "loop.range",
    summary: "inclusive counted range",
    english: "repeat with i = a to b [by s]",
    ir: ["RepeatRange"],
    targets: ALL([]),
    tier: "exact",
  },
  {
    id: "loop.times",
    summary: "repeat n times (sugar for loop.range)",
    english: "repeat n times",
    ir: ["RepeatTimes"],
    targets: ALL([]),
    tier: "normalized",
  },
  {
    id: "loop.while",
    summary: "repeat while / until / forever",
    english: "repeat while c",
    ir: ["RepeatWhile", "RepeatUntil", "RepeatForever"],
    targets: ALL([]),
    tier: "normalized",
  },
  {
    id: "loop.iterate",
    summary: "for-each over a list",
    english: "repeat with x in xs",
    ir: ["RepeatIn"],
    targets: ALL([]),
    tier: "exact",
  },
  {
    id: "loop.control",
    summary: "exit / next repeat",
    english: "exit repeat",
    ir: ["ExitRepeat", "NextRepeat"],
    targets: ALL([]),
    tier: "exact",
  },
  {
    id: "decl.local",
    summary: "typed local declaration",
    english: "local x as T = v",
    ir: ["LocalDecl"],
    targets: ALL([]),
    tier: "exact",
  },
  {
    id: "decl.global",
    summary: "typed global declaration",
    english: "global x as T = v",
    ir: ["GlobalUse"],
    targets: ALL([]),
    tier: "exact",
  },
  {
    id: "proc.return",
    summary: "return / exit handler",
    english: "return v",
    ir: ["Return", "ExitHandler"],
    targets: ALL([]),
    tier: "exact",
  },
  {
    id: "io.answer",
    summary: "print a value",
    english: "answer v",
    ir: ["Answer"],
    targets: ALL([]),
    tier: "exact",
  },
  {
    id: "handler.decl",
    summary: "handler (function) declaration",
    english: "on name p as T ... end name",
    ir: ["Handler"],
    targets: ALL([]),
    tier: "exact",
  },
];

/** Growth backlog (tier unmodeled). Mirrors CONCEPTS.md §2.2. */
const UNMODELED: ConceptPacket[] = [
  {
    id: "exec.concurrent",
    summary: "concurrent execution",
    english: "(not yet sayable)",
    ir: [],
    targets: [],
    tier: "unmodeled",
  },
  {
    id: "memory.reference",
    summary: "pointers / references",
    english: "(not yet sayable)",
    ir: [],
    targets: [],
    tier: "unmodeled",
  },
  {
    id: "error.propagation",
    summary: "exceptions / results / panics",
    english: "(not yet sayable)",
    ir: [],
    targets: [],
    tier: "unmodeled",
  },
  {
    id: "func.closure",
    summary: "first-class functions with capture",
    english: "(not yet sayable)",
    ir: [],
    targets: [],
    tier: "unmodeled",
  },
  {
    id: "type.generic",
    summary: "parametric polymorphism",
    english: "(not yet sayable)",
    ir: [],
    targets: [],
    tier: "unmodeled",
  },
  {
    id: "string.interpolation",
    summary: "interpolated strings",
    english: "(normalizes to op.concat)",
    ir: [],
    targets: [],
    tier: "unmodeled",
  },
  {
    id: "iter.custom",
    summary: "custom iteration protocols",
    english: "(not yet sayable)",
    ir: [],
    targets: [],
    tier: "unmodeled",
  },
  {
    id: "module.import",
    summary: "multi-file modules",
    english: "(not yet sayable)",
    ir: [],
    targets: [],
    tier: "unmodeled",
  },
];

export const CONCEPTS: readonly ConceptPacket[] = [...MODELED, ...UNMODELED];

export function conceptById(id: string): ConceptPacket | undefined {
  return CONCEPTS.find((c) => c.id === id);
}

// ---------------------------------------------------------------------------
// Normalization N (CONCEPTS.md §4): pos-erasure + sugar collapse + folding
// ---------------------------------------------------------------------------

type Bare<T> = T;
const ZERO = { line: 0, column: 0 };

/** Deep-clone IR with positions zeroed (rule 3 of §4). */
export function stripPosExpr(e: Expr): Bare<Expr> {
  const c = (x: Expr): Expr => stripPosExpr(x);
  switch (e.kind) {
    case "Binary":
      return { ...e, pos: ZERO, left: c(e.left), right: c(e.right) };
    case "Unary":
      return { ...e, pos: ZERO, operand: c(e.operand) };
    case "Call":
      return { ...e, pos: ZERO, args: e.args.map(c) };
    case "Index":
      return { ...e, pos: ZERO, base: c(e.base), index: c(e.index) };
    case "Member":
      return { ...e, pos: ZERO, obj: c(e.obj) };
    case "IfExpr":
      return { ...e, pos: ZERO, cond: c(e.cond), then: c(e.then), else: c(e.else) };
    case "ListLit":
      return { ...e, pos: ZERO, items: e.items.map(c) };
    case "DictLit":
      return {
        ...e,
        pos: ZERO,
        entries: e.entries.map((en) => ({ key: c(en.key), value: c(en.value) })),
      };
    case "RecordLit":
      return {
        ...e,
        pos: ZERO,
        fields: e.fields.map((f) => ({ name: f.name, value: c(f.value) })),
      };
    case "Coerce":
      return { ...e, pos: ZERO, expr: c(e.expr) };
    case "AskExpr":
      return { ...e, pos: ZERO, prompt: c(e.prompt) };
    default:
      return { ...e, pos: ZERO }; // literals and idents carry no children
  }
}

/** Fold pure literal arithmetic (rule 1 of §4). Returns null when unfoldable. */
function foldBinary(op: string, l: Expr, r: Expr): Expr | null {
  if (l.kind !== "IntLit" && l.kind !== "RealLit") return null;
  if (r.kind !== "IntLit" && r.kind !== "RealLit") return null;
  if (l.kind === "IntLit" && r.kind === "IntLit") {
    const a = l.value;
    const b = r.value;
    switch (op) {
      case "+":
        return { kind: "IntLit", value: a + b } as never;
      case "-":
        return { kind: "IntLit", value: a - b } as never;
      case "*":
        return { kind: "IntLit", value: a * b } as never;
      case "intdiv":
        if (b === 0n) return null;
        return { kind: "IntLit", value: a / b } as never; // BigInt / truncates toward zero
      case "mod":
        if (b === 0n) return null;
        return { kind: "IntLit", value: a % b } as never; // BigInt % has dividend sign
      default:
        return null;
    }
  }
  // mixed/real: only realdiv folds (exact in binary64 for the cases we emit)
  if (op === "realdiv") {
    const a = Number(l.kind === "IntLit" ? l.value : l.value);
    const b = Number(r.kind === "IntLit" ? r.value : r.value);
    if (b === 0) return null;
    return { kind: "RealLit", value: a / b } as never;
  }
  return null;
}

function normExpr(e: Expr): Expr {
  switch (e.kind) {
    case "Binary": {
      const left = normExpr(e.left);
      const right = normExpr(e.right);
      return foldBinary(e.op, left, right) ?? { ...e, pos: e.pos, left, right };
    }
    case "Unary":
      return { ...e, operand: normExpr(e.operand) };
    case "Call":
      return { ...e, args: e.args.map(normExpr) };
    case "Index":
      return { ...e, base: normExpr(e.base), index: normExpr(e.index) };
    case "Member":
      return { ...e, obj: normExpr(e.obj) };
    case "IfExpr":
      return { ...e, cond: normExpr(e.cond), then: normExpr(e.then), else: normExpr(e.else) };
    case "ListLit":
      return { ...e, items: e.items.map(normExpr) };
    case "DictLit":
      return {
        ...e,
        entries: e.entries.map((en) => ({ key: normExpr(en.key), value: normExpr(en.value) })),
      };
    case "RecordLit":
      return { ...e, fields: e.fields.map((f) => ({ name: f.name, value: normExpr(f.value) })) };
    case "Coerce":
      return { ...e, expr: normExpr(e.expr) };
    case "AskExpr":
      return { ...e, prompt: normExpr(e.prompt) };
    default:
      return e;
  }
}

function normStmt(s: Stmt): Stmt {
  switch (s.kind) {
    case "Assign":
      // N: Assign ≡ Put-into (they render identically on every target)
      return normStmt({ kind: "Put", mode: "into", target: s.target, value: s.value, pos: s.pos });
    case "Arith": {
      // N: add/subtract/multiply/divide ≡ put (x op v) into x
      const op =
        s.op === "add" ? "+" : s.op === "subtract" ? "-" : s.op === "multiply" ? "*" : "realdiv";
      return normStmt({
        kind: "Put",
        mode: "into",
        target: s.target,
        value: { kind: "Binary", op, left: s.target, right: s.value, pos: s.pos },
        pos: s.pos,
      });
    }
    case "Put": {
      // N: after/before ≡ into with concat
      if (s.mode === "into") {
        return { ...s, target: normTarget(s.target), value: normExpr(s.value) };
      }
      const inner =
        s.mode === "after"
          ? { kind: "Binary", op: "concat", left: s.target, right: s.value, pos: s.pos }
          : { kind: "Binary", op: "concat", left: s.value, right: s.target, pos: s.pos };
      return { ...s, mode: "into", target: normTarget(s.target), value: normExpr(inner as Expr) };
    }
    case "If":
      return {
        ...s,
        cond: normExpr(s.cond),
        then: s.then.map(normStmt),
        elseIfs: s.elseIfs.map((ei) => ({ cond: normExpr(ei.cond), body: ei.body.map(normStmt) })),
        elseBody: s.elseBody.map(normStmt),
      };
    case "RepeatRange": {
      const step = s.step ? normExpr(s.step) : undefined;
      return {
        ...s,
        from: normExpr(s.from),
        to: normExpr(s.to),
        ...(step ? { step } : {}),
        body: s.body.map(normStmt),
      };
    }
    case "RepeatTimes":
      // N: repeat n times ≡ repeat with escI = 0 to n-1
      return normStmt({
        kind: "RepeatRange",
        varName: "escI",
        from: { kind: "IntLit", value: 0n, pos: s.pos },
        to: {
          kind: "Binary",
          op: "-",
          left: s.count,
          right: { kind: "IntLit", value: 1n, pos: s.pos },
          pos: s.pos,
        },
        body: s.body,
        pos: s.pos,
      });
    case "RepeatWhile": {
      const cond = normExpr(s.cond);
      // N: repeat while true ≡ repeat forever
      if (cond.kind === "BoolLit" && cond.value) {
        return normStmt({ kind: "RepeatForever", body: s.body, pos: s.pos });
      }
      return { ...s, cond, body: s.body.map(normStmt) };
    }
    case "RepeatUntil":
      // N: repeat until c ≡ repeat while not c
      return normStmt({
        kind: "RepeatWhile",
        cond: { kind: "Unary", op: "not", operand: normExpr(s.cond), pos: s.pos },
        body: s.body,
        pos: s.pos,
      });
    case "RepeatForever":
      return { ...s, body: s.body.map(normStmt) };
    case "RepeatIn":
      return { ...s, list: normExpr(s.list), body: s.body.map(normStmt) };
    case "LocalDecl":
      // N: declaration types are dropped — untyped targets (JS/TS) cannot
      // preserve them, so the canonical form is type-free
      return {
        kind: "LocalDecl",
        name: s.name,
        ...(s.init ? { init: normExpr(s.init) } : {}),
        pos: s.pos,
      };
    case "Return": {
      const value = s.value ? normExpr(s.value) : undefined;
      return { ...s, ...(value ? { value } : {}) };
    }
    case "Answer":
      return { ...s, value: normExpr(s.value) };
    case "ExprStmt":
      return { ...s, expr: normExpr(s.expr) };
    case "GlobalUse":
    case "ExitRepeat":
    case "NextRepeat":
    case "ExitHandler":
      return s;
  }
}

function normTarget<T extends Expr>(t: T): T {
  return normExpr(t) as T;
}

function normHandler(h: Handler): Handler {
  // N: param/return types dropped (see LocalDecl case)
  return {
    name: h.name,
    isMain: h.isMain,
    pos: h.pos,
    params: h.params.map((p) => ({ name: p.name, pos: p.pos })),
    body: h.body.map(normStmt),
  };
}

/**
 * Canonical form for tier-A comparison: positions stripped, sugar collapsed,
 * literal arithmetic folded. Deterministic and idempotent (CONCEPTS.md §4).
 */
export function canonicalProgram(p: Program): Program {
  return {
    // N: global types dropped (see LocalDecl case)
    globals: p.globals.map((g) => ({
      name: g.name,
      pos: g.pos,
      ...(g.init ? { init: normExpr(g.init) } : {}),
    })),
    // handler order is not semantic in esc (named dispatch); N sorts so that
    // emitter file order (helpers first, main last) matches source order
    handlers: p.handlers
      .map(normHandler)
      .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)),
  };
}

/** Structural IR equality on canonical forms: positions dropped, keys sorted. */
export function sameProgram(a: Program, b: Program): boolean {
  return stableString(canonicalProgram(a)) === stableString(canonicalProgram(b));
}

/** Deterministic JSON: sorted keys, pos dropped, bigints stringified. */
function stableString(v: unknown): string {
  if (v === null || v === undefined) return "null";
  if (typeof v === "bigint") return `"${v.toString()}n"`;
  if (Array.isArray(v)) return `[${v.map(stableString).join(",")}]`;
  if (typeof v === "object") {
    const keys = Object.keys(v)
      .filter((k) => k !== "pos")
      .sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${stableString((v as Record<string, unknown>)[k])}`).join(",")}}`;
  }
  return JSON.stringify(v);
}
