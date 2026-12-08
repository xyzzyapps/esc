/**
 * Go importer: lowers Go source into the concept IR (CONCEPTS.md §5).
 * Inverts the Go emitter's renderings exactly (tier A) and accepts idiomatic
 * Go for tier-B verbalization with structured errors for constructs outside
 * the model.
 */
import type { AssignTarget, BinaryOp, Expr, Handler, Param, Program, Stmt } from "../ir/nodes.js";
import { type TSN, TargetImporter, grammarModule } from "./base.js";

export class GoImporter extends TargetImporter {
  readonly target = "go";

  protected loadGrammar(): unknown {
    return grammarModule("tree-sitter-go");
  }

  protected lowerModule(root: TSN): Program {
    const globals: Program["globals"] = [];
    const handlers: Handler[] = [];
    const loose: Stmt[] = [];

    for (let i = 0; i < root.namedChildCount; i++) {
      const n = this.nthNamed(root, i);
      if (n.type === "comment") continue;
      if (n.type === "package_clause" || n.type === "import_declaration") continue; // boilerplate
      if (n.type === "function_declaration") {
        const name = this.req(this.field(n, "name"), n).text;
        if (name.startsWith("esc")) continue; // emitter shim (escAsk)
        const isMain = name === "main"; // emitter names the entry handler main
        handlers.push(this.handler(n, name, isMain));
        continue;
      }
      if (n.type === "var_declaration") {
        const specs = this.tryOrSkip<{ name: string; init?: Expr }[]>([], () => this.varSpecs(n));
        for (const spec of specs) {
          globals.push({
            name: spec.name,
            pos: this.at(n),
            ...(spec.init ? { init: spec.init } : {}),
          });
        }
        continue;
      }
      const st = this.tryOrSkip<Stmt | null>(null, () => this.stmt(n));
      if (st) loose.push(st);
    }
    if (loose.length > 0) {
      handlers.push({ name: "main", params: [], isMain: true, body: loose, pos: this.at(root) });
    }
    if (handlers.length === 0) {
      handlers.push({ name: "main", params: [], isMain: true, body: [], pos: this.at(root) });
    }
    return { globals, handlers };
  }

  private varSpecs(n: TSN): { name: string; init?: Expr }[] {
    const out: { name: string; init?: Expr }[] = [];
    for (let i = 0; i < n.namedChildCount; i++) {
      const spec = this.nthNamed(n, i);
      if (spec.type === "var_spec_list") {
        for (let j = 0; j < spec.namedChildCount; j++) {
          out.push(this.varSpec(this.nthNamed(spec, j)));
        }
      } else if (spec.type === "var_spec") {
        out.push(this.varSpec(spec));
      }
    }
    return out;
  }

  private varSpec(spec: TSN): { name: string; init?: Expr } {
    const kids = this.namedChildren(spec);
    // shape: name, [type], [=, init]
    const name = this.pick(kids, 0).text;
    let init: Expr | undefined;
    for (const k of kids) {
      if (
        k.type !== "identifier" &&
        k.type !== "type_identifier" &&
        k.type !== "type" &&
        k.type !== "pointer_type" &&
        k.type !== "slice_type" &&
        k.type !== "map_type"
      ) {
        init = this.expr(k);
      }
    }
    return { name, ...(init ? { init } : {}) };
  }

  // -- handlers --------------------------------------------------------------

  private handler(node: TSN, name: string, isMain: boolean): Handler {
    const paramsNode = this.req(this.field(node, "parameters"), node);
    const params: Param[] = [];
    for (let i = 0; i < paramsNode.namedChildCount; i++) {
      const p = this.nthNamed(paramsNode, i);
      if (p.type === "parameter_declaration") {
        const kids = this.namedChildren(p);
        if (kids.length !== 2) {
          return this.unmodeled(
            "func.closure",
            `parameter '${p.text}' needs an explicit type for esc`,
            p,
          );
        }
        params.push({ name: this.pick(kids, 0).text, pos: this.at(p) });
      } else {
        return this.unmodeled("func.closure", `parameter form '${p.type}' is not sayable`, p);
      }
    }
    const body = this.blockBody(this.field(node, "body"));
    return { name, params, isMain, body, pos: this.at(node) };
  }

