/**
 * esc parser: tokens → IR (MATRIX-CORE.md §2-§5).
 *
 * Strategy: recursive descent for statements and declarations, Pratt for
 * expressions. Word operators are matched as token sequences in the Pratt
 * loop; precedence follows MATRIX-OPERATORS.md §10.
 */
import { CompileError, suggestWord } from "../../shared/diagnostics.js";
import { log } from "../../shared/logger.js";
import type {
  AssignTarget,
  BinaryOp,
  EscType,
  Expr,
  Param,
  Program,
  RecordField,
  Stmt,
} from "../ir/nodes.js";
import { typeHelpers } from "../ir/nodes.js";
import { KEYWORDS, type Token, tokenize } from "../lexer/lexer.js";

// Binding powers, tightest first (MATRIX-OPERATORS.md §10). Higher = tighter.
const PREC = {
  coerce: 90, // x as T (postfix cast)
  pow: 80,
  mul: 70, // * / div mod
  add: 60, // + - & (concat)
  shift: 55, // << >>
  compare: 40, // < > <= >= contains starts with ends with
  equality: 30, // == !=
  bit: 25, // band bor bxor
  and: 20,
  or: 15, // or, or else (coalesce)
  ifExpr: 5,
} as const;

export class Parser {
  private readonly toks: Token[];
  private idx = 0;

  constructor(src: string) {
    this.toks = tokenize(src);
  }

  // -- token utilities ------------------------------------------------------

  private peek(offset = 0): Token {
    return this.toks[Math.min(this.idx + offset, this.toks.length - 1)]!;
  }

  private next(): Token {
    const t = this.peek();
    if (t.kind !== "EOF") this.idx++;
    return t;
  }

  private at(kind: Token["kind"], text?: string): boolean {
    const t = this.peek();
    return t.kind === kind && (text === undefined || t.text === text);
  }

  private atKw(word: string): boolean {
    return this.at("Keyword", word);
  }

  /** Match a keyword phrase (case already normalized by the lexer). */
  private atKwSeq(...words: string[]): boolean {
    return words.every((w, k) => {
      const t = this.peek(k);
      return t.kind === "Keyword" && t.text === w;
    });
  }

  private expect(kind: Token["kind"], what: string): Token {
    if (!this.at(kind)) throw new CompileError(`expected ${what}`, this.peek().pos);
    return this.next();
  }

  private expectKw(word: string): Token {
    if (!this.atKw(word)) {
      const t = this.peek();
      const hint =
        t.kind === "Keyword" || t.kind === "Ident" ? suggestWord(t.text, KEYWORDS) : undefined;
      throw new CompileError(
        `expected '${word}'${hint && hint !== word ? ` - did you mean '${hint}'?` : ""}`,
        t.pos,
      );
    }
    return this.next();
  }

  private skipNewlines(): void {
    while (this.at("NL")) this.next();
  }

  private expectLineEnd(): void {
    if (this.at("NL")) {
      this.next();
      return;
    }
    if (this.at("Punct", ";")) {
      this.next();
      this.skipNewlines();
      return;
    }
    if (this.at("EOF")) return;
    throw new CompileError("expected end of line", this.peek().pos);
  }

  // -- program --------------------------------------------------------------

  parseProgram(): Program {
    log.trace("parsing program");
    const globals: Program["globals"] = [];
    const handlers: Program["handlers"] = [];
    let implicitMain: Stmt[] | null = null;

    this.skipNewlines();
    while (!this.at("EOF")) {
      if (this.atKw("on")) {
        handlers.push(this.parseHandler());
      } else if (this.atKw("global")) {
        globals.push(this.parseGlobal());
      } else {
        if (implicitMain === null) implicitMain = [];
        implicitMain.push(this.parseStmt());
      }
      this.skipNewlines();
    }

    if (implicitMain) {
      const existing = handlers.findIndex((h) => h.isMain);
      if (existing >= 0) {
        throw new CompileError(
          "top-level statements conflict with an explicit 'on main' handler",
          handlers[existing]!.pos,
        );
      }
      handlers.push({
        name: "main",
        params: [],
        body: implicitMain,
        isMain: true,
        pos: implicitMain[0]!.pos,
      });
    }

    log.trace(`parsed ${handlers.length} handlers, ${globals.length} globals`);
    return { globals, handlers };
  }

