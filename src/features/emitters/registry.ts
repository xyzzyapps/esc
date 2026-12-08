/**
 * Backend registry: TargetId → emitter factory. Phase 4 fills this;
 * Phase 7 adds lua/r to prove extensibility.
 */
import { CEmitter } from "./c/c.js";
import { CppEmitter } from "./cpp/cpp.js";
import { CSharpEmitter } from "./csharp/csharp.js";
import { DartEmitter } from "./dart/dart.js";
import type { Emitter, TargetId } from "./emitter.js";
import { GoEmitter } from "./go/go.js";
import { HaskellEmitter } from "./haskell/haskell.js";
import { JavaEmitter } from "./java/java.js";
import { JavaScriptEmitter } from "./javascript/javascript.js";
import { LispEmitter } from "./lisp/lisp.js";
import { LuaEmitter } from "./lua/lua.js";
import { MathematicaEmitter } from "./mathematica/mathematica.js";
import { MatlabEmitter } from "./matlab/matlab.js";
import { ObjectiveCEmitter } from "./objectivec/objectivec.js";
import { PhpEmitter } from "./php/php.js";
import { PythonEmitter } from "./python/python.js";
import { REmitter } from "./r/r.js";
import { RustEmitter } from "./rust/rust.js";
import { SqlEmitter } from "./sql/sql.js";
import { SwiftEmitter } from "./swift/swift.js";
import { TypeScriptEmitter } from "./typescript/typescript.js";

const factories = new Map<TargetId, () => Emitter>();

export function register(target: TargetId, factory: () => Emitter): void {
  factories.set(target, factory);
}

export function getEmitter(target: TargetId): Emitter {
  const f = factories.get(target);
  if (!f)
    throw new Error(
      `no backend registered for target '${target}'; registered: ${registeredTargets().join(", ")}`,
    );
  return f();
}

export function registeredTargets(): TargetId[] {
  return [...factories.keys()];
}

register("python", () => new PythonEmitter());
register("javascript", () => new JavaScriptEmitter());
register("typescript", () => new TypeScriptEmitter());
register("go", () => new GoEmitter());
register("dart", () => new DartEmitter());
register("php", () => new PhpEmitter());
register("java", () => new JavaEmitter());
register("csharp", () => new CSharpEmitter());
register("swift", () => new SwiftEmitter());
register("c", () => new CEmitter());
register("cpp", () => new CppEmitter());
register("rust", () => new RustEmitter());
register("objectivec", () => new ObjectiveCEmitter());
register("haskell", () => new HaskellEmitter());
register("lisp", () => new LispEmitter());
register("mathematica", () => new MathematicaEmitter());
register("matlab", () => new MatlabEmitter());
register("sql", () => new SqlEmitter());
register("lua", () => new LuaEmitter());
register("r", () => new REmitter());