  private blockBody(bodyNode: TSN | null): Stmt[] {
    if (!bodyNode) return [];
    const out: Stmt[] = [];
    const walk = (node: TSN): void => {
      for (let i = 0; i < node.namedChildCount; i++) {
        const n = this.nthNamed(node, i);
        if (n.type === "comment") continue;
        if (n.type === "statement_list") {
          walk(n); // Go nests statements in statement_list
          continue;
        }
        const st = this.tryOrSkip<Stmt | null>(null, () => this.stmt(n));
        if (st) out.push(st);
      }
    };
    walk(bodyNode);
    return out;
  }

  // -- statements ------------------------------------------------------------

  private stmt(n: TSN): Stmt {
    switch (n.type) {
      case "short_var_declaration": {
        // `x := v` — first put (emitter scaffolding for undeclared vars)
        const left = this.field(n, "left");
        const right = this.field(n, "right");
        if (!left || !right) this.unmodeledChild(n);
        return {
          kind: "Put",
          mode: "into",
          target: this.listSingle(left),
          value: this.listSingleExpr(right),
          pos: this.at(n),
        };
      }
      case "assignment_statement": {
        const left = this.field(n, "left");
        const right = this.field(n, "right");
        if (!left || !right) this.unmodeledChild(n);
        const lKids = this.namedChildren(left);
        const rKids = this.namedChildren(right);
        if (lKids.length > 1 || rKids.length > 1) {
          return this.unmodeled(
            "loop.range",
            "tuple assignment (dynamic loop steps) is not sayable",
            n,
          );
        }
        const opNode = this.namedOpToken(n);
        const target = this.listSingle(left);
        const value = this.expr(this.pick(rKids, 0));
        // `x = float64(x) / float64(v)` → divide-into (emitter divideForm)
        if (!opNode && value.kind === "Binary" && value.op === "realdiv") {
          if (
            value.left.kind === "Coerce" &&
            value.left.to.kind === "scalar" &&
            value.left.to.name === "real"
          ) {
            return { kind: "Arith", op: "divide", target, value: value.right, pos: this.at(n) };
          }
        }
        if (opNode?.text === "+=")
          return { kind: "Arith", op: "add", target, value, pos: this.at(n) };
        if (opNode?.text === "-=")
          return { kind: "Arith", op: "subtract", target, value, pos: this.at(n) };
        if (opNode?.text === "*=")
          return { kind: "Arith", op: "multiply", target, value, pos: this.at(n) };
        if (opNode?.text === "/=")
          return { kind: "Arith", op: "divide", target, value, pos: this.at(n) };
        return { kind: "Put", mode: "into", target, value, pos: this.at(n) };
      }
      case "var_declaration": {
        // `var x T = v` inside a body = typed local declaration
        const specs = this.varSpecs(n);
        if (specs.length !== 1)
          return this.unmodeled("decl.local", "multi-var declarations are not sayable", n);
        const spec = this.pick(specs, 0);
        return {
          kind: "LocalDecl",
          name: spec.name,
          ...(spec.init ? { init: spec.init } : {}),
          pos: this.at(n),
        };
      }
      case "if_statement":
        return this.ifStmt(n);
      case "for_statement":
        return this.forStmt(n);
      case "return_statement": {
        const kids = this.namedChildren(n);
        const value = kids.length > 0 ? this.expr(this.pick(kids, 0)) : undefined;
        return { kind: "Return", pos: this.at(n), ...(value ? { value } : {}) };
      }
      case "break_statement":
        return { kind: "ExitRepeat", pos: this.at(n) };
      case "continue_statement":
        return { kind: "NextRepeat", pos: this.at(n) };
      case "go_statement":
      case "defer_statement":
      case "select_statement":
        return this.unmodeled("exec.concurrent", `'${n.type}' is not yet sayable in esc`, n);
      case "expression_statement": {
        const inner = this.nthNamed(n, 0);
        const answer = inner.type === "call_expression" ? this.tryAnswer(inner) : null;
        if (answer) return { kind: "Answer", value: answer, pos: this.at(n) };
        return { kind: "ExprStmt", expr: this.expr(inner), pos: this.at(n) };
      }
      case "send_statement":
      case "fallthrough_statement":
      case "labeled_statement":
      case "type_declaration":
        return this.unmodeled("parse", `statement '${n.type}' is not sayable in esc`, n);
      default:
        return this.unmodeled("parse", `statement '${n.type}' is not sayable in esc`, n);
    }
  }

