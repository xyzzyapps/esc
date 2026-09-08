/**
 * Haskell backend (tier 3).
 *
 * Strategy (per MATRIX-FUNCTIONS §3 n.2, MATRIX-LOOPS §4):
 *  - handler bodies become IO do-blocks; every variable is an IORef
 *    (`readIORef x` is injected for variable reads via the ident hook)
 *  - `if`/`while` conditions are pre-bound: each variable read in a
 *    condition is hoisted into `escTn <- readIORef x` do-statements
 *  - loops: forM_/replicateM_/forever; while via a recursive let-loop
 *  - exit/next repeat lower to ExceptT markers (Left 2 = break,
 *    Left 1 = continue) with runExceptT wrappers, only when present
 *  - ask/answer: esc_ask shim; Print via polymorphic `print`
 */
import type { BinaryOp, EscType, Expr, Program, Stmt } from "../../ir/nodes.js";
import { typeName } from "../../ir/nodes.js";
import { BaseEmitter } from "../base/expr.js";
import { CodeWriter } from "../base/writer.js";
import type { EmitOptions, EmittedFile } from "../emitter.js";

export class HaskellEmitter extends BaseEmitter {
  readonly target = "haskell" as const;
  readonly extension = "hs";
  readonly needsTypes = false;

  private imports = new Set<string>();
  private plainVars = new Set<string>(); // loop variables are plain bindings
  private typeEnv = new Map<string, EscType>(); // declared types for dict/list reads
  private rawMode = false;
  private letLoopCount = 0;

  constructor() {
    super();
    this.setOp("intdiv", { prec: 70, form: { kind: "infix", token: "`quot`", space: true } });
    this.setOp("mod", { prec: 70, form: { kind: "infix", token: "`rem`", space: true } });
    this.setOp("pow", { prec: 80, right: true, form: { kind: "infix", token: "**", space: true } });
    this.setOp("concat", { prec: 60, form: { kind: "infix", token: "<>", space: true } });
    this.setOp("contains", { prec: 40, form: { kind: "call", name: "isInfixOf", swap: true } });
    this.setOp("startsWith", { prec: 40, form: { kind: "call", name: "isPrefixOf", swap: true } });
    this.setOp("endsWith", { prec: 40, form: { kind: "call", name: "isSuffixOf", swap: true } });
    this.setOp("band", { prec: 25, form: { kind: "infix", token: ".&.", space: true } });
    this.setOp("bor", { prec: 25, form: { kind: "infix", token: ".|.", space: true } });
    this.setOp("bxor", { prec: 25, form: { kind: "infix", token: "`xor`", space: true } });
    this.setOp("shl", { prec: 55, form: { kind: "infix", token: "`shiftL`", space: true } });
    this.setOp("shr", { prec: 55, form: { kind: "infix", token: "`shiftR`", space: true } });
    this.setOp("==", { prec: 30, form: { kind: "infix", token: "==", space: true } });
    this.setOp("!=", { prec: 30, form: { kind: "infix", token: "/=", space: true } });
    this.setOp("and", { prec: 20, form: { kind: "infix", token: "&&", space: true } });
    this.setOp("or", { prec: 15, form: { kind: "infix", token: "||", space: true } });
    this.setOp("coalesce", { prec: 15, form: { kind: "call", name: "fromMaybe", swap: true } });
    this.setUnary("neg", { prec: 90, form: { kind: "call", name: "negate" } });
    this.setUnary("not", { prec: 90, form: { kind: "prefix", token: "not", space: true } });
    this.setUnary("bnot", { prec: 90, form: { kind: "call", name: "complement" } });
  }

  protected override ident(name: string): string {
    if (this.rawMode || this.plainVars.has(name)) return name;
    return `readIORef ${name}`;
  }

  protected override realLiteral(v: number): string {
    return Number.isInteger(v) ? `${v}.0` : String(v);
  }

  protected override missingLiteral(): string {
    return this.fail("missing literal is not wired for haskell v1", { line: 0, column: 0 });
  }

  protected override listLiteral(items: Expr[]): string {
    return `[${items.map((i) => this.emitExpr(i)).join(", ")}]`;
  }

