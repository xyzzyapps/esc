/**
 * Python importer: lowers Python source into the concept IR (CONCEPTS.md §5).
 * Inverts the Python emitter's renderings exactly (tier A) and accepts plain
 * idiomatic Python for tier-B verbalization, raising UnmodeledError naming
 * the packet id for constructs outside the model.
 */
import type {
  AssignTarget,
  BinaryOp,
  EscType,
  Expr,
  Handler,
  Param,
  Program,
  Stmt,
} from "../ir/nodes.js";
import { type TSN, TargetImporter, grammarModule } from "./base.js";

type ArithOp = "add" | "subtract" | "multiply" | "divide";

export class PythonImporter extends TargetImporter {
  readonly target = "python";

  protected loadGrammar(): unknown {
    return grammarModule("tree-sitter-python");
  }

  protected lowerModule(root: TSN): Program {
    const globals: Program["globals"] = [];
    const handlers: Handler[] = [];
    const loose: Stmt[] = []; // module-level statements → implicit main (tier B)
    const defNames = new Set<string>();
    const defNodes: { name: string; node: TSN }[] = [];
    let entryCall: string | null = null;

    for (let i = 0; i < root.namedChildCount; i++) {
      const n = this.nthNamed(root, i);
      if (n.type === "comment") continue;
      if (n.type === "import_statement" || n.type === "import_from_statement") {
        this.note(
          "normalized",
          "module.import",
          `skipped ${n.type} (boilerplate or module import)`,
        );
        continue;
      }
      if (n.type === "function_definition") {
        const nameNode = this.field(n, "name");
        if (nameNode) {
          if (nameNode.text.startsWith("esc")) {
            // reserved prefix: emitter scaffolding (runtime shims), not a handler
            this.note("normalized", "module.import", `skipped emitter shim '${nameNode.text}'`);
            continue;
          }
          defNames.add(nameNode.text);
          defNodes.push({ name: nameNode.text, node: n });
        }
        continue;
      }
      if (n.type === "expression_statement") {
        const call = this.asBareCall(n);
        if (call && defNames.has(call.callee) && call.args.length === 0) {
          entryCall = call.callee; // trailing main() call = emitter scaffolding
          continue;
        }
        // module-level annotated assignment = global declaration
        const inner = this.field(n, "expression") ?? this.nthNamed(n, 0);
        if (inner.type === "assignment" && this.field(inner, "type")) {
          const g = this.tryOrSkip<Program["globals"][number] | null>(null, () => {
            const left = this.field(inner, "left");
            const value = this.field(inner, "right");
            const type = this.field(inner, "type");
            if (!left || left.type !== "identifier") {
              this.unmodeled("decl.global", "global declarations must be simple names", inner);
            }
            const t = type ? this.pyType(type) : undefined;
            const v = value ? this.expr(value) : undefined;
            return {
              name: left.text,
              pos: this.at(n),
              ...(t ? { type: t } : {}),
              ...(v ? { init: v } : {}),
            };
          });
          if (g) globals.push(g);
          continue;
        }
      }
      if (n.type === "assignment" && this.field(n, "type")) {
        // (defensive: bare assignment node at module level)
        const g = this.tryOrSkip<Program["globals"][number] | null>(null, () => {
          const left = this.field(n, "left");
          const value = this.field(n, "right");
          const type = this.field(n, "type");
          if (!left || left.type !== "identifier") {
            this.unmodeled("decl.global", "global declarations must be simple names", n);
          }
          const t = type ? this.pyType(type) : undefined;
          const v = value ? this.expr(value) : undefined;
          return {
            name: left.text,
            pos: this.at(n),
            ...(t ? { type: t } : {}),
            ...(v ? { init: v } : {}),
          };
        });
        if (g) globals.push(g);
        continue;
      }
      // any other module-level statement belongs to an implicit main (tier B)
      const st = this.tryOrSkip<Stmt | null>(null, () => this.stmt(n));
      if (st) loose.push(st);
    }

    for (const { name, node } of defNodes) {
      const h = this.tryOrSkip<Handler | null>(null, () =>
        this.handler(node, name, name === entryCall),
      );
      if (h) handlers.push(h);
    }
    if (loose.length > 0) {
      handlers.push({ name: "main", params: [], isMain: true, body: loose, pos: this.at(root) });
    }
    if (handlers.length === 0) {
      handlers.push({ name: "main", params: [], isMain: true, body: [], pos: this.at(root) });
    }
    return { globals, handlers };
  }