  private parseHandler(): Program["handlers"][number] {
    const kw = this.expectKw("on");
    const nameTok = this.expect("Ident", "handler name");
    const params: Param[] = [];
    if (this.at("Ident") || this.at("Keyword")) {
      // parameter list: `a as real, b` — parameters are identifiers possibly
      // followed by `as T`, comma separated, terminated by `returns`/EOL.
      do {
        const pTok = this.expect("Ident", "parameter name");
        let pType: EscType | undefined;
        if (this.atKw("as")) {
          this.next();
          pType = this.parseType();
        }
        params.push({ name: pTok.text, ...(pType ? { type: pType } : {}), pos: pTok.pos });
        if (this.at("Punct", ",")) {
          this.next();
          continue;
        }
        break;
      } while (true);
    }
    let returns: EscType | undefined;
    if (this.atKw("returns")) {
      this.next();
      returns = this.parseType();
    }
    this.expectLineEnd();

    const body = this.parseStmtBlock(new Set(["end"]));
    // `end` or `end handlerName` (the echoed name must match)
    this.expectKw("end");
    if (this.at("Ident")) {
      const endTok = this.next();
      if (endTok.text !== nameTok.text) {
        throw new CompileError(
          `end '${endTok.text}' does not match handler '${nameTok.text}'`,
          endTok.pos,
        );
      }
    }
    return {
      name: nameTok.text,
      params,
      ...(returns ? { returns } : {}),
      body,
      isMain: nameTok.text === "main",
      pos: kw.pos,
    };
  }

  private parseGlobal(): Program["globals"][number] {
    const kw = this.expectKw("global");
    const nameTok = this.expect("Ident", "global name");
    let type: EscType | undefined;
    let init: Expr | undefined;
    if (this.atKw("as")) {
      this.next();
      type = this.parseType();
    }
    if (this.at("Punct", "=")) {
      this.next();
      init = this.parseExpr();
    }
    this.expectLineEnd();
    return {
      name: nameTok.text,
      ...(type ? { type } : {}),
      ...(init ? { init } : {}),
      pos: kw.pos,
    };
  }

  // -- types ----------------------------------------------------------------

  private parseType(): EscType {
    if (this.atKw("list")) {
      this.next();
      this.expectKw("of");
      return typeHelpers.list(this.parseType());
    }
    if (this.atKw("dictionary")) {
      this.next();
      this.expectKw("of");
      const key = this.parseType();
      this.expectKw("to");
      const value = this.parseType();
      return typeHelpers.dictionary(key, value);
    }
    if (this.atKw("optional")) {
      this.next();
      this.expectKw("of");
      return typeHelpers.optional(this.parseType());
    }
    if (this.atKw("record")) {
      this.next();
      this.expectKw("with");
      this.expect("Punct", "'('");
      const fields: RecordField[] = [];
      do {
        const fName = this.expect("Ident", "field name");
        this.expectKw("as");
        const fType = this.parseType();
        fields.push({ name: fName.text, type: fType });
        if (this.at("Punct", ",")) {
          this.next();
          continue;
        }
        break;
      } while (true);
      this.expect("Punct", "')'");
      return typeHelpers.record(fields);
    }
    const t = this.expect("Keyword", "type name");
    switch (t.text) {
      case "integer":
        return typeHelpers.integer();
      case "real":
        return typeHelpers.real();
      case "boolean":
        return typeHelpers.boolean();
      case "string":
        return typeHelpers.string();
      case "missing":
        return typeHelpers.missing();
      default:
        throw new CompileError(`'${t.text}' is not a type name`, t.pos);
    }
  }

  // -- statements -----------------------------------------------------------

  /** Parse statements until one of the terminator keywords starts a line. */
  private parseStmtBlock(terminators: Set<string>): Stmt[] {
    const body: Stmt[] = [];
    this.skipNewlines();
    while (!this.at("EOF") && !terminators.has(this.peek().text)) {
      body.push(this.parseStmt());
      this.expectLineEnd();
      this.skipNewlines();
    }
    return body;
  }