  private unmodeledChild(n: TSN): never {
    return this.unmodeled("parse", `missing required child of ${n.type}`, n);
  }

  private namedOpToken(n: TSN): TSN | null {
    for (let i = 0; i < n.childCount; i++) {
      const c = n.child(i);
      if (c && !c.isNamed && c.text.endsWith("=") && c.text !== "=") return c;
    }
    return null;
  }

  private listSingle(list: TSN): AssignTarget {
    const kids = this.namedChildren(list);
    if (kids.length !== 1)
      return this.unmodeled("stmt.assign", "multi-target assignment is not sayable", list);
    const e = this.expr(this.pick(kids, 0));
    if (e.kind !== "Ident" && e.kind !== "Index" && e.kind !== "Member") {
      return this.unmodeled(
        "stmt.assign",
        `assignment target '${this.pick(kids, 0).type}' is not sayable`,
        list,
      );
    }
    return e as AssignTarget;
  }

  private listSingleExpr(list: TSN): Expr {
    const kids = this.namedChildren(list);
    if (kids.length !== 1)
      return this.unmodeled("stmt.assign", "multi-value assignment is not sayable", list);
    return this.expr(this.pick(kids, 0));
  }

  /** fmt.Println(x) → answer x (single argument only). */
  private tryAnswer(call: TSN): Expr | null {
    const fn = this.field(call, "function");
    if (!fn || fn.type !== "selector_expression") return null;
    const obj = this.field(fn, "operand");
    const field = this.field(fn, "field");
    if (!obj || !field || obj.text !== "fmt" || field.text !== "Println") return null;
    const args = this.callArgs(call);
    if (args.length !== 1) {
      return this.unmodeled(
        "io.answer",
        "fmt.Println with multiple arguments is not sayable",
        call,
      );
    }
    return this.expr(this.pick(args, 0));
  }

  private ifParts(n: TSN): {
    cond: Expr;
    then: Stmt[];
    elseIfs: { cond: Expr; body: Stmt[] }[];
    elseBody: Stmt[];
  } {
    const kids = this.namedChildren(n);
    // shape: condition-expr, consequence, [else token], (if_statement | block)
    let elseIfs: { cond: Expr; body: Stmt[] }[] = [];
    let elseBody: Stmt[] = [];
    const cond = this.expr(this.pick(kids, 0));
    const thenNode = this.pick(kids, 1);
    const then = thenNode.type === "block" ? this.blockBody(thenNode) : [];
    // else-if chains: nested if_statement; final else: block
    for (let i = 2; i < kids.length; i++) {
      const kid = this.pick(kids, i);
      if (kid.type === "if_statement") {
        const nested = this.ifParts(kid);
        elseIfs.push({ cond: nested.cond, body: nested.then });
        elseIfs = elseIfs.concat(nested.elseIfs);
        elseBody = nested.elseBody;
      } else if (kid.type === "block") {
        elseBody = this.blockBody(kid);
      }
    }
    return { cond, then, elseIfs, elseBody };
  }

  private ifStmt(n: TSN): Stmt {
    const { cond, then, elseIfs, elseBody } = this.ifParts(n);
    return { kind: "If", cond, then, elseIfs, elseBody, pos: this.at(n) };
  }