  private asBareCall(n: TSN): { callee: string; args: TSN[] } | null {
    const expr = this.field(n, "expression") ?? this.nthNamed(n, 0);
    if (!expr || expr.type !== "call") return null;
    const fn = this.field(expr, "function");
    if (!fn || fn.type !== "identifier") return null;
    return { callee: fn.text, args: this.callArgs(expr) };
  }

  // -- handlers --------------------------------------------------------------

  private handler(node: TSN, name: string, isMain: boolean): Handler {
    const paramsNode = this.field(node, "parameters");
    const params: Param[] = [];
    if (paramsNode) {
      for (let i = 0; i < paramsNode.namedChildCount; i++) {
        const p = this.nthNamed(paramsNode, i);
        if (p.type === "identifier") {
          params.push({ name: p.text, pos: this.at(p) });
        } else if (p.type === "typed_parameter") {
          const pn = this.field(p, "name") ?? this.nthNamed(p, 0);
          const tn = this.field(p, "type") ?? this.nthNamed(p, p.namedChildCount - 1);
          params.push({ name: pn.text, type: this.pyType(tn), pos: this.at(p) });
        } else {
          return this.unmodeled("func.closure", `parameter form '${p.type}' is not sayable`, p);
        }
      }
    }
    const retNode = this.field(node, "return_type");
    const returns = retNode ? this.pyType(retNode) : undefined;
    const body = this.blockBody(this.field(node, "body"));
    return {
      name,
      params,
      isMain,
      pos: this.at(node),
      ...(returns ? { returns } : {}),
      body,
    };
  }

  private blockBody(bodyNode: TSN | null): Stmt[] {
    if (!bodyNode) return [];
    const out: Stmt[] = [];
    for (let i = 0; i < bodyNode.namedChildCount; i++) {
      const n = this.nthNamed(bodyNode, i);
      if (n.type === "comment") continue;
      if (n.type === "pass_statement") continue;
      const st = this.tryOrSkip<Stmt | null>(null, () => this.stmt(n));
      if (st) out.push(st);
    }
    return out;
  }

  // -- statements ------------------------------------------------------------

  private stmt(n: TSN): Stmt {
    switch (n.type) {
      case "expression_statement": {
        const expr = this.field(n, "expression") ?? this.nthNamed(n, 0);
        return this.exprStmt(expr, n);
      }
      case "if_statement":
        return this.ifStmt(n);
      case "for_statement":
        return this.forStmt(n);
      case "while_statement": {
        const cond = this.expr(this.req(this.field(n, "condition"), n));
        const body = this.blockBody(this.field(n, "body"));
        // inverse of the emitter: RepeatUntil renders as `while not c`;
        // N maps RepeatUntil back to repeat-while-not, so both agree
        if (cond.kind === "Unary" && cond.op === "not") {
          return { kind: "RepeatUntil", cond: cond.operand, body, pos: this.at(n) };
        }
        return { kind: "RepeatWhile", cond, body, pos: this.at(n) };
      }
      case "return_statement": {
        const kids = this.namedChildren(n);
        const value = kids.length > 0 ? this.expr(this.pick(kids, 0)) : undefined;
        return { kind: "Return", pos: this.at(n), ...(value ? { value } : {}) };
      }
      case "break_statement":
        return { kind: "ExitRepeat", pos: this.at(n) };
      case "continue_statement":
        return { kind: "NextRepeat", pos: this.at(n) };
      case "raise_statement":
        return this.unmodeled("error.propagation", "exceptions are not yet sayable in esc", n);
      case "try_statement":
        return this.unmodeled("error.propagation", "try/except is not yet sayable in esc", n);
      case "with_statement":
        return this.unmodeled("error.propagation", "with-blocks are not yet sayable in esc", n);
      case "function_definition":
        return this.unmodeled("func.closure", "nested functions are not yet sayable in esc", n);
      case "class_definition":
        return this.unmodeled("type.generic", "classes are not yet sayable in esc", n);
      case "decorated_definition":
        return this.unmodeled("func.closure", "decorators are not yet sayable in esc", n);
      case "delete_statement":
      case "global_statement":
      case "nonlocal_statement":
      case "assert_statement":
      case "exec_statement":
      case "yield":
        return this.unmodeled("parse", `statement '${n.type}' is not sayable in esc`, n);
      default:
        return this.unmodeled("parse", `statement '${n.type}' is not sayable in esc`, n);
    }
  }

  private req(node: TSN | null | undefined, context: TSN): TSN {
    if (!node) this.unmodeled("parse", `missing required child of ${context.type}`, context);
    return node;
  }