  private parseStmt(): Stmt {
    const t = this.peek();

    // A bare identifier followed by a literal can never start a valid
    // statement - almost always a misspelled keyword (`repaet 3 times`).
    if (
      t.kind === "Ident" &&
      (this.peek(1).kind === "IntLit" ||
        this.peek(1).kind === "RealLit" ||
        this.peek(1).kind === "StrLit")
    ) {
      const hint = suggestWord(t.text, KEYWORDS);
      throw new CompileError(
        `unknown word '${t.text}'${hint ? ` - did you mean '${hint}'?` : ""}`,
        t.pos,
      );
    }

    if (this.atKw("put")) return this.parsePut();
    if (this.atKw("add") || this.atKw("subtract") || this.atKw("multiply") || this.atKw("divide")) {
      return this.parseArithCmd();
    }
    if (this.atKw("if")) return this.parseIf();
    if (this.atKw("repeat")) return this.parseRepeat();
    if (this.atKw("local")) return this.parseLocal();
    if (this.atKw("global")) return this.parseGlobalUse();
    if (this.atKw("return")) {
      this.next();
      if (this.at("NL") || this.at("EOF") || this.at("Punct", ";")) {
        return { kind: "Return", pos: t.pos };
      }
      return { kind: "Return", value: this.parseExpr(), pos: t.pos };
    }
    if (this.atKw("exit")) {
      this.next();
      if (this.atKw("repeat")) {
        this.next();
        return { kind: "ExitRepeat", pos: t.pos };
      }
      this.next(); // exit <handlerName>
      return { kind: "ExitHandler", pos: t.pos };
    }
    if (this.atKw("next")) {
      this.next();
      this.expectKw("repeat");
      return { kind: "NextRepeat", pos: t.pos };
    }
    if (this.atKw("answer")) {
      this.next();
      return { kind: "Answer", value: this.parseExpr(), pos: t.pos };
    }

    // assignment sugar: Ident/Member/Index followed by a single `=`.
    // Pre-parse the postfix chain so `d["k"] = v` and `obj.field = v` work,
    // then either finish the assignment or continue the expression.
    if (t.kind === "Ident") {
      let first = this.parsePostfixExpr();
      if (this.at("Punct", "=")) {
        this.next(); // consume `=`
        if (first.kind !== "Ident" && first.kind !== "Index" && first.kind !== "Member") {
          throw new CompileError("this expression cannot be assigned to", first.pos);
        }
        const value = this.parseExpr();
        return { kind: "Assign", target: first, value, pos: t.pos };
      }
      // postfix `as T` casts (normally consumed inside parseCoerce)
      while (this.atKw("as")) {
        const asTok = this.next();
        first = { kind: "Coerce", expr: first, to: this.parseType(), pos: asTok.pos };
      }
      return { kind: "ExprStmt", expr: this.parseBinary(PREC.ifExpr, first), pos: t.pos };
    }

    // otherwise: expression statement (e.g. a handler call)
    return { kind: "ExprStmt", expr: this.parseExpr(), pos: t.pos };
  }

  private parseAssignTarget(): AssignTarget {
    const e = this.parsePostfixExpr();
    if (e.kind !== "Ident" && e.kind !== "Index" && e.kind !== "Member") {
      throw new CompileError("this expression cannot be assigned to", e.pos);
    }
    return e;
  }

  private parsePut(): Stmt {
    const kw = this.expectKw("put");
    const value = this.parseExpr();
    let mode: "into" | "after" | "before";
    if (this.atKw("into") || this.atKw("after") || this.atKw("before")) {
      mode = this.next().text as "into" | "after" | "before";
    } else {
      throw new CompileError("expected 'into', 'after', or 'before'", this.peek().pos);
    }
    const target = this.parseAssignTarget();
    return { kind: "Put", value, target, mode, pos: kw.pos };
  }

