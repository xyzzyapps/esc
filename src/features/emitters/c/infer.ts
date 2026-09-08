import type { Expr } from "../../ir/nodes.js";

/** If the expression's type is statically obvious, return its scalar name.
 * `handlerReturns` supplies annotated handler return types for calls. */
export function inferValueType(
  e: Expr,
  handlerReturns?: Map<string, import("../../ir/nodes.js").EscType>,
): "integer" | "real" | "string" | "boolean" | null {
  switch (e.kind) {
    case "IntLit":
      return "integer";
    case "RealLit":
      return "real";
    case "StrLit":
      return "string";
    case "AskExpr":
      return "string";
    case "Coerce":
      if (e.to.kind === "scalar") {
        if (e.to.name === "integer" || e.to.name === "real" || e.to.name === "string")
          return e.to.name;
      }
      return null;
    case "Binary":
      if (e.op === "concat") return "string";
      if (e.op === "pow" || e.op === "realdiv") return "real";
      if (e.op === "intdiv" || e.op === "mod") return "integer";
      if (e.op === "contains" || e.op === "startsWith" || e.op === "endsWith") return "boolean";
      if (
        e.op === "==" ||
        e.op === "!=" ||
        e.op === "<" ||
        e.op === ">" ||
        e.op === "<=" ||
        e.op === ">=" ||
        e.op === "and" ||
        e.op === "or"
      )
        return "boolean";
      return null;
    case "Call":
      if (handlerReturns) {
        const t = handlerReturns.get(e.name);
        if (t?.kind === "scalar") {
          if (
            t.name === "integer" ||
            t.name === "real" ||
            t.name === "string" ||
            t.name === "boolean"
          )
            return t.name;
        }
      }
      return null;
    default:
      return null;
  }
}