  private exprStmt(expr: TSN, parent: TSN): Stmt {
    switch (expr.type) {
      case "assignment": {
        const left = this.req(this.field(expr, "left"), expr);
        const right = this.req(this.field(expr, "right"), expr);
        const ann = this.field(expr, "type");
        const value = this.expr(right);
        if (ann) {
          // annotated assignment inside a body = typed local declaration
          return {
            kind: "LocalDecl",
            name: left.text,
            type: this.pyType(ann),
            init: value,
            pos: this.at(parent),
          };
        }
        return {
          kind: "Put",
          mode: "into",
          target: this.assignTarget(left),
          value,
          pos: this.at(parent),
        };
      }
      case "augmented_assignment": {
        const left = this.req(this.field(expr, "left"), expr);
        const right = this.req(this.field(expr, "right"), expr);
        const opNode = this.field(expr, "operator") ?? this.anonToken(expr);
        const map: Partial<Record<string, ArithOp>> = {
          "+=": "add",
          "-=": "subtract",
          "*=": "multiply",
          "/=": "divide",
        };
        const arith = opNode ? map[opNode.text] : undefined;
        if (!arith) {
          return this.unmodeled(
            "op.arithmetic",
            `augmented assignment '${opNode?.text ?? "?"}' is not sayable`,
            expr,
          );
        }
        return {
          kind: "Arith",
          op: arith,
          target: this.assignTarget(left),
          value: this.expr(right),
          pos: this.at(parent),
        };
      }
      case "call": {
        const answer = this.tryAnswer(expr);
        if (answer) return { kind: "Answer", value: answer, pos: this.at(parent) };
        return { kind: "ExprStmt", expr: this.expr(expr), pos: this.at(parent) };
      }
      default:
        return { kind: "ExprStmt", expr: this.expr(expr), pos: this.at(parent) };
    }
  }

  /** print(x) → Answer (single argument only). */
  private tryAnswer(call: TSN): Expr | null {
    const fn = this.field(call, "function");
    if (!fn || fn.type !== "identifier" || fn.text !== "print") return null;
    const args = this.callArgs(call);
    if (args.length !== 1) {
      return this.unmodeled("io.answer", "print with multiple arguments is not sayable", call);
    }
    return this.expr(this.pick(args, 0));
  }

  private ifStmt(n: TSN): Stmt {
    const cond = this.expr(this.req(this.field(n, "condition"), n));
    const then = this.blockBody(this.field(n, "consequence"));
    const elseIfs: { cond: Expr; body: Stmt[] }[] = [];
    let elseBody: Stmt[] = [];
    // grammar shape: if_statement children include elif_clause(s) and an
    // else_clause as siblings, not chained through "alternative"
    for (let i = 0; i < n.namedChildCount; i++) {
      const kid = this.nthNamed(n, i);
      if (kid.type === "elif_clause") {
        elseIfs.push({
          cond: this.expr(this.req(this.field(kid, "condition"), kid)),
          body: this.blockBody(this.field(kid, "consequence")),
        });
      } else if (kid.type === "else_clause") {
        elseBody = this.blockBody(this.field(kid, "body"));
      }
    }
    return { kind: "If", cond, then, elseIfs, elseBody, pos: this.at(n) };
  }

  private forStmt(n: TSN): Stmt {
    const left = this.req(this.field(n, "left"), n);
    const right = this.req(this.field(n, "right"), n);
    if (left.type !== "identifier") {
      return this.unmodeled("iter.custom", `iterating into '${left.type}' is not sayable`, left);
    }
    const range = this.asRangeCall(right);
    if (range) return this.rangeLoop(left.text, range, n);
    return {
      kind: "RepeatIn",
      varName: left.text,
      list: this.expr(right),
      body: this.blockBody(this.field(n, "body")),
      pos: this.at(n),
    };
  }

  private asRangeCall(node: TSN): TSN[] | null {
    if (node.type !== "call") return null;
    const fn = this.field(node, "function");
    if (!fn || fn.text !== "range") return null;
    return this.callArgs(node);
  }