  private parseArithCmd(): Stmt {
    const kw = this.next(); // add | subtract | multiply | divide
    if (kw.text === "multiply" || kw.text === "divide") {
      // forms: `multiply TARGET by VALUE`, `divide TARGET by VALUE`
      const target = this.parseAssignTarget();
      this.expectKw("by");
      const value = this.parseExpr();
      return { kind: "Arith", op: kw.text as "multiply" | "divide", value, target, pos: kw.pos };
    }
    // forms: `add VALUE to TARGET`, `subtract VALUE from TARGET`
    const value = this.parseExpr();
    if (kw.text === "add") this.expectKw("to");
    else this.expectKw("from");
    const target = this.parseAssignTarget();
    return { kind: "Arith", op: kw.text as "add" | "subtract", value, target, pos: kw.pos };
  }

  private parseIf(): Stmt {
    const kw = this.expectKw("if");
    const cond = this.parseExpr();
    if (this.atKw("then") && this.peek(1).kind !== "NL" && this.peek(1).kind !== "EOF") {
      // one-line form: if c then stmt
      this.next();
      const then = [this.parseStmt()];
      return { kind: "If", cond, then, elseIfs: [], elseBody: [], pos: kw.pos };
    }
    if (this.atKw("then")) {
      // trailing `then` opens a block: `if c then` NL body `end if`
      this.next();
    }
    this.expectLineEnd();
    const then = this.parseStmtBlock(new Set(["else", "end"]));
    const elseIfs: { cond: Expr; body: Stmt[] }[] = [];
    let elseBody: Stmt[] = [];
    while (this.atKw("else")) {
      this.next();
      if (this.atKw("if")) {
        this.next();
        const c2 = this.parseExpr();
        if (this.atKw("then")) {
          // trailing `then` on an else-if also opens a block
          const n1 = this.peek(1);
          if (n1.kind === "NL" || n1.kind === "EOF") this.next();
        }
        this.expectLineEnd();
        elseIfs.push({ cond: c2, body: this.parseStmtBlock(new Set(["else", "end"])) });
        continue;
      }
      this.expectLineEnd();
      elseBody = this.parseStmtBlock(new Set(["end"]));
      break;
    }
    this.expectKw("end");
    this.expectKw("if");
    return { kind: "If", cond, then, elseIfs, elseBody, pos: kw.pos };
  }

  private parseRepeat(): Stmt {
    const kw = this.expectKw("repeat");
    const body = (): Stmt[] => {
      this.expectLineEnd();
      const stmts = this.parseStmtBlock(new Set(["end"]));
      this.expectKw("end");
      this.expectKw("repeat");
      return stmts;
    };

    if (this.atKw("with")) {
      this.next();
      const varTok = this.expect("Ident", "loop variable");
      if (this.atKw("in")) {
        // form: repeat with x in <list>
        this.next();
        const list = this.parseExpr();
        return { kind: "RepeatIn", varName: varTok.text, list, body: body(), pos: kw.pos };
      }
      // form: repeat with i = <from> to <to> [by <step>]
      this.expect("Punct", "'='");
      const first = this.parseExpr();
      this.expectKw("to");
      const to = this.parseExpr();
      let step: Expr | undefined;
      if (this.atKw("by")) {
        this.next();
        step = this.parseExpr();
      }
      return {
        kind: "RepeatRange",
        varName: varTok.text,
        from: first,
        to,
        ...(step ? { step } : {}),
        body: body(),
        pos: kw.pos,
      };
    }

    if (this.atKw("while")) {
      this.next();
      const cond = this.parseExpr();
      return { kind: "RepeatWhile", cond, body: body(), pos: kw.pos };
    }
    if (this.atKw("until")) {
      this.next();
      const cond = this.parseExpr();
      return { kind: "RepeatUntil", cond, body: body(), pos: kw.pos };
    }
    if (this.atKw("forever")) {
      this.next();
      return { kind: "RepeatForever", body: body(), pos: kw.pos };
    }

    // repeat n times
    const count = this.parseExpr();
    this.expectKw("times");
    return { kind: "RepeatTimes", count, body: body(), pos: kw.pos };
  }