  private forStmt(n: TSN): Stmt {
    const body = this.blockBody(this.field(n, "body"));
    const kids = this.namedChildren(n);
    if (kids.length === 0) {
      return this.unmodeled("loop.while", "bare for{} maps to repeat forever", n);
    }
    const first = this.pick(kids, 0);
    if (first.type === "range_clause") {
      // for _, x := range xs → repeat with x in xs
      const lefts = this.req(this.field(first, "left"), first);
      const right = this.req(this.field(first, "right"), first);
      const vars = this.namedChildren(lefts).filter((v) => v.text !== "_");
      if (vars.length !== 1) {
        return this.unmodeled(
          "loop.iterate",
          "range over multiple/blank variables is not sayable",
          first,
        );
      }
      return {
        kind: "RepeatIn",
        varName: this.pick(vars, 0).text,
        list: this.expr(right),
        body,
        pos: this.at(n),
      };
    }
    if (first.type === "for_clause") {
      // shape: init-expr, condition-expr, update-expr (no field names)
      const parts = this.namedChildren(first);
      if (parts.length !== 3) {
        return this.unmodeled("loop.range", "for-clause needs init, condition, and update", first);
      }
      const init = this.pick(parts, 0);
      const condition = this.pick(parts, 1);
      const update = this.pick(parts, 2);
      const cmp = condition.type === "binary_expression" ? this.cmpParts(condition) : null;
      if (!cmp)
        return this.unmodeled(
          "loop.range",
          `for-condition '${condition.type}' is not sayable`,
          condition,
        );
      const step = this.stepOf(update);
      if (init.type === "short_var_declaration") {
        const lefts = this.req(this.field(init, "left"), init);
        const rights = this.req(this.field(init, "right"), init);
        const varName = this.pick(this.namedChildren(lefts), 0).text;
        const from = this.listSingleExpr(rights);
        if (varName === "escI" && cmp.op === "<" && step === "++") {
          return { kind: "RepeatTimes", count: cmp.right, body, pos: this.at(n) };
        }
        if (cmp.op === "<=") {
          if (step === "++") {
            return { kind: "RepeatRange", varName, from, to: cmp.right, body, pos: this.at(n) };
          }
          if (typeof step === "object") {
            return {
              kind: "RepeatRange",
              varName,
              from,
              to: cmp.right,
              step,
              body,
              pos: this.at(n),
            };
          }
        }
        if (cmp.op === "<") {
          this.note(
            "normalized",
            "loop.range",
            "exclusive upper bound normalized to inclusive range",
          );
          return {
            kind: "RepeatRange",
            varName,
            from,
            to: {
              kind: "Binary",
              op: "-",
              left: cmp.right,
              right: { kind: "IntLit", value: 1n, pos: this.at(n) },
              pos: this.at(n),
            },
            body,
            pos: this.at(n),
          };
        }
        return this.unmodeled(
          "loop.range",
          `for-condition operator '${cmp.op}' is not sayable`,
          condition,
        );
      }
      return this.unmodeled("loop.range", `for-init '${init.type}' is not sayable`, init);
    }
    // for cond {} → repeat while / until
    const cond = this.expr(first);
    if (cond.kind === "Unary" && cond.op === "not") {
      return { kind: "RepeatUntil", cond: cond.operand, body, pos: this.at(n) };
    }
    return { kind: "RepeatWhile", cond, body, pos: this.at(n) };
  }

  private cmpParts(node: TSN): { op: string; right: Expr } | null {
    const opNode = this.field(node, "operator") ?? this.anonOpToken(node);
    const left = this.field(node, "left");
    const right = this.field(node, "right");
    if (!opNode || !left || !right) return null;
    const lv = this.expr(left);
    if (lv.kind !== "Ident") return null;
    return { op: opNode.text, right: this.expr(right) };
  }