  /**
   * Invert the emitter's inclusive-range renderings:
   *   repeat a to b by s → range(a, b + s, s)
   *   repeat a to b      → range(a, b + 1)
   *   repeat n times     → for escI in range(n)
   */
  private rangeLoop(varName: string, args: TSN[], n: TSN): Stmt {
    const body = this.blockBody(this.field(n, "body"));
    if (varName === "escI" && args.length === 1) {
      return { kind: "RepeatTimes", count: this.expr(this.pick(args, 0)), body, pos: this.at(n) };
    }
    if (args.length === 1) {
      this.note(
        "normalized",
        "loop.range",
        `range(${this.pick(args, 0).text}) lowered to a 0-based inclusive range`,
      );
      return {
        kind: "RepeatRange",
        varName,
        from: { kind: "IntLit", value: 0n, pos: this.at(n) },
        to: {
          kind: "Binary",
          op: "-",
          left: this.expr(this.pick(args, 0)),
          right: { kind: "IntLit", value: 1n, pos: this.at(n) },
          pos: this.at(n),
        },
        body,
        pos: this.at(n),
      };
    }
    const from = this.expr(this.pick(args, 0));
    if (args.length === 2) {
      const stop = this.pick(args, 1);
      const inc = this.plusOne(stop);
      return {
        kind: "RepeatRange",
        varName,
        from,
        to: inc
          ? inc
          : {
              kind: "Binary",
              op: "-",
              left: this.expr(stop),
              right: { kind: "IntLit", value: 1n, pos: this.at(n) },
              pos: this.at(n),
            },
        body,
        pos: this.at(n),
      };
    }
    if (args.length === 3) {
      const stop = this.pick(args, 1);
      const step = this.pick(args, 2);
      const stepExpr = this.expr(step);
      const inc = this.plusStep(stop, step);
      return {
        kind: "RepeatRange",
        varName,
        from,
        to: inc
          ? inc
          : { kind: "Binary", op: "-", left: this.expr(stop), right: stepExpr, pos: this.at(n) },
        step: stepExpr,
        body,
        pos: this.at(n),
      };
    }
    return this.unmodeled("loop.range", `range() with ${args.length} arguments is not sayable`, n);
  }

  /** `X + 1` → X (exact inverse of the emitter's stop + 1). */
  private plusOne(node: TSN): Expr | null {
    if (node.type !== "binary_operator") return null;
    const opNode = this.field(node, "operator") ?? this.anonToken(node);
    const left = this.field(node, "left");
    const right = this.field(node, "right");
    if (!opNode || opNode.text !== "+" || !left || !right) return null;
    if (right.type !== "integer" || right.text !== "1") return null;
    return this.expr(left);
  }

  /** `X + S` → X when S is the same step expression (exact inverse). */
  private plusStep(stop: TSN, step: TSN): Expr | null {
    if (stop.type !== "binary_operator") return null;
    const opNode = this.field(stop, "operator") ?? this.anonToken(stop);
    const left = this.field(stop, "left");
    const right = this.field(stop, "right");
    if (!opNode || opNode.text !== "+" || !left || !right) return null;
    if (right.text !== step.text) return null;
    return this.expr(left);
  }

  /** First anonymous (punctuation/keyword) token child. */
  private anonToken(node: TSN): TSN | null {
    for (let i = 0; i < node.childCount; i++) {
      const c = node.child(i);
      if (c && !c.isNamed) return c;
    }
    return null;
  }

  private anonTokens(node: TSN): TSN[] {
    const out: TSN[] = [];
    for (let i = 0; i < node.childCount; i++) {
      const c = node.child(i);
      if (c && !c.isNamed) out.push(c);
    }
    return out;
  }

  // -- expressions -----------------------------------------------------------