  private parseLocal(): Stmt {
    const kw = this.expectKw("local");
    const nameTok = this.expect("Ident", "local name");
    let type: EscType | undefined;
    let init: Expr | undefined;
    if (this.atKw("as")) {
      this.next();
      type = this.parseType();
    }
    if (this.at("Punct", "=")) {
      this.next();
      init = this.parseExpr();
    }
    return {
      kind: "LocalDecl",
      name: nameTok.text,
      ...(type ? { type } : {}),
      ...(init ? { init } : {}),
      pos: kw.pos,
    };
  }

  private parseGlobalUse(): Stmt {
    const kw = this.expectKw("global");
    const names: string[] = [this.expect("Ident", "global name").text];
    while (this.at("Punct", ",")) {
      this.next();
      names.push(this.expect("Ident", "global name").text);
    }
    return { kind: "GlobalUse", names, pos: kw.pos };
  }

  // -- expressions (Pratt) ----------------------------------------------------

  parseExpr(): Expr {
    return this.parseBinary(PREC.ifExpr);
  }

  private parseBinary(minPrec: number, initial?: Expr): Expr {
    let left = initial ?? this.parseUnary();

    for (;;) {
      const { op, prec, kind } = this.peekBinaryOp();
      if (op === null || prec < minPrec) break;
      this.consumeBinaryOp(kind);

      if (op === "pow") {
        // right-associative
        const right = this.parseBinary(prec);
        left = { kind: "Binary", op: "pow", left, right, pos: left.pos };
        continue;
      }
      const right = this.parseBinary(prec + 1);
      left = { kind: "Binary", op, left, right, pos: left.pos };
    }
    return left;
  }

  /**
   * Detect the next infix operator (symbolic or word sequence) without
   * consuming it. Returns its canonical op, precedence, and token count.
   */
  private peekBinaryOp(): {
    op: BinaryOp | "pow" | null;
    prec: number;
    kind: "kw" | "punct";
  } {
    const t = this.peek();

    // multi-word operators first (longest match)
    if (this.atKwSeq("is", "greater", "than", "or", "equal", "to"))
      return { op: ">=", prec: PREC.compare, kind: "kw" };
    if (this.atKwSeq("is", "less", "than", "or", "equal", "to"))
      return { op: "<=", prec: PREC.compare, kind: "kw" };
    if (this.atKwSeq("is", "greater", "than")) return { op: ">", prec: PREC.compare, kind: "kw" };
    if (this.atKwSeq("is", "less", "than")) return { op: "<", prec: PREC.compare, kind: "kw" };
    if (this.atKwSeq("is", "not")) return { op: "!=", prec: PREC.equality, kind: "kw" };
    if (this.atKwSeq("to", "the", "power", "of")) return { op: "pow", prec: PREC.pow, kind: "kw" };
    if (this.atKwSeq("starts", "with")) return { op: "startsWith", prec: PREC.compare, kind: "kw" };
    if (this.atKwSeq("ends", "with")) return { op: "endsWith", prec: PREC.compare, kind: "kw" };
    if (this.atKwSeq("or", "else")) return { op: "coalesce", prec: PREC.or, kind: "kw" };

    const single: Record<string, { op: BinaryOp | "pow" | null; prec: number }> = {
      is: { op: "==", prec: PREC.equality },
      equals: { op: "==", prec: PREC.equality },
      contains: { op: "contains", prec: PREC.compare },
      and: { op: "and", prec: PREC.and },
      or: { op: "or", prec: PREC.or },
      mod: { op: "mod", prec: PREC.mul },
      div: { op: "intdiv", prec: PREC.mul },
      band: { op: "band", prec: PREC.bit },
      bor: { op: "bor", prec: PREC.bit },
      bxor: { op: "bxor", prec: PREC.bit },
    };
    if (t.kind === "Keyword") {
      if (t.text === "at") {
        const n1 = this.peek(1);
        if (n1.kind === "Keyword" && n1.text === "least")
          return { op: ">=", prec: PREC.compare, kind: "kw" };
        if (n1.kind === "Keyword" && n1.text === "most")
          return { op: "<=", prec: PREC.compare, kind: "kw" };
        return { op: null, prec: 0, kind: "kw" };
      }
      const found = single[t.text];
      if (found && found.op !== null) return { op: found.op, prec: found.prec, kind: "kw" };
      return { op: null, prec: 0, kind: "kw" };
    }

    if (t.kind === "Punct") {
      const punctOps: Record<string, { op: BinaryOp; prec: number }> = {
        "+": { op: "+", prec: PREC.add },
        "-": { op: "-", prec: PREC.add },
        "*": { op: "*", prec: PREC.mul },
        "/": { op: "realdiv", prec: PREC.mul },
        "%": { op: "mod", prec: PREC.mul },
        "^": { op: "pow", prec: PREC.pow },
        "&": { op: "concat", prec: PREC.add },
        "|": { op: "bor", prec: PREC.bit },
        "<<": { op: "shl", prec: PREC.shift },
        ">>": { op: "shr", prec: PREC.shift },
        "==": { op: "==", prec: PREC.equality },
        "!=": { op: "!=", prec: PREC.equality },
        "<": { op: "<", prec: PREC.compare },
        ">": { op: ">", prec: PREC.compare },
        "<=": { op: "<=", prec: PREC.compare },
        ">=": { op: ">=", prec: PREC.compare },
      };
      const found = punctOps[t.text];
      if (found) return { op: found.op, prec: found.prec, kind: "punct" };
    }
    return { op: null, prec: 0, kind: "kw" };
  }