  private stepOf(update: TSN): "++" | Expr {
    if (update.type === "inc_statement") return "++";
    if (update.type === "assignment_statement") {
      const opNode = this.namedOpToken(update);
      const right = this.field(update, "right");
      if (opNode?.text === "+=" && right) return this.listSingleExpr(right);
    }
    return this.unmodeled("loop.range", `for-update '${update.type}' is not sayable`, update);
  }

  // -- expressions -----------------------------------------------------------

  private expr(node: TSN): Expr {
    if (node.type === "expression_list") return this.listSingleExpr(node);
    if (node.type === "literal_element") return this.expr(this.pick(this.namedChildren(node), 0));
    switch (node.type) {
      case "int_literal":
        return { kind: "IntLit", value: BigInt(node.text.replace(/_/g, "")), pos: this.at(node) };
      case "float_literal":
        return { kind: "RealLit", value: Number(node.text), pos: this.at(node) };
      case "true":
        return { kind: "BoolLit", value: true, pos: this.at(node) };
      case "false":
        return { kind: "BoolLit", value: false, pos: this.at(node) };
      case "identifier":
        return { kind: "Ident", name: node.text, pos: this.at(node) };
      case "interpreted_string_literal":
        return { kind: "StrLit", value: this.unescape(node.text.slice(1, -1)), pos: this.at(node) };
      case "raw_string_literal":
        return { kind: "StrLit", value: node.text.slice(1, -1), pos: this.at(node) };
      case "selector_expression": {
        const obj = this.req(this.field(node, "operand"), node);
        const field = this.req(this.field(node, "field"), node);
        return { kind: "Member", obj: this.expr(obj), name: field.text, pos: this.at(node) };
      }
      case "call_expression":
        return this.callExpr(node);
      case "binary_expression":
        return this.binary(node);
      case "unary_expression": {
        const opNode = this.field(node, "operator") ?? this.anonOpToken(node);
        const arg = this.req(this.field(node, "operand"), node);
        if (opNode?.text === "!")
          return { kind: "Unary", op: "not", operand: this.expr(arg), pos: this.at(node) };
        if (opNode?.text === "-")
          return { kind: "Unary", op: "neg", operand: this.expr(arg), pos: this.at(node) };
        if (opNode?.text === "^")
          return { kind: "Unary", op: "bnot", operand: this.expr(arg), pos: this.at(node) };
        return this.unmodeled(
          "op.arithmetic",
          `unary '${opNode?.text ?? "?"}' is not sayable`,
          node,
        );
      }
      case "index_expression": {
        const operand = this.req(this.field(node, "operand"), node);
        const index = this.req(this.field(node, "index"), node);
        return {
          kind: "Index",
          base: this.expr(operand),
          index: this.expr(index),
          pos: this.at(node),
        };
      }
      case "parenthesized_expression":
        return this.expr(this.req(this.nthNamed(node, 0), node));
      case "composite_literal": {
        // []any{...} / map[any]any{...} (emitter list/dict renderings)
        const typeNode = this.req(this.field(node, "type"), node);
        const body = this.req(this.field(node, "body"), node);
        const text = typeNode.text;
        if (text.startsWith("[]") || text.startsWith("[...]")) {
          const items: Expr[] = [];
          for (const e of this.compositeElements(body)) items.push(this.expr(e));
          return { kind: "ListLit", items, pos: this.at(node) };
        }
        if (text.startsWith("map[")) {
          const entries: { key: Expr; value: Expr }[] = [];
          for (const e of this.compositeElements(body)) {
            if (e.type === "keyed_element") {
              const kv = this.namedChildren(e);
              if (kv.length !== 2)
                return this.unmodeled("value.dictionary", "map entries need key: value", e);
              entries.push({
                key: this.expr(this.pick(kv, 0)),
                value: this.expr(this.pick(kv, 1)),
              });
            } else if (e.type !== "comment") {
              return this.unmodeled("value.dictionary", "map literals need keyed entries", e);
            }
          }
          return { kind: "DictLit", entries, pos: this.at(node) };
        }
        return this.unmodeled("value.list", `composite literal of '${text}' is not sayable`, node);
      }
      case "func_literal":
        return this.unmodeled("func.closure", "function literals are not yet sayable in esc", node);
      case "pointer_type":
      case "reference_expression":
      case "special_identifier": // nil/iota
        if (node.type === "special_identifier" && node.text === "nil") {
          return { kind: "MissingLit", pos: this.at(node) };
        }
        return this.unmodeled(
          "memory.reference",
          "pointers/references are not yet sayable in esc",
          node,
        );
      case "slice_expression":
      case "type_assertion_expression":
      case "type_conversion_expression":
      case "receive_statement":
        return this.unmodeled("parse", `'${node.type}' is not sayable in esc`, node);
      default:
        return this.unmodeled("parse", `expression '${node.type}' is not sayable in esc`, node);
    }
  }