  private expr(node: TSN): Expr {
    switch (node.type) {
      case "integer":
        return { kind: "IntLit", value: BigInt(node.text.replace(/_/g, "")), pos: this.at(node) };
      case "float":
        return { kind: "RealLit", value: Number(node.text), pos: this.at(node) };
      case "true":
        return { kind: "BoolLit", value: true, pos: this.at(node) };
      case "false":
        return { kind: "BoolLit", value: false, pos: this.at(node) };
      case "none":
        return { kind: "MissingLit", pos: this.at(node) };
      case "string":
        return { kind: "StrLit", value: this.unescapeString(node), pos: this.at(node) };
      case "identifier":
        return { kind: "Ident", name: node.text, pos: this.at(node) };
      case "attribute": {
        const obj = this.req(this.field(node, "object"), node);
        const attr = this.req(this.field(node, "attribute"), node);
        return { kind: "Member", obj: this.expr(obj), name: attr.text, pos: this.at(node) };
      }
      case "call":
        return this.callExpr(node);
      case "binary_operator":
        return this.binary(node);
      case "boolean_operator": {
        const opNode = this.req(this.field(node, "operator"), node);
        const left = this.req(this.field(node, "left"), node);
        const right = this.req(this.field(node, "right"), node);
        return {
          kind: "Binary",
          op: opNode.text === "and" ? "and" : "or",
          left: this.expr(left),
          right: this.expr(right),
          pos: this.at(node),
        };
      }
      case "not_operator": {
        const arg = this.req(this.field(node, "argument"), node);
        return { kind: "Unary", op: "not", operand: this.expr(arg), pos: this.at(node) };
      }
      case "unary_operator": {
        const opNode = this.req(this.field(node, "operator"), node);
        const arg = this.req(this.field(node, "argument"), node);
        if (opNode.text === "-")
          return { kind: "Unary", op: "neg", operand: this.expr(arg), pos: this.at(node) };
        if (opNode.text === "~")
          return { kind: "Unary", op: "bnot", operand: this.expr(arg), pos: this.at(node) };
        return this.unmodeled("op.arithmetic", `unary '${opNode.text}' is not sayable`, node);
      }
      case "comparison_operator":
        return this.comparison(node);
      case "conditional_expression":
        return this.conditional(node);
      case "list": {
        const items: Expr[] = [];
        for (let i = 0; i < node.namedChildCount; i++) {
          const c = this.nthNamed(node, i);
          if (c.type === "comment") continue;
          items.push(this.expr(c));
        }
        return { kind: "ListLit", items, pos: this.at(node) };
      }
      case "dictionary": {
        const entries: { key: Expr; value: Expr }[] = [];
        for (let i = 0; i < node.namedChildCount; i++) {
          const pair = this.nthNamed(node, i);
          if (pair.type === "comment") continue;
          if (pair.type !== "pair") {
            return this.unmodeled(
              "value.dictionary",
              `dictionary entry '${pair.type}' is not sayable`,
              pair,
            );
          }
          const key = this.req(this.field(pair, "key"), pair);
          const value = this.req(this.field(pair, "value"), pair);
          entries.push({ key: this.expr(key), value: this.expr(value) });
        }
        return { kind: "DictLit", entries, pos: this.at(node) };
      }
      case "subscript": {
        // shape: base, index (no field names in the grammar)
        const kids = this.namedChildren(node);
        if (kids.length !== 2) {
          return this.unmodeled("iter.custom", "subscripts must have exactly one index", node);
        }
        const sub = this.pick(kids, 1);
        if (sub.type === "slice" || sub.type === "slice_list") {
          return this.unmodeled("iter.custom", "slices are not yet sayable in esc", node);
        }
        return {
          kind: "Index",
          base: this.expr(this.pick(kids, 0)),
          index: this.expr(sub),
          pos: this.at(node),
        };
      }
      case "list_comprehension":
      case "dictionary_comprehension":
      case "set_comprehension":
      case "generator_expression":
        return this.unmodeled("iter.custom", "comprehensions are not yet sayable in esc", node);
      case "lambda":
        return this.unmodeled("func.closure", "lambdas are not yet sayable in esc", node);
      case "set":
        return this.unmodeled("value.list", "set literals are not sayable in esc", node);
      case "tuple":
        return this.unmodeled("value.list", "tuples are not sayable in esc", node);
      case "interpolation":
      case "format_expression":
        return this.unmodeled(
          "string.interpolation",
          "interpolation is not yet sayable (normalizes to concat)",
          node,
        );
      case "parenthesized_expression": {
        const inner = this.req(this.nthNamed(node, 0), node);
        return this.expr(inner);
      }
      default:
        return this.unmodeled("parse", `expression '${node.type}' is not sayable in esc`, node);
    }
  }

  private callArgs(call: TSN): TSN[] {
    const argsNode = this.field(call, "arguments");
    const args: TSN[] = [];
    if (!argsNode) return args;
    for (let i = 0; i < argsNode.namedChildCount; i++) {
      const a = this.nthNamed(argsNode, i);
      if (a.type === "comment") continue;
      if (
        a.type === "keyword_argument" ||
        a.type === "list_splat" ||
        a.type === "dictionary_splat"
      ) {
        return this.unmodeled("call.handler", `argument form '${a.type}' is not sayable`, a);
      }
      args.push(a);
    }
    return args;
  }