  protected override dictLiteral(entries: { key: Expr; value: Expr }[]): string {
    // Data.Map (MATRIX-TYPES §5); qualified import added at render time
    this.imports.add("map");
    const pairs = entries.map((en) => `(${this.emitExpr(en.key)}, ${this.emitExpr(en.value)})`);
    return `Map.fromList [${pairs.join(", ")}]`;
  }

  protected override indexRead(e: Expr & { kind: "Index" }): string {
    if (e.base.kind === "Ident") {
      const t = this.typeEnv.get(e.base.name);
      if (t?.kind === "dictionary") {
        this.imports.add("map");
        const zero = t.value.kind === "scalar" && t.value.name === "string" ? '""' : "0";
        return `Map.findWithDefault (${zero}) (${this.emitExpr(e.index)}) (${this.emitExpr(e.base, 0)})`;
      }
      if (t?.kind === "list") {
        return `(${this.emitExpr(e.base, 0)} !! (${this.emitExpr(e.index)}))`;
      }
    }
    return this.indexForm(this.emitExpr(e.base, 0), this.emitExpr(e.index));
  }

  protected override emitBinaryOpCustom(op: BinaryOp, left: Expr, right: Expr): string | null {
    if (op === "realdiv") {
      return `fromIntegral (${this.emitExpr(left, 0)}) / fromIntegral (${this.emitExpr(right, 0)})`;
    }
    return null;
  }

  protected override emitIfExpr(e: Expr & { kind: "IfExpr" }): string {
    if (containsNonTempIdent(e.cond)) {
      return this.fail(
        "unhoisted variable read in expression-position conditional (statement values are hoisted automatically)",
        e.pos,
      );
    }
    return `if ${this.emitExpr(e.cond)} then ${this.emitExpr(e.then)} else ${this.emitExpr(e.else)}`;
  }

  protected override emitCoerce(e: Expr & { kind: "Coerce" }): string {
    const inner = this.emitExpr(e.expr, 0);
    if (e.to.kind === "scalar") {
      switch (e.to.name) {
        case "integer":
          return `truncate (${inner})`;
        case "real":
          return `realToFrac (${inner})`;
        case "string":
          return `show (${inner})`;
        case "boolean":
          return `(${inner}) /= 0`;
        default:
          break;
      }
    }
    return this.fail(`coercion to ${typeName(e.to)} not supported for haskell`, e.pos);
  }