  /** Composite-literal elements: unwrap literal_element / keyed_element. */
  private compositeElements(body: TSN): TSN[] {
    const out: TSN[] = [];
    for (const e of this.namedChildren(body)) {
      if (e.type === "literal_element") {
        const inner = this.namedChildren(e);
        if (inner.length === 1) {
          out.push(this.pick(inner, 0));
        } else {
          out.push(e); // nested composite; expr() re-dispatches on the wrapper
        }
      } else if (e.type === "keyed_element") {
        out.push(e);
      } else if (e.type !== "comment") {
        out.push(e);
      }
    }
    return out;
  }

  private callArgs(call: TSN): TSN[] {
    const argsNode = this.req(this.field(call, "arguments"), call);
    const args: TSN[] = [];
    for (let i = 0; i < argsNode.namedChildCount; i++) {
      const a = this.nthNamed(argsNode, i);
      if (a.type === "comment") continue;
      args.push(a);
    }
    return args;
  }

  private callExpr(node: TSN): Expr {
    const fn = this.req(this.field(node, "function"), node);
    const args = this.callArgs(node);

    // escAsk(prompt) → ask (emitter shim)
    if (fn.type === "identifier" && fn.text === "escAsk" && args.length === 1) {
      return { kind: "AskExpr", prompt: this.expr(this.pick(args, 0)), pos: this.at(node) };
    }
    // identifier coercions from the emitter config
    if (fn.type === "identifier" && args.length === 1) {
      const inner = this.pick(args, 0);
      if (fn.text === "int64") {
        // int64((a) / (b)) → truncating intdiv (emitter rendering)
        const div = this.intDivFrom(inner);
        if (div) return div;
        return {
          kind: "Coerce",
          expr: this.expr(inner),
          to: { kind: "scalar", name: "integer" },
          pos: this.at(node),
        };
      }
      if (fn.text === "float64") {
        return {
          kind: "Coerce",
          expr: this.expr(inner),
          to: { kind: "scalar", name: "real" },
          pos: this.at(node),
        };
      }
    }
    if (fn.type === "selector_expression") {
      const obj = this.req(this.field(fn, "operand"), node);
      const field = this.req(this.field(fn, "field"), node);
      // strings.Contains/HasPrefix/HasSuffix → substring tests
      if (obj.text === "strings" && args.length === 2) {
        if (field.text === "Contains") {
          return {
            kind: "Binary",
            op: "contains",
            left: this.expr(this.pick(args, 0)),
            right: this.expr(this.pick(args, 1)),
            pos: this.at(node),
          };
        }
        if (field.text === "HasPrefix") {
          return {
            kind: "Binary",
            op: "startsWith",
            left: this.expr(this.pick(args, 0)),
            right: this.expr(this.pick(args, 1)),
            pos: this.at(node),
          };
        }
        if (field.text === "HasSuffix") {
          return {
            kind: "Binary",
            op: "endsWith",
            left: this.expr(this.pick(args, 0)),
            right: this.expr(this.pick(args, 1)),
            pos: this.at(node),
          };
        }
      }
      // math.Pow(a, b) → power
      if (obj.text === "math" && field.text === "Pow" && args.length === 2) {
        return {
          kind: "Binary",
          op: "pow",
          left: this.expr(this.pick(args, 0)),
          right: this.expr(this.pick(args, 1)),
          pos: this.at(node),
        };
      }
      // fmt.Sprintf("%v", x) → as string
      if (
        obj.text === "fmt" &&
        field.text === "Sprintf" &&
        args.length === 2 &&
        this.pick(args, 0).text === '"%v"'
      ) {
        return {
          kind: "Coerce",
          expr: this.expr(this.pick(args, 1)),
          to: { kind: "scalar", name: "string" },
          pos: this.at(node),
        };
      }
      return this.unmodeled(
        "call.handler",
        `method '${obj.text}.${field.text}' has no esc packet`,
        node,
      );
    }
    if (fn.type !== "identifier") {
      return this.unmodeled("call.handler", `callee form '${fn.type}' is not sayable`, node);
    }
    return { kind: "Call", name: fn.text, args: args.map((a) => this.expr(a)), pos: this.at(node) };
  }