  private callExpr(node: TSN): Expr {
    const fn = this.req(this.field(node, "function"), node);
    const args = this.callArgs(node);

    // input(prompt) → ask
    if (fn.type === "identifier" && fn.text === "input") {
      if (args.length !== 1)
        return this.unmodeled("read.input", "input() takes exactly one prompt argument", node);
      return { kind: "AskExpr", prompt: this.expr(this.pick(args, 0)), pos: this.at(node) };
    }
    // esc_idiv(a, b) / esc_mod(a, b): emitter shims for truncating div and
    // dividend-sign mod (inverse of the Python backend helper preamble)
    if (
      fn.type === "identifier" &&
      args.length === 2 &&
      (fn.text === "esc_idiv" || fn.text === "esc_mod")
    ) {
      return {
        kind: "Binary",
        op: fn.text === "esc_idiv" ? "intdiv" : "mod",
        left: this.expr(this.pick(args, 0)),
        right: this.expr(this.pick(args, 1)),
        pos: this.at(node),
      };
    }
    // int(x) / float(x) / str(x) → coercions; int(a / b) → truncating div;
    // int(math.fmod(a, b)) → dividend-sign mod (emitter renderings)
    if (fn.type === "identifier" && args.length === 1) {
      const inner = this.pick(args, 0);
      if (fn.text === "int") {
        if (inner.type === "binary_operator") {
          const div = this.intDivFrom(inner);
          if (div) return div;
        }
        const fmod = this.tryFmod(inner);
        if (fmod) return fmod;
        return {
          kind: "Coerce",
          expr: this.expr(inner),
          to: { kind: "scalar", name: "integer" },
          pos: this.at(node),
        };
      }
      if (fn.text === "float") {
        return {
          kind: "Coerce",
          expr: this.expr(inner),
          to: { kind: "scalar", name: "real" },
          pos: this.at(node),
        };
      }
      if (fn.text === "str") {
        return {
          kind: "Coerce",
          expr: this.expr(inner),
          to: { kind: "scalar", name: "string" },
          pos: this.at(node),
        };
      }
    }
    // math.fmod(a, b) → a mod b
    if (fn.type === "attribute") {
      const obj = this.req(this.field(fn, "object"), node);
      const attr = this.field(fn, "attribute");
      if (
        attr &&
        obj.type === "identifier" &&
        obj.text === "math" &&
        attr.text === "fmod" &&
        args.length === 2
      ) {
        return {
          kind: "Binary",
          op: "mod",
          left: this.expr(this.pick(args, 0)),
          right: this.expr(this.pick(args, 1)),
          pos: this.at(node),
        };
      }
      // method forms: x.startswith(p) / x.endswith(p)
      if (attr && args.length === 1) {
        if (attr.text === "startswith") {
          return {
            kind: "Binary",
            op: "startsWith",
            left: this.expr(obj),
            right: this.expr(this.pick(args, 0)),
            pos: this.at(node),
          };
        }
        if (attr.text === "endswith") {
          return {
            kind: "Binary",
            op: "endsWith",
            left: this.expr(obj),
            right: this.expr(this.pick(args, 0)),
            pos: this.at(node),
          };
        }
      }
      return this.unmodeled(
        "call.handler",
        `method '${attr?.text ?? "?"}' has no esc packet`,
        node,
      );
    }
    if (fn.type !== "identifier") {
      return this.unmodeled("call.handler", `callee form '${fn.type}' is not sayable`, node);
    }
    return { kind: "Call", name: fn.text, args: args.map((a) => this.expr(a)), pos: this.at(node) };
  }

  /** int(X / Y) → truncating intdiv (exact inverse of the emitter). */
  private intDivFrom(node: TSN): Expr | null {
    if (node.type !== "binary_operator") return null;
    const opNode = this.field(node, "operator") ?? this.anonToken(node);
    const left = this.field(node, "left");
    const right = this.field(node, "right");
    if (!opNode || opNode.text !== "/" || !left || !right) return null;
    return {
      kind: "Binary",
      op: "intdiv",
      left: this.expr(left),
      right: this.expr(right),
      pos: this.at(node),
    };
  }

  private tryFmod(node: TSN): Expr | null {
    if (node.type !== "call") return null;
    const fn = this.field(node, "function");
    if (!fn || fn.type !== "attribute") return null;
    const obj = this.field(fn, "object");
    const attr = this.field(fn, "attribute");
    if (!obj || !attr || obj.text !== "math" || attr.text !== "fmod") return null;
    const args = this.callArgs(node);
    if (args.length !== 2) return null;
    return {
      kind: "Binary",
      op: "mod",
      left: this.expr(this.pick(args, 0)),
      right: this.expr(this.pick(args, 1)),
      pos: this.at(node),
    };
  }

