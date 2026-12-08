/**
 * JavaScript importer: lowers JavaScript source into the concept IR
 * (CONCEPTS.md §5). Inverts the JS emitter's renderings exactly (tier A)
 * and accepts idiomatic ES2020 for tier-B verbalization with structured
 * errors for constructs outside the model.
 */
import type { AssignTarget, BinaryOp, Expr, Handler, Param, Program, Stmt } from "../ir/nodes.js";
import { type TSN, TargetImporter, grammarModule } from "./base.js";

type ArithOp = "add" | "subtract" | "multiply" | "divide";

export class JavaScriptImporter extends TargetImporter {
  readonly target = "javascript";

  protected loadGrammar(): unknown {
    return grammarModule("tree-sitter-javascript");
  }

  protected lowerModule(root: TSN): Program {
    const globals: Program["globals"] = [];
    const handlers: Handler[] = [];
    const loose: Stmt[] = [];
    const defNames = new Set<string>();
    const defNodes: { name: string; node: TSN }[] = [];
    let entryCall: string | null = null;

    for (let i = 0; i < root.namedChildCount; i++) {
      const n = this.nthNamed(root, i);
      if (n.type === "comment") continue;
      if (n.type === "function_declaration") {
        // emitter scaffolding: the escAsk shim is skipped
        const name = this.req(this.field(n, "name"), n).text;
        if (name.startsWith("esc")) continue;
        defNames.add(name);
        defNodes.push({ name, node: n });
        continue;
      }
      if (n.type === "expression_statement") {
        const call = this.asBareCall(n);
        if (call && defNames.has(call.callee) && call.args.length === 0) {
          entryCall = call.callee; // trailing main() call = emitter scaffolding
          continue;
        }
      }
      if (n.type === "variable_declaration" || n.type === "lexical_declaration") {
        // module-level `let x = v;` = global declaration
        const decls = this.tryOrSkip<{ name: string; init: Expr | undefined }[]>([], () =>
          this.declarators(n),
        );
        for (const d of decls) {
          globals.push({
            name: d.name,
            pos: this.at(n),
            ...(d.init ? { init: d.init } : {}),
          });
        }
        continue;
      }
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
    const expr = this.nthNamed(n, 0);
    if (!expr || expr.type !== "call_expression") return null;
    const fn = this.field(expr, "function");
    if (!fn || fn.type !== "identifier") return null;
    return { callee: fn.text, args: this.callArgs(expr) };
  }

  // -- handlers --------------------------------------------------------------

  private handler(node: TSN, name: string, isMain: boolean): Handler {
    const paramsNode = this.req(this.field(node, "parameters"), node);
    const params: Param[] = [];
    for (let i = 0; i < paramsNode.namedChildCount; i++) {
      const p = this.nthNamed(paramsNode, i);
      if (p.type === "identifier") {
        params.push({ name: p.text, pos: this.at(p) });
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
    for (let i = 0; i < bodyNode.namedChildCount; i++) {
      const n = this.nthNamed(bodyNode, i);
      if (n.type === "comment") continue;
      if (n.type === "empty_statement") continue;
      const st = this.tryOrSkip<Stmt | null>(null, () => this.stmt(n));
      if (st) out.push(st);
    }
    return out;
  }

  // -- statements ------------------------------------------------------------

  private stmt(n: TSN): Stmt {
    switch (n.type) {
      case "expression_statement": {
        const expr = this.nthNamed(n, 0);
        return this.exprStmt(expr, n);
      }
      case "variable_declaration":
      case "lexical_declaration": {
        // `let x = v;` inside a body = local declaration (untyped)
        for (const d of this.declarators(n)) {
          return {
            kind: "LocalDecl",
            name: d.name,
            ...(d.init ? { init: d.init } : {}),
            pos: this.at(n),
          };
        }
        return { kind: "LocalDecl", name: "_", pos: this.at(n) };
      }
      case "if_statement":
        return this.ifStmt(n);
      case "for_statement":
        return this.forStmt(n);
      case "for_in_statement": {
        // shape: left, right, body (const/let keyword is anonymous)
        const kids = this.namedChildren(n);
        if (kids.length !== 3) {
          return this.unmodeled("iter.custom", "for-of needs a single variable and iterable", n);
        }
        const left = this.pick(kids, 0);
        const right = this.pick(kids, 1);
        const varName = this.loopVar(left);
        return {
          kind: "RepeatIn",
          varName,
          list: this.expr(right),
          body: this.blockBody(this.pick(kids, 2)),
          pos: this.at(n),
        };
      }
      case "while_statement": {
        const cond = this.expr(this.req(this.field(n, "condition"), n));
        const body = this.blockBody(this.field(n, "body"));
        // inverse of the emitter: RepeatUntil renders as `while (!(c))`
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
      case "throw_statement":
        return this.unmodeled("error.propagation", "throw is not yet sayable in esc", n);
      case "try_statement":
        return this.unmodeled("error.propagation", "try/catch is not yet sayable in esc", n);
      case "function_declaration":
      case "generator_function_declaration":
      case "class_declaration":
        return this.unmodeled(
          "func.closure",
          "nested functions/classes are not yet sayable in esc",
          n,
        );
      case "switch_statement":
        return this.unmodeled("stmt.branch", "switch is not sayable in esc (use if/else if)", n);
      case "labeled_statement":
      case "debugger_statement":
        return this.unmodeled("parse", `statement '${n.type}' is not sayable in esc`, n);
      default:
        return this.unmodeled("parse", `statement '${n.type}' is not sayable in esc`, n);
    }
  }

  private declarators(n: TSN): { name: string; init: Expr | undefined }[] {
    const out: { name: string; init: Expr | undefined }[] = [];
    for (let i = 0; i < n.namedChildCount; i++) {
      const d = this.nthNamed(n, i);
      if (d.type !== "variable_declarator") {
        return this.unmodeled("decl.local", `declarator '${d.type}' is not sayable`, d);
      }
      const nameNode = this.field(d, "name");
      if (!nameNode || nameNode.type !== "identifier") {
        return this.unmodeled("decl.local", "destructuring declarations are not sayable", d);
      }
      const value = this.field(d, "value");
      out.push({ name: nameNode.text, init: value ? this.expr(value) : undefined });
    }
    return out;
  }

  private loopVar(left: TSN): string {
    // for (const x of xs) → left is a declaration; for (x of xs) → identifier
    if (left.type === "identifier") return left.text;
    const decls = this.namedChildren(left);
    const first = this.pick(decls, 0);
    if (first.type === "identifier") return first.text;
    return this.unmodeled("iter.custom", `loop variable '${first.type}' is not sayable`, left);
  }

  private req(node: TSN | null | undefined, context: TSN): TSN {
    if (!node) this.unmodeled("parse", `missing required child of ${context.type}`, context);
    return node;
  }

  private exprStmt(expr: TSN, parent: TSN): Stmt {
    switch (expr.type) {
      case "assignment_expression": {
        const left = this.req(this.field(expr, "left"), expr);
        const right = this.req(this.field(expr, "right"), expr);
        return {
          kind: "Put",
          mode: "into",
          target: this.assignTarget(left),
          value: this.expr(right),
          pos: this.at(parent),
        };
      }
      case "augmented_assignment_expression": {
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
      case "call_expression": {
        const answer = this.tryAnswer(expr);
        if (answer) return { kind: "Answer", value: answer, pos: this.at(parent) };
        return { kind: "ExprStmt", expr: this.expr(expr), pos: this.at(parent) };
      }
      default:
        return { kind: "ExprStmt", expr: this.expr(expr), pos: this.at(parent) };
    }
  }

  /** console.log(x) → answer x (single argument only). */
  private tryAnswer(call: TSN): Expr | null {
    const fn = this.field(call, "function");
    if (!fn || fn.type !== "member_expression") return null;
    const obj = this.field(fn, "object");
    const prop = this.field(fn, "property");
    if (
      !obj ||
      !prop ||
      obj.type !== "identifier" ||
      obj.text !== "console" ||
      prop.text !== "log"
    ) {
      return null;
    }
    const args = this.callArgs(call);
    if (args.length !== 1) {
      return this.unmodeled(
        "io.answer",
        "console.log with multiple arguments is not sayable",
        call,
      );
    }
    return this.expr(this.pick(args, 0));
  }

  private ifStmt(n: TSN): Stmt {
    const cond = this.expr(this.req(this.field(n, "condition"), n));
    const then = this.blockBody(this.field(n, "consequence"));
    const elseIfs: { cond: Expr; body: Stmt[] }[] = [];
    let elseBody: Stmt[] = [];
    // grammar shape: else-if chains right-nest through else_clause nodes
    // whose body is the next if_statement (or the final block)
    for (let i = 0; i < n.namedChildCount; i++) {
      const kid = this.nthNamed(n, i);
      if (kid.type === "else_clause") {
        const chain = this.elseChain(kid, elseIfs);
        if (chain) elseBody = chain;
      }
    }
    return { kind: "If", cond, then, elseIfs, elseBody, pos: this.at(n) };
  }

  /** Walk an else_clause; returns the final else body (or null if none). */
  private elseChain(clause: TSN, elseIfs: { cond: Expr; body: Stmt[] }[]): Stmt[] | null {
    for (const kid of this.namedChildren(clause)) {
      if (kid.type === "if_statement") {
        elseIfs.push({
          cond: this.expr(this.req(this.field(kid, "condition"), kid)),
          body: this.blockBody(this.field(kid, "consequence")),
        });
        let out: Stmt[] | null = null;
        for (const k2 of this.namedChildren(kid)) {
          if (k2.type === "else_clause") out = this.elseChain(k2, elseIfs);
        }
        return out;
      }
      if (kid.type === "statement_block") return this.blockBody(kid);
    }
    return null;
  }

  /**
   * Invert the emitter's loop heads:
   *   repeat a to b        → for (let i = a; i <= b; i++)
   *   repeat n times       → for (let escI = 0; escI < n; escI++)
   */
  private forStmt(n: TSN): Stmt {
    const body = this.blockBody(this.field(n, "body"));
    // shape: init-expr, condition-expr, update-expr (no field names)
    const kids = this.namedChildren(n);
    if (kids.length !== 4) {
      return this.unmodeled("loop.range", "for(;;) needs init, condition, and update", n);
    }
    const init = this.pick(kids, 0);
    const condition = this.pick(kids, 1);
    const update = this.pick(kids, 2);
    // init: let i = A
    const decls = this.declarators(init);
    const d = this.pick(decls, 0);
    if (decls.length !== 1 || !d.init) {
      return this.unmodeled(
        "loop.range",
        "for-loop init must be a single initialized variable",
        init,
      );
    }
    const from = d.init;
    // condition: i <= B (range) or i < B (times)
    const cmp = condition.type === "binary_expression" ? this.cmpParts(condition) : null;
    if (!cmp) {
      return this.unmodeled(
        "loop.range",
        `for-condition '${condition.type}' is not sayable`,
        condition,
      );
    }
    // update: i++ (step 1) or i += s
    const step = this.stepOf(update);
    const varName = d.name;
    if (varName === "escI" && cmp.op === "<" && step === "++") {
      return { kind: "RepeatTimes", count: cmp.right, body, pos: this.at(n) };
    }
    if (cmp.op === "<=") {
      if (step === "++") {
        return { kind: "RepeatRange", varName, from, to: cmp.right, body, pos: this.at(n) };
      }
      if (typeof step === "object") {
        return { kind: "RepeatRange", varName, from, to: cmp.right, step, body, pos: this.at(n) };
      }
      return this.unmodeled("loop.range", `for-update '${update.type}' is not sayable`, update);
    }
    if (cmp.op === "<") {
      // tier-B: for (i = a; i < b; i++) → repeat a to b-1
      this.note("normalized", "loop.range", "exclusive upper bound normalized to inclusive range");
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

  private cmpParts(node: TSN): { op: string; right: Expr } | null {
    const opNode = this.field(node, "operator") ?? this.anonToken(node);
    const left = this.field(node, "left");
    const right = this.field(node, "right");
    if (!opNode || !left || !right) return null;
    const lv = this.expr(left);
    if (lv.kind !== "Ident") return null; // loop condition compares the loop var
    return { op: opNode.text, right: this.expr(right) };
  }

  /** i++ → "++"; i += s → the step expression; else unmodeled. */
  private stepOf(update: TSN): "++" | Expr {
    if (update.type === "update_expression") return "++";
    if (update.type === "augmented_assignment_expression") {
      const opNode = this.field(update, "operator") ?? this.anonToken(update);
      const right = this.field(update, "right");
      if (opNode?.text === "+=" && right) return this.expr(right);
    }
    return this.unmodeled("loop.range", `for-update '${update.type}' is not sayable`, update);
  }

  // -- expressions -----------------------------------------------------------

  private expr(node: TSN): Expr {
    switch (node.type) {
      case "number":
        return this.numberLit(node);
      case "true":
        return { kind: "BoolLit", value: true, pos: this.at(node) };
      case "false":
        return { kind: "BoolLit", value: false, pos: this.at(node) };
      case "null":
      case "undefined":
        return { kind: "MissingLit", pos: this.at(node) };
      case "string":
        return { kind: "StrLit", value: this.stringFragment(node), pos: this.at(node) };
      case "identifier":
        return { kind: "Ident", name: node.text, pos: this.at(node) };
      case "member_expression": {
        const obj = this.req(this.field(node, "object"), node);
        const prop = this.req(this.field(node, "property"), node);
        return { kind: "Member", obj: this.expr(obj), name: prop.text, pos: this.at(node) };
      }
      case "call_expression":
        return this.callExpr(node);
      case "binary_expression":
        return this.binary(node);
      case "unary_expression": {
        const opNode = this.field(node, "operator") ?? this.anonToken(node);
        const arg = this.req(this.field(node, "argument"), node);
        if (opNode?.text === "!")
          return { kind: "Unary", op: "not", operand: this.expr(arg), pos: this.at(node) };
        if (opNode?.text === "-")
          return { kind: "Unary", op: "neg", operand: this.expr(arg), pos: this.at(node) };
        if (opNode?.text === "~")
          return { kind: "Unary", op: "bnot", operand: this.expr(arg), pos: this.at(node) };
        return this.unmodeled(
          "op.arithmetic",
          `unary '${opNode?.text ?? "?"}' is not sayable`,
          node,
        );
      }
      case "comparison_operator":
        // JS grammar folds comparisons into binary_expression; unreachable
        return this.binary(node);
      case "array": {
        const items: Expr[] = [];
        for (let i = 0; i < node.namedChildCount; i++) {
          const c = this.nthNamed(node, i);
          if (c.type === "comment") continue;
          items.push(this.expr(c));
        }
        return { kind: "ListLit", items, pos: this.at(node) };
      }
      case "object": {
        const entries: { key: Expr; value: Expr }[] = [];
        for (let i = 0; i < node.namedChildCount; i++) {
          const pair = this.nthNamed(node, i);
          if (pair.type === "comment") continue;
          if (pair.type !== "pair") {
            return this.unmodeled(
              "value.dictionary",
              `object entry '${pair.type}' is not sayable`,
              pair,
            );
          }
          const key = this.req(this.field(pair, "key"), pair);
          const value = this.req(this.field(pair, "value"), pair);
          entries.push({ key: this.expr(key), value: this.expr(value) });
        }
        return { kind: "DictLit", entries, pos: this.at(node) };
      }
      case "subscript_expression": {
        const obj = this.req(this.field(node, "object"), node);
        const index = this.req(this.field(node, "index"), node);
        return { kind: "Index", base: this.expr(obj), index: this.expr(index), pos: this.at(node) };
      }
      case "new_expression":
        return this.newExpr(node);
      case "parenthesized_expression": {
        const inner = this.req(this.nthNamed(node, 0), node);
        return this.expr(inner);
      }
      case "arrow_function":
      case "function_expression":
      case "generator_function":
        return this.unmodeled(
          "func.closure",
          "function expressions are not yet sayable in esc",
          node,
        );
      case "template_string":
        return this.unmodeled(
          "string.interpolation",
          "template strings are not yet sayable (normalizes to concat)",
          node,
        );
      case "class":
        return this.unmodeled("type.generic", "classes are not yet sayable in esc", node);
      case "regex":
        return this.unmodeled("parse", "regex literals are not sayable in esc", node);
      case "spread_element":
      case "await_expression":
      case "yield_expression":
        return this.unmodeled("exec.concurrent", `'${node.type}' is not yet sayable in esc`, node);
      default:
        return this.unmodeled("parse", `expression '${node.type}' is not sayable in esc`, node);
    }
  }

  private numberLit(node: TSN): Expr {
    const text = node.text;
    if (text.includes(".") || text.includes("e") || text.includes("E")) {
      return { kind: "RealLit", value: Number(text), pos: this.at(node) };
    }
    return { kind: "IntLit", value: BigInt(text), pos: this.at(node) };
  }

  /** Extract and unescape a quoted string's content. */
  private stringFragment(node: TSN): string {
    for (let i = 0; i < node.namedChildCount; i++) {
      const c = this.nthNamed(node, i);
      if (c.type === "string_fragment") return this.unescape(c.text);
    }
    const raw = node.text;
    return this.unescape(raw.length >= 2 ? raw.slice(1, -1) : raw);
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

  /** new Map([[k, v], ...]) / new Map() → dictionary literal (emitter rendering). */
  private newExpr(node: TSN): Expr {
    const ctor = this.req(this.field(node, "constructor"), node);
    const argsNode = this.field(node, "arguments");
    if (ctor.text !== "Map") {
      return this.unmodeled("call.handler", `constructor '${ctor.text}' has no esc packet`, node);
    }
    const entries: { key: Expr; value: Expr }[] = [];
    if (argsNode && argsNode.namedChildCount > 0) {
      const list = this.nthNamed(argsNode, 0);
      if (list.type !== "array")
        return this.unmodeled("value.dictionary", "Map() takes an array of pairs", node);
      for (let i = 0; i < list.namedChildCount; i++) {
        const pairArr = this.nthNamed(list, i);
        if (pairArr.type !== "array" || pairArr.namedChildCount !== 2) {
          return this.unmodeled(
            "value.dictionary",
            "Map entries must be [key, value] pairs",
            pairArr,
          );
        }
        entries.push({
          key: this.expr(this.nthNamed(pairArr, 0)),
          value: this.expr(this.nthNamed(pairArr, 1)),
        });
      }
    }
    return { kind: "DictLit", entries, pos: this.at(node) };
  }

  private callArgs(call: TSN): TSN[] {
    const argsNode = this.req(this.field(call, "arguments"), call);
    const args: TSN[] = [];
    for (let i = 0; i < argsNode.namedChildCount; i++) {
      const a = this.nthNamed(argsNode, i);
      if (a.type === "comment") continue;
      if (a.type === "spread_element") {
        return this.unmodeled("call.handler", "spread arguments are not sayable", a);
      }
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
    if (fn.type === "member_expression") {
      const obj = this.req(this.field(fn, "object"), node);
      const prop = this.req(this.field(fn, "property"), node);
      // Math.trunc(X / Y) → X div Y
      if (
        obj.type === "identifier" &&
        obj.text === "Math" &&
        prop.text === "trunc" &&
        args.length === 1
      ) {
        const inner = this.pick(args, 0);
        if (inner.type === "binary_expression") {
          const opNode = this.field(inner, "operator") ?? this.anonToken(inner);
          if (opNode?.text === "/") {
            const l = this.req(this.field(inner, "left"), inner);
            const r = this.req(this.field(inner, "right"), inner);
            return {
              kind: "Binary",
              op: "intdiv",
              left: this.expr(l),
              right: this.expr(r),
              pos: this.at(node),
            };
          }
        }
      }
      // String(x) is an identifier call; member methods below
      // x.includes(p) / startsWith / endsWith → substring tests
      if (args.length === 1) {
        if (prop.text === "includes") {
          return {
            kind: "Binary",
            op: "contains",
            left: this.expr(obj),
            right: this.expr(this.pick(args, 0)),
            pos: this.at(node),
          };
        }
        if (prop.text === "startsWith") {
          return {
            kind: "Binary",
            op: "startsWith",
            left: this.expr(obj),
            right: this.expr(this.pick(args, 0)),
            pos: this.at(node),
          };
        }
        if (prop.text === "endsWith") {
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
        `method '${obj.text}.${prop.text}' has no esc packet`,
        node,
      );
    }
    if (fn.type === "identifier") {
      // String(x) → as string (emitter strOf)
      if (fn.text === "String" && args.length === 1) {
        return {
          kind: "Coerce",
          expr: this.expr(this.pick(args, 0)),
          to: { kind: "scalar", name: "string" },
          pos: this.at(node),
        };
      }
      return {
        kind: "Call",
        name: fn.text,
        args: args.map((a) => this.expr(a)),
        pos: this.at(node),
      };
    }
    return this.unmodeled("call.handler", `callee form '${fn.type}' is not sayable`, node);
  }

  private binary(node: TSN): Expr {
    const opNode = this.req(this.field(node, "operator") ?? this.anonToken(node), node);
    const left = this.req(this.field(node, "left"), node);
    const right = this.req(this.field(node, "right"), node);
    const l = this.expr(left);
    const r = this.expr(right);
    // (x) * 1.0 → x as real (emitter realOf rendering)
    if (opNode.text === "*" && r.kind === "RealLit" && r.value === 1) {
      return { kind: "Coerce", expr: l, to: { kind: "scalar", name: "real" }, pos: this.at(node) };
    }
    let op: BinaryOp;
    switch (opNode.text) {
      case "+":
        if (l.kind === "StrLit" || r.kind === "StrLit") {
          op = "concat";
          this.note("normalized", "op.concat", "javascript string + rendered as esc concat (&)");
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
      case "==":
      case "===":
        return { kind: "Binary", op: "==", left: l, right: r, pos: this.at(node) };
      case "!=":
      case "!==":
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
      case "??":
        return { kind: "Binary", op: "coalesce", left: l, right: r, pos: this.at(node) };
      default:
        return this.unmodeled("op.arithmetic", `operator '${opNode.text}' is not sayable`, node);
    }
    return { kind: "Binary", op, left: l, right: r, pos: this.at(node) };
  }

  private assignTarget(node: TSN): AssignTarget {
    const e = this.expr(node);
    if (e.kind !== "Ident" && e.kind !== "Index" && e.kind !== "Member") {
      return this.unmodeled("stmt.assign", `assignment target '${node.type}' is not sayable`, node);
    }
    return e as AssignTarget;
  }

  // -- utilities -------------------------------------------------------------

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

  private anonToken(node: TSN): TSN | null {
    for (let i = 0; i < node.childCount; i++) {
      const c = node.child(i);
      if (c && !c.isNamed) return c;
    }
    return null;
  }

  /** Index an array whose length the tree-sitter grammar guarantees. */
  private pick<T>(arr: T[], i: number): T {
    return arr[i] as T;
  }

  private at(node: TSN): { line: number; column: number } {
    return { line: node.startPosition.row + 1, column: node.startPosition.column + 1 };
  }
}