  /** Consume the operator tokens matched by peekBinaryOp. */
  private consumeBinaryOp(kind: "kw" | "punct"): void {
    if (kind === "punct") {
      this.next();
      return;
    }
    if (this.atKwSeq("is", "greater", "than", "or", "equal", "to")) {
      for (let k = 0; k < 6; k++) this.next();
      return;
    }
    if (this.atKwSeq("is", "less", "than", "or", "equal", "to")) {
      for (let k = 0; k < 6; k++) this.next();
      return;
    }
    if (this.atKwSeq("is", "greater", "than") || this.atKwSeq("is", "less", "than")) {
      for (let k = 0; k < 3; k++) this.next();
      return;
    }
    if (this.atKwSeq("is", "not")) {
      this.next();
      this.next();
      return;
    }
    if (this.atKwSeq("to", "the", "power", "of")) {
      for (let k = 0; k < 4; k++) this.next();
      return;
    }
    if (
      this.atKwSeq("starts", "with") ||
      this.atKwSeq("ends", "with") ||
      this.atKwSeq("or", "else")
    ) {
      this.next();
      this.next();
      return;
    }
    this.next();
  }

  private parseUnary(): Expr {
    const t = this.peek();
    if (this.at("Punct", "-")) {
      this.next();
      return { kind: "Unary", op: "neg", operand: this.parseUnary(), pos: t.pos };
    }
    if (this.atKw("not")) {
      this.next();
      return { kind: "Unary", op: "not", operand: this.parseUnary(), pos: t.pos };
    }
    if (this.atKw("bnot")) {
      this.next();
      return { kind: "Unary", op: "bnot", operand: this.parseUnary(), pos: t.pos };
    }
    return this.parseCoerce();
  }

  /** Parse postfix `as T` casts, then primaries with postfix chains. */
  private parseCoerce(): Expr {
    let e = this.parsePostfixExpr();
    while (this.atKw("as")) {
      const t = this.next();
      const to = this.parseType();
      e = { kind: "Coerce", expr: e, to, pos: t.pos };
    }
    return e;
  }

  private parsePostfixExpr(): Expr {
    let e = this.parsePrimary();
    for (;;) {
      if (this.at("Punct", "[")) {
        this.next();
        const index = this.parseExpr();
        this.expect("Punct", "']'");
        e = { kind: "Index", base: e, index, pos: e.pos };
        continue;
      }
      if (this.at("Punct", ".")) {
        this.next();
        const nameTok = this.expect("Ident", "field name after '.'");
        e = { kind: "Member", obj: e, name: nameTok.text, pos: e.pos };
        continue;
      }
      break;
    }
    return e;
  }