  private binary(node: TSN): Expr {
    const opNode = this.req(this.field(node, "operator") ?? this.anonToken(node), node);
    const left = this.req(this.field(node, "left"), node);
    const right = this.req(this.field(node, "right"), node);
    const l = this.expr(left);
    const r = this.expr(right);
    let op: BinaryOp;
    switch (opNode.text) {
      case "+":
        // esc has no bare string +: string operands render as concat (&)
        if (l.kind === "StrLit" || r.kind === "StrLit") {
          op = "concat";
          this.note("normalized", "op.concat", "python string + rendered as esc concat (&)");
        } else {
          op = "+";
        }
        break;
      case "-":
        op = "-";
        break;
      case "*":
        op = "*";
        break;
      case "/":
        op = "realdiv";
        break;
      case "//":
        op = "intdiv";
        break;
      case "%":
        op = "mod";
        break;
      case "**":
        op = "pow";
        break;
      case "&":
        op = "band";
        break;
      case "|":
        op = "bor";
        break;
      case "^":
        op = "bxor";
        break;
      case "<<":
        op = "shl";
        break;
      case ">>":
        op = "shr";
        break;
      default:
        return this.unmodeled("op.arithmetic", `operator '${opNode.text}' is not sayable`, node);
    }
    return { kind: "Binary", op, left: l, right: r, pos: this.at(node) };
  }

  private comparison(node: TSN): Expr {
    // shape: comparand, op-token, comparand, [op-token, comparand]* — esc
    // supports exactly one comparison; operators are anonymous tokens
    const comparands = this.namedChildren(node);
    const anon = this.anonTokens(node);
    if (anon.length !== 1 || comparands.length !== 2) {
      return this.unmodeled("op.comparison", "chained comparisons are not sayable in esc", node);
    }
    const l = this.expr(this.pick(comparands, 0));
    const r = this.expr(this.pick(comparands, 1));
    const op = this.pick(anon, 0).text;
    switch (op) {
      case "==":
      case "is":
        return { kind: "Binary", op: "==", left: l, right: r, pos: this.at(node) };
      case "!=":
      case "is not":
        return { kind: "Binary", op: "!=", left: l, right: r, pos: this.at(node) };
      case "<":
        return { kind: "Binary", op: "<", left: l, right: r, pos: this.at(node) };
      case "<=":
        return { kind: "Binary", op: "<=", left: l, right: r, pos: this.at(node) };
      case ">":
        return { kind: "Binary", op: ">", left: l, right: r, pos: this.at(node) };
      case ">=":
        return { kind: "Binary", op: ">=", left: l, right: r, pos: this.at(node) };
      case "in":
        // s contains t renders as `t in s` (swap)
        return { kind: "Binary", op: "contains", left: r, right: l, pos: this.at(node) };
      case "not in":
        return {
          kind: "Unary",
          op: "not",
          operand: { kind: "Binary", op: "contains", left: r, right: l, pos: this.at(node) },
          pos: this.at(node),
        };
      default:
        return this.unmodeled("op.comparison", `comparison '${op}' is not sayable`, node);
    }
  }

  private conditional(node: TSN): Expr {
    const cond = this.req(this.field(node, "condition"), node);
    const thenN = this.req(this.field(node, "consequence"), node);
    const altN = this.req(this.field(node, "alternative"), node);
    const c = this.expr(cond);
    const t = this.expr(thenN);
    const e = this.expr(altN);
    // coalesce pattern: `l if l is not None else r` (emitter rendering)
    if (
      c.kind === "Binary" &&
      c.op === "!=" &&
      c.left.kind === "Ident" &&
      c.right.kind === "MissingLit" &&
      t.kind === "Ident" &&
      t.name === c.left.name
    ) {
      return { kind: "Binary", op: "coalesce", left: c.left, right: e, pos: this.at(node) };
    }
    return { kind: "IfExpr", cond: c, then: t, else: e, pos: this.at(node) };
  }

  private assignTarget(node: TSN): AssignTarget {
    const e = this.expr(node);
    if (e.kind !== "Ident" && e.kind !== "Index" && e.kind !== "Member") {
      return this.unmodeled("stmt.assign", `assignment target '${node.type}' is not sayable`, node);
    }
    return e as AssignTarget;
  }

  // -- types -----------------------------------------------------------------