  protected override emitAsk(prompt: Expr): string {
    this.imports.add("ask");
    return `esc_ask (${this.emitExpr(prompt, 0)})`;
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
            return "()";
        }
        break;
      case "list":
        return "[]";
      case "dictionary":
        return "Data.Map.empty";
      case "optional":
        return "Nothing";
      case "record":
        this.fail("records not yet wired for haskell", { line: 0, column: 0 });
    }
  }

  protected override typeRender(t: EscType): string {
    switch (t.kind) {
      case "scalar":
        switch (t.name) {
          case "integer":
            return "Integer";
          case "real":
            return "Double";
          case "boolean":
            return "Bool";
          case "string":
            return "String";
          case "missing":
            return "()";
        }
        break;
      case "list":
        return `[${this.typeRender(t.of)}]`;
      case "dictionary":
        return `Data.Map.Map ${this.typeRender(t.key)} ${this.typeRender(t.value)}`;
      case "optional":
        return `Maybe ${this.typeRender(t.of)}`;
      case "record":
        return this.fail("record types not yet wired for haskell", { line: 0, column: 0 });
    }
  }

  // -- read hoisting -----------------------------------------------------------

  /** Replace variable reads with fresh temps; return do-bindings + rewritten expr. */
  private hoistReads(e: Expr): { binds: string[]; expr: Expr } {
    const binds: string[] = [];
    const walk = (x: Expr): Expr => {
      if (x.kind === "Ident" && !this.plainVars.has(x.name)) {
        const temp = this.freshTemp("T");
        binds.push(`${temp} <- readIORef ${x.name}`);
        // carry the declared type so dict/list reads resolve on the temp
        const t = this.typeEnv.get(x.name);
        if (t) this.typeEnv.set(temp, t);
        return { kind: "Ident", name: temp, pos: x.pos };
      }
      if (x.kind === "Binary") return { ...x, left: walk(x.left), right: walk(x.right) };
      if (x.kind === "Unary") return { ...x, operand: walk(x.operand) };
      if (x.kind === "Call") return { ...x, args: x.args.map(walk) };
      if (x.kind === "Index") return { ...x, base: walk(x.base), index: walk(x.index) };
      if (x.kind === "IfExpr")
        return { ...x, cond: walk(x.cond), then: walk(x.then), else: walk(x.else) };
      return x;
    };
    return { binds, expr: walk(e) };
  }

  private emitExprRaw(e: Expr): string {
    this.rawMode = true;
    const out = this.emitExpr(e, 0);
    this.rawMode = false;
    return out;
  }

  /** Emit condition binds + condition text into a do block. */
  private emitCondBinds(cond: Expr, w: CodeWriter): string {
    const { binds, expr } = this.hoistReads(cond);
    for (const b of binds) w.line(b);
    return this.emitExprRaw(expr);
  }

  private hasControlFlow(body: Stmt[]): boolean {
    return (
      body.some((s) => s.kind === "ExitRepeat" || s.kind === "NextRepeat") ||
      body.some((s) => {
        if (s.kind === "If")
          return (
            this.hasControlFlow(s.then) ||
            this.hasControlFlow(s.elseBody) ||
            s.elseIfs.some((e) => this.hasControlFlow(e.body))
          );
        if (
          s.kind === "RepeatRange" ||
          s.kind === "RepeatWhile" ||
          s.kind === "RepeatUntil" ||
          s.kind === "RepeatForever" ||
          s.kind === "RepeatIn" ||
          s.kind === "RepeatTimes"
        )
          return this.hasControlFlow(s.body);
        return false;
      })
    );
  }

  // -- statements ---------------------------------------------------------------

  protected emitStmt(s: Stmt, w: CodeWriter): void {
    switch (s.kind) {
      case "Put":
      case "Assign":
      case "Arith":
        this.emitAssignLike(s, w);
        break;
      case "If":
        this.emitIf(s, w);
        break;
      case "RepeatRange":
      case "RepeatIn":
      case "RepeatTimes":
        this.emitIterableLoop(s, w);
        break;
      case "RepeatWhile":
        this.emitWhile(s, w);
        break;
      case "RepeatForever":
        this.emitForever(s, w);
        break;
      case "ExitRepeat":
        w.line("throwE 2");
        break;
      case "NextRepeat":
        w.line("throwE 1");
        break;
      case "LocalDecl": {
        if (s.type) this.typeEnv.set(s.name, s.type);
        const init = s.init
          ? this.emitHoisted(s.init, w)
          : this.zeroValue(s.type ?? { kind: "scalar", name: "missing" });
        w.line(`${s.name} <- newIORef (${init})`);
        break;
      }
      case "GlobalUse":
        break;
      case "Return":
        if (s.value) w.line(`pure (${this.emitExpr(s.value, 0)})`);
        else w.line("pure ()");
        break;
      case "ExitHandler":
        w.line("pure ()");
        break;
      case "Answer":
        w.line(`print (${this.emitHoisted(s.value, w)})`);
        break;
      case "ExprStmt":
        w.line(this.emitHoisted(s.expr, w));
        break;
    }
  }

  private emitAssignLike(s: Stmt, w: CodeWriter): void {
    if (s.kind === "Put") {
      if (s.target.kind !== "Ident")
        this.fail("only simple variable targets are wired for haskell put", s.pos);
      const target = s.target.name;
      const v = this.emitHoisted(s.value, w);
      if (s.mode === "into") w.line(`writeIORef ${target} (${v})`);
      else if (s.mode === "after") w.line(`modifyIORef' ${target} (<> (${v}))`);
      else w.line(`modifyIORef' ${target} ((${v}) <>)`);
      return;
    }
    if (s.kind === "Assign") {
      if (s.target.kind !== "Ident")
        this.fail("only simple variable targets are wired for haskell assign", s.pos);
      const v = this.emitHoisted(s.value, w);
      w.line(`writeIORef ${s.target.name} (${v})`);
      return;
    }
    if (s.kind === "Arith") {
      if (s.target.kind !== "Ident")
        this.fail("only simple variable targets are wired for haskell arithmetic commands", s.pos);
      const target = s.target.name;
      const v = this.emitHoisted(s.value, w);
      const opf =
        s.op === "add"
          ? "+ "
          : s.op === "subtract"
            ? "subtract "
            : s.op === "multiply"
              ? "* "
              : null;
      if (opf) w.line(`modifyIORef' ${target} (${opf}${v})`);
      else w.line(`modifyIORef' ${target} (/ ${v})`);
      return;
    }
    this.fail("not an assignment statement", s.pos);
  }

  /** Hoist all variable reads in an expression into do-bindings; the
   * remaining expression is pure (safe for if-expressions in any position). */
  private emitHoisted(e: Expr, w: CodeWriter): string {
    const { binds, expr } = this.hoistReads(e);
    for (const b of binds) w.line(b);
    return this.emitExprRaw(expr);
  }

  private emitIf(s: Stmt & { kind: "If" }, w: CodeWriter): void {
    const cond = this.emitCondBinds(s.cond, w);
    w.open(`if ${cond}`);
    w.open("then do");
    this.emitBody(s.then, w);
    w.close();
    let first = true;
    for (const elif of s.elseIfs) {
      w.line(`else ${first ? "" : ""}if ${this.emitCondBinds(elif.cond, w)}`);
      first = false;
      w.open("then do");
      this.emitBody(elif.body, w);
      w.close();
    }
    if (s.elseBody.length > 0 || s.elseIfs.length > 0) {
      w.open("else do");
      if (s.elseBody.length > 0) this.emitBody(s.elseBody, w);
      else w.line("pure ()");
      w.close();
    } else {
      w.open("else do");
      w.line("pure ()");
      w.close();
    }
    w.close();
  }

  private emitIterableLoop(s: Stmt, w: CodeWriter): void {
    if (s.kind !== "RepeatRange" && s.kind !== "RepeatIn" && s.kind !== "RepeatTimes") {
      this.fail("not an iterable loop", s.pos);
    }
    const controlled = this.hasControlFlow(s.body);
    const iter =
      s.kind === "RepeatRange"
        ? s.step
          ? `[(${this.emitExpr(s.from, 0)}), (${this.emitExpr(s.from, 0)}) + (${this.emitExpr(s.step, 0)}) .. (${this.emitExpr(s.to, 0)})]`
          : `[(${this.emitExpr(s.from, 0)})..(${this.emitExpr(s.to, 0)})]`
        : s.kind === "RepeatIn"
          ? `(${this.emitExpr(s.list, 0)})`
          : `(${this.emitExpr(s.count, 0)})`;
    const varName = s.kind === "RepeatTimes" ? "_" : s.varName;
    const fn = s.kind === "RepeatTimes" ? "replicateM_" : "forM_";
    this.imports.add("monad");

    if (!controlled) {
      w.open(`${fn} ${iter} $ \\${varName} -> do`);
      this.withLoopVar(varName, () => this.emitBody(s.body, w));
      w.close();
      return;
    }
    this.imports.add("except");
    w.open(`void $ runExceptT $ ${fn} ${iter} $ \\${varName} -> do`);
    w.open("r <- runExceptT $ lift $ do");
    this.withLoopVar(varName, () => this.emitBody(s.body, w));
    w.close();
    w.line("case r of");
    w.line("  Left 1 -> pure ()");
    w.line("  Left 2 -> throwE ()");
    w.line("  Right () -> pure ()");
    w.close();
  }

  private withLoopVar(name: string, fn: () => void): void {
    this.plainVars.add(name);
    fn();
    this.plainVars.delete(name);
  }

  private emitWhile(s: Stmt & { kind: "RepeatWhile" }, w: CodeWriter): void {
    this.letLoopCount++;
    const loop = `escLoop${this.letLoopCount}`;
    this.imports.add("monad");
    const controlled = this.hasControlFlow(s.body);

    w.open(`let ${loop} = do`);
    const cond = this.emitCondBinds(s.cond, w);
    w.open(`if ${cond}`);
    w.open("then do");
    if (controlled) {
      this.imports.add("except");
      w.open("r <- runExceptT $ lift $ do");
      this.emitBody(s.body, w);
      w.close();
      w.line("case r of");
      w.line("  Left 1 -> ${loop}");
      w.line("  Left 2 -> pure ()");
      w.line("  Right () -> ${loop}");
    } else {
      this.emitBody(s.body, w);
      w.line(loop);
    }
    w.close();
    w.open("else do");
    w.line("pure ()");
    w.close();
    w.close(); // if
    w.close(); // let
    w.line(loop);
  }

  private emitForever(s: Stmt & { kind: "RepeatForever" }, w: CodeWriter): void {
    this.letLoopCount++;
    const loop = `escLoop${this.letLoopCount}`;
    const controlled = this.hasControlFlow(s.body);
    if (!controlled) {
      this.imports.add("monad");
      w.open("forever $ do");
      this.emitBody(s.body, w);
      w.close();
      return;
    }
    this.imports.add("except");
    w.open(`let ${loop} = do`);
    w.open("r <- runExceptT $ lift $ do");
    this.emitBody(s.body, w);
    w.close();
    w.line("case r of");
    w.line("  Left 1 -> ${loop}");
    w.line("  Left 2 -> pure ()");
    w.line("  Right () -> ${loop}");
    w.close(); // let
    w.line(loop);
  }

  // -- program -------------------------------------------------------------------

  emit(program: Program, options?: EmitOptions): EmittedFile[] {
    const w = new CodeWriter("  ");
    const main = program.handlers.find((h) => h.isMain);
    const others = program.handlers.filter((h) => !h.isMain);

    // globals: unsafePerformIO IORefs (MATRIX-FUNCTIONS §3 n.2)
    if (program.globals.length > 0) {
      this.imports.add("ioref");
      this.imports.add("unsafe");
      for (const g of program.globals) {
        const t = g.type ?? { kind: "scalar", name: "missing" };
        const init = g.init ? this.emitExpr(g.init, 0) : this.zeroValue(t);
        w.line(`{-# NOINLINE ${g.name} #-}`);
        w.line(`${g.name} :: IORef ${this.typeRender(t)}`);
        w.line(`${g.name} = unsafePerformIO (newIORef (${init}))`);
        w.blank();
      }
    }

    for (const h of others) {
      this.emitHandler(h, w);
      w.blank();
    }
    if (main) {
      // `main = do` must start at column 0 or GHC layout treats it as a
      // continuation of the signature line (MATRIX-CORE §3).
      w.line("main :: IO ()");
      w.open("main = do");
      this.emitBody(main.body, w);
      w.close();
    }

    let content = w.toString();
    const imports: string[] = ["import Data.IORef"];
    if (this.imports.has("monad"))
      imports.push("import Control.Monad (forM_, forever, replicateM_, void)");
    if (this.imports.has("except"))
      imports.push("import Control.Monad.Trans.Class (lift)", "import Control.Monad.Trans.Except");
    if (this.imports.has("map")) imports.push("import qualified Data.Map as Map");
    if (this.imports.has("unsafe")) imports.push("import System.IO.Unsafe (unsafePerformIO)");
    if (this.imports.has("ask")) {
      content += "\nesc_ask :: String -> IO String\nesc_ask p = do\n  putStr p\n  getLine\n";
    }
    content = `${imports.sort().join("\n")}\n\n${content}`;
    return [{ path: `${options?.baseName ?? "main"}.${this.extension}`, content }];
  }

  private emitHandler(h: Program["handlers"][number], w: CodeWriter): void {
    // full signature only when every param and the return are annotated
    const allTyped = h.params.every((p) => p.type);
    if (allTyped && h.returns) {
      const sig = h.params.map((p) => `IORef ${this.typeRender(p.type!)}`).join(" -> ");
      w.line(`${h.name} :: ${sig} -> IO ${this.typeRender(h.returns)}`);
    }
    const params = h.params.map((p) => p.name).join(" ");
    w.open(`${h.name} ${params} = do`);
    for (const p of h.params) w.line(`${p.name} <- newIORef ${p.name}`);
    this.emitBody(h.body, w);
    if (h.body.length === 0) w.line("pure ()");
    w.close();
  }
}

function containsNonTempIdent(e: Expr): boolean {
  switch (e.kind) {
    case "Ident":
      return !/^escT\d+$/.test(e.name);
    case "Binary":
      return containsNonTempIdent(e.left) || containsNonTempIdent(e.right);
    case "Unary":
      return containsNonTempIdent(e.operand);
    case "Call":
      return e.args.some(containsNonTempIdent);
    case "Index":
      return containsNonTempIdent(e.base) || containsNonTempIdent(e.index);
    case "IfExpr":
      return (
        containsNonTempIdent(e.cond) || containsNonTempIdent(e.then) || containsNonTempIdent(e.else)
      );
    default:
      return false;
  }
}