  private parsePrimary(): Expr {
    const t = this.peek();

    switch (t.kind) {
      case "IntLit":
        this.next();
        return { kind: "IntLit", value: BigInt(t.text), pos: t.pos };
      case "RealLit":
        this.next();
        return { kind: "RealLit", value: Number(t.text), pos: t.pos };
      case "StrLit":
        this.next();
        return { kind: "StrLit", value: t.text, pos: t.pos };
      case "Ident":
        this.next();
        if (this.at("Punct", "(")) {
          this.next();
          const args: Expr[] = [];
          if (!this.at("Punct", ")")) {
            do {
              args.push(this.parseExpr());
              if (this.at("Punct", ",")) {
                this.next();
                continue;
              }
              break;
            } while (true);
          }
          this.expect("Punct", "')'");
          return { kind: "Call", name: t.text, args, pos: t.pos };
        }
        // word-call form: name with (args...)
        if (this.atKw("with") && this.peek(1).kind === "Punct" && this.peek(1).text === "(") {
          this.next();
          this.next();
          const args: Expr[] = [];
          if (!this.at("Punct", ")")) {
            do {
              args.push(this.parseExpr());
              if (this.at("Punct", ",")) {
                this.next();
                continue;
              }
              break;
            } while (true);
          }
          this.expect("Punct", "')'");
          return { kind: "Call", name: t.text, args, pos: t.pos };
        }
        return { kind: "Ident", name: t.text, pos: t.pos };
      case "Keyword": {
        switch (t.text) {
          case "true":
            this.next();
            return { kind: "BoolLit", value: true, pos: t.pos };
          case "false":
            this.next();
            return { kind: "BoolLit", value: false, pos: t.pos };
          case "missing":
            this.next();
            return { kind: "MissingLit", pos: t.pos };
          case "ask":
            this.next();
            return { kind: "AskExpr", prompt: this.parseExpr(), pos: t.pos };
          case "if": {
            // primary conditional expression: if C then A else B
            this.next();
            const cond = this.parseExpr();
            this.expectKw("then");
            const thenE = this.parseExpr();
            this.expectKw("else");
            const elseE = this.parseExpr();
            return { kind: "IfExpr", cond, then: thenE, else: elseE, pos: t.pos };
          }
          case "make": {
            // make record <field> <expr>, ...
            this.next();
            this.expectKw("record");
            const fields: { name: string; value: Expr }[] = [];
            do {
              const fName = this.expect("Ident", "field name");
              const value = this.parseExpr();
              fields.push({ name: fName.text, value });
              if (this.at("Punct", ",")) {
                this.next();
                continue;
              }
              break;
            } while (true);
            return { kind: "RecordLit", fields, pos: t.pos };
          }
          case "not":
            this.next();
            return { kind: "Unary", op: "not", operand: this.parseUnary(), pos: t.pos };
          default:
            throw new CompileError(`unexpected keyword '${t.text}' in expression`, t.pos);
        }
      }
      case "Punct":
        if (t.text === "(") {
          this.next();
          const inner = this.parseExpr();
          this.expect("Punct", "')'");
          return inner;
        }
        if (t.text === "[") {
          this.next();
          const items: Expr[] = [];
          if (!this.at("Punct", "]")) {
            do {
              items.push(this.parseExpr());
              if (this.at("Punct", ",")) {
                this.next();
                continue;
              }
              break;
            } while (true);
          }
          this.expect("Punct", "']'");
          return { kind: "ListLit", items, pos: t.pos };
        }
        if (t.text === "{") {
          // dict literal: { key: value, ... } (MATRIX-TYPES §5)
          this.next();
          const entries: { key: Expr; value: Expr }[] = [];
          if (!this.at("Punct", "}")) {
            do {
              const key = this.parseExpr();
              this.expect("Punct", "':'");
              const value = this.parseExpr();
              entries.push({ key, value });
              if (this.at("Punct", ",")) {
                this.next();
                continue;
              }
              break;
            } while (true);
          }
          this.expect("Punct", "'}'");
          return { kind: "DictLit", entries, pos: t.pos };
        }
        throw new CompileError(`unexpected '${t.text}'`, t.pos);
      case "NL":
        throw new CompileError("expression ends unexpectedly", t.pos);
      case "EOF":
        throw new CompileError("unexpected end of input", t.pos);
    }
  }
}

/** Convenience: parse a full source string into a Program. */
export function parseProgram(src: string): Program {
  return new Parser(src).parseProgram();
}