  private pyType(node: TSN): EscType {
    const inner = node.type === "type" ? this.nthNamed(node, 0) : node;
    switch (inner.type) {
      case "identifier":
        switch (inner.text) {
          case "int":
            return { kind: "scalar", name: "integer" };
          case "float":
            return { kind: "scalar", name: "real" };
          case "bool":
            return { kind: "scalar", name: "boolean" };
          case "str":
            return { kind: "scalar", name: "string" };
          case "None":
            return { kind: "scalar", name: "missing" };
          default:
            return this.unmodeled(
              "type.model",
              `cannot verbalize python type '${inner.text}'`,
              inner,
            );
        }
      case "subscript": {
        const obj = this.req(this.field(inner, "object"), inner);
        const sub = this.req(this.field(inner, "subscript"), inner);
        const of = this.pyType(sub);
        if (obj.text === "list") return { kind: "list", of };
        if (obj.text === "dict") {
          const args = this.namedChildren(sub);
          if (args.length !== 2)
            return this.unmodeled(
              "type.model",
              "dict[K, V] needs exactly two type arguments",
              inner,
            );
          return {
            kind: "dictionary",
            key: this.pyType(this.pick(args, 0)),
            value: this.pyType(this.pick(args, 1)),
          };
        }
        return this.unmodeled(
          "type.model",
          `cannot verbalize python type '${obj.text}[...]'`,
          inner,
        );
      }
      case "generic_type": {
        // list[int] / dict[str, int] render as generic_type(identifier, type_parameter)
        const kids = this.namedChildren(inner);
        const head = this.pick(kids, 0);
        const paramsNode = kids.find((k) => k.type === "type_parameter");
        const params = paramsNode
          ? this.namedChildren(paramsNode).filter((k) => k.type !== "comment")
          : [];
        if (head.type === "identifier" && head.text === "list" && params.length === 1) {
          return { kind: "list", of: this.pyType(this.pick(params, 0)) };
        }
        if (head.type === "identifier" && head.text === "dict" && params.length === 2) {
          return {
            kind: "dictionary",
            key: this.pyType(this.pick(params, 0)),
            value: this.pyType(this.pick(params, 1)),
          };
        }
        return this.unmodeled("type.model", `cannot verbalize python type '${inner.text}'`, inner);
      }
      case "union_type":
      case "optional_type":
        return this.unmodeled(
          "type.model",
          "optional/union types land with the type checker",
          inner,
        );
      default:
        return this.unmodeled(
          "type.model",
          `cannot verbalize python type node '${inner.type}'`,
          inner,
        );
    }
  }

  // -- utilities -------------------------------------------------------------

  private unescapeString(node: TSN): string {
    for (let i = 0; i < node.namedChildCount; i++) {
      const c = this.nthNamed(node, i);
      if (c.type === "string_content") return this.unescape(c.text);
      if (c.type === "interpolation" || c.type === "format_expression") {
        return this.unmodeled(
          "string.interpolation",
          "interpolation is not yet sayable (normalizes to concat)",
          c,
        );
      }
    }
    // fallback: strip outer quotes from the raw text
    const raw = node.text;
    if (raw.length >= 2) {
      const q = raw[0] ?? '"';
      let body = raw.slice(1, -1);
      if (body.startsWith(q) && body.endsWith(q)) body = body.slice(1, -1); // triple-quoted
      return this.unescape(body);
    }
    return this.unescape(raw);
  }

  private unescape(s: string): string {
    let out = "";
    for (let i = 0; i < s.length; i++) {
      const ch = s[i];
      if (ch !== "\\") {
        out += ch;
        continue;
      }
      const next = s[++i];
      switch (next) {
        case "n":
          out += "\n";
          break;
        case "t":
          out += "\t";
          break;
        case "r":
          out += "\r";
          break;
        case "0":
          out += "\0";
          break;
        case "\\":
          out += "\\";
          break;
        case "'":
          out += "'";
          break;
        case '"':
          out += '"';
          break;
        case "x":
          out += String.fromCharCode(Number.parseInt(s.slice(i + 1, i + 3), 16));
          i += 2;
          break;
        case "u":
          out += String.fromCharCode(Number.parseInt(s.slice(i + 1, i + 5), 16));
          i += 4;
          break;
        default:
          out += next ?? "";
      }
    }
    return out;
  }

  private namedChildren(n: TSN): TSN[] {
    const out: TSN[] = [];
    for (let i = 0; i < n.namedChildCount; i++) {
      const c = this.nthNamed(n, i);
      if (c.type === "comment") continue;
      out.push(c);
    }
    return out;
  }

  private nthNamed(node: TSN, i: number): TSN {
    const c = node.namedChild(i);
    if (!c) this.unmodeled("parse", `missing named child ${i} of ${node.type}`, node);
    return c;
  }

  /** Index an array whose length the tree-sitter grammar guarantees. */
  private pick<T>(arr: T[], i: number): T {
    return arr[i] as T;
  }

  private at(node: TSN): { line: number; column: number } {
    return { line: node.startPosition.row + 1, column: node.startPosition.column + 1 };
  }
}
