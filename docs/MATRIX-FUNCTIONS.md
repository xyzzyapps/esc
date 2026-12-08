# MATRIX-FUNCTIONS.md — Function/handler declarations, esc → 20 targets

Covers the original 18 targets in the tables below; Lua and R are specified
in [MATRIX-PHASE7.md](MATRIX-PHASE7.md) §6.

Normative. esc declares handlers:

```
on addNumbers a, b
  local total as real
  put a + b into total
  return total
end addNumbers
```

Explicit param types are allowed and encouraged: `on addNumbers a as real, b as real`.
Return type: `on addNumbers a, b returns real`.

Semantics fixed on the esc side:
- Handlers are the only callable unit; no nested handlers in v1.
- Parameters are pass-by-value semantics (collections pass by reference
  where the target does; mutation of collection params is visible to the
  caller — this is specified and tested).
- `return` exits immediately; a handler without `return` returns `missing`.
- Recursion is allowed. Mutual recursion is allowed (targets requiring
  forward declarations get prototypes, see §2).
- Handlers may be declared in any order.

## 1. Declaration mapping

| Target | Emission of the handler above |
|---|---|
| C | `double addNumbers(double a, double b) { ... return total; }` + prototypes section |
| C++ | `double addNumbers(double a, double b) { ... }` (definitions in any order; classes not needed) |
| Py | `def addNumbers(a, b):` / typed: `def addNumbers(a: float, b: float) -> float:` |
| Hs | `addNumbers :: Double -> Double -> Double` + `addNumbers a b = do ...` (IO variant when mutation/IO present: `:: Double -> Double -> IO Double`) |
| PHP | `function addNumbers($a, $b) { ... return $total; }` (typed: `function addNumbers(float $a, float $b): float`) |
| Java | static method inside emitted wrapper class `EscProgram`: `public static double addNumbers(double a, double b) { ... }` |
| Rs | `fn addNumbers(a: f64, b: f64) -> f64 { ... }` with `#![allow(non_snake_case)]` at crate top (esc names stay verbatim) |
| SQL | **error**: stored functions are dialect-specific; SQL backend supports queries/expressions only (MATRIX-CORE.md §SQL) |
| JS | `function addNumbers(a, b) { ... return total; }` |
| C# | static method in wrapper class `EscProgram`: `public static double addNumbers(double a, double b) { ... }` (C# is case-sensitive; esc names stay verbatim) |
| Sw | `func addNumbers(a: Double, b: Double) -> Double { ... }` |
| Go | `func addNumbers(a float64, b float64) float64 { ... }` ¹ |
| Dart | `double addNumbers(double a, double b) { ... return total; }` (top-level) |
| TS | `function addNumbers(a: number, b: number): number { ... }` |
| CL | `(defun addNumbers (a b) ...)` ² |
| WL | `addNumbers[a_, b_] := Module[{total}, ... total]` ³ |
| M | one file per public handler: `addNumbers.m` containing `function total = addNumbers(a, b) ... end` ⁴ |
| OC | C function: `double addNumbers(double a, double b) { ... }` + prototypes |

1. Go: lowercase keeps the handler unexported (single-package output);
   a handler whose name starts uppercase stays exported.
2. CL: `return` → `return-from` with an implicit `(block addNumbers ...)`
   around the body — `(block addNumbers ... (return-from addNumbers v))`.
3. WL: `Module` locals = esc `local`s; the last expression of the body is
   the return value; explicit `return v` lowers to `Return[v]`.
4. Matlab: helper handlers referenced by other handlers get their own
   `.m` file (name = handler name); a `main.m` script wires top-level
   statements. Local-function files are only valid when the caller is in
   the same file, hence file-per-handler for cross-references.

## 2. Forward declarations / ordering

| Target | Strategy |
|---|---|
| C, OC | Emit prototypes for ALL handlers first (in source order), then definitions. Makes mutual recursion and any-order declaration work. |
| C++ | Same as C (prototypes) — simplest uniform rule. |
| Hs | No forward decls needed. Mutual recursion requires `{-# SCC #-}`-free plain `where`/top-level mutual set — GHC handles top-level mutual recursion natively. |
| CL | `(declaim (ftype ...))` optional; not required — `defun` order is flexible at runtime via symbols. Emit as-is. |
| WL | Order-independent (delayed evaluation); emit as-is. |
| M | File-per-handler makes order irrelevant. |
| All others | No forward declarations required by the language. |

## 3. Parameters, locals, and globals inside handlers

| Construct | C | C++ | Py | Hs | PHP | Java | Rs | SQL | JS | C# | Sw | Go | Dart | TS | CL | WL | M | OC |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| param (untyped) | error (C needs type; infer from literals/call graph, else error) | `auto` not allowed in params: infer or error | plain name | plain name | `$name` | infer or error ¹ | infer or error ¹ | n/a | plain name | infer or error ¹ | `name: T` infer or error | `name T` infer or error | infer or error ¹ | plain name | plain name | `name_` pattern | plain name | plain name |
| `local x as T` | `T x = <zero>;` | `T x = <zero>;` | `x: T = <zero>` | `x <- newIORef <zero>` (mutable) / `let x = <zero>` (pure) ² | `$x = <zero>;` | `T x = <zero>;` | `let mut x: T = <zero>;` | n/a | `let x = <zero>;` | `T x = <zero>;` | `var x: T = <zero>` | `var x T = <zero>` | `T x = <zero>;` | `let x: T = <zero>;` | `(let ((x <zero>)) ...)` nesting | `Module[{x = <zero>}, ...]` | `x = <zero>;` | `T x = <zero>;` |
| `global g` | file-scope `T g = <zero>;` + `extern` in prototypes | namespace-scope | module-level + `global g` stmt in handler | top-level IORef in shim module | `global $g;` in handler | static field in wrapper class | `static` + shim lock ³ | n/a | module-scope `let g` | static field | top-level `var g` | package `var g` | top-level `var g` | module-scope `let g` | `(defparameter *g* <zero>)` | `Global\`g` | `global g` decl in each using function | file-scope `static T g;` |

1. Targets requiring types with no local inference for params: the esc
   type checker must have inferred the type from all call sites; if it
   cannot, it reports "type annotation required for parameter".
2. Haskell: esc locals are mutable (`put` targets them), so they become
   IORefs inside the `do` block; read-only locals are plain `let`s
   (emitter decides by whether the local is ever a `put` target).
3. Rust globals: `thread_local!(RefCell)` for non-Send or `Mutex` for
   shared; shim-generated.

## 4. Return semantics

| esc | Target behavior |
|---|---|
| `return v` | early return in all imperative targets (`return v;` / `Return[v]` / `(return-from name v)`) |
| implicit last-expression return | Hs (last do-expression), WL (Module last expr), Rs (no trailing `;`), Py/CL need explicit — emitter appends `return` / returns the bound variable |
| no `return` at all | Hs returns `()`/IO (), WL returns body value, CL returns nil, others return void/`missing`-equivalent per MATRIX-TYPES §2 |
| `void`-ish handlers (only side effects) | C-family `void`, Py `-> None`, Hs `IO ()`, Go no result, Rs `()`, SQL n/a |

## 5. Calling conventions

| esc call | Notes |
|---|---|
| `addNumbers(1, 2)` (symbolic call) | direct positional call in all targets |
| `addNumbers with (1, 2)` (word call) | normalized to positional by the parser |
| recursive call | allowed everywhere (Haskell: IO-variant recursion via `do`) |
| handler passed as value | v1: NOT supported (error). Parked for v2 (would need fn pointers/delegates/closures per target) |