  /** int64((a) / (b)) → truncating intdiv (exact inverse of the emitter). */
  private intDivFrom(node: TSN): Expr | null {
    if (node.type !== "binary_expression") return null;
    const opNode = this.field(node, "operator") ?? this.anonOpToken(node);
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

  private binary(node: TSN): Expr {
    const opNode = this.req(this.field(node, "operator") ?? this.anonOpToken(node), node);
    const left = this.req(this.field(node, "left"), node);
    const right = this.req(this.field(node, "right"), node);
    const l = this.expr(left);
    const r = this.expr(right);
    let op: BinaryOp;
    switch (opNode.text) {
      case "+":
        if (l.kind === "StrLit" || r.kind === "StrLit") {
          op = "concat";
          this.note("normalized", "op.concat", "go string + rendered as esc concat (&)");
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
      case "%":
        op = "mod";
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
      case "==":
        return { kind: "Binary", op: "==", left: l, right: r, pos: this.at(node) };
      case "!=":
        return { kind: "Binary", op: "!=", left: l, right: r, pos: this.at(node) };
      case "<":
        return { kind: "Binary", op: "<", left: l, right: r, pos: this.at(node) };
      case "<=":
        return { kind: "Binary", op: "<=", left: l, right: r, pos: this.at(node) };
      case ">":
        return { kind: "Binary", op: ">", left: l, right: r, pos: this.at(node) };
      case ">=":
        return { kind: "Binary", op: ">=", left: l, right: r, pos: this.at(node) };
      case "&&":
        return { kind: "Binary", op: "and", left: l, right: r, pos: this.at(node) };
      case "||":
        return { kind: "Binary", op: "or", left: l, right: r, pos: this.at(node) };
      default:
        return this.unmodeled("op.arithmetic", `operator '${opNode.text}' is not sayable`, node);
    }
    return { kind: "Binary", op, left: l, right: r, pos: this.at(node) };
  }

  // -- utilities -------------------------------------------------------------

  private anonOpToken(node: TSN): TSN | null {
    for (let i = 0; i < node.childCount; i++) {
      const c = node.child(i);
      if (c && !c.isNamed) return c;
    }
    return null;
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
        case "\\":
          out += "\\";
          break;
        case '"':
          out += '"';
          break;
        case "'":
          out += "'";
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

  private req(node: TSN | null | undefined, context: TSN): TSN {
    if (!node) this.unmodeled("parse", `missing required child of ${context.type}`, context);
    return node;
  }

  /** Index an array whose length the tree-sitter grammar guarantees. */
  private pick<T>(arr: T[], i: number): T {
    return arr[i] as T;
  }

  private at(node: TSN): { line: number; column: number } {
    return { line: node.startPosition.row + 1, column: node.startPosition.column + 1 };
  }
}
