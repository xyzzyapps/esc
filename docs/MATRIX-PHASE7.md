# MATRIX-PHASE7.md — Lua and R lowerings (the Phase-7 targets)

Normative. This document completes the matrices for the two targets added in
Phase 7: **Lua 5.3+** and **R 4.x**. The original 18 targets are specified in
MATRIX-CORE / MATRIX-OPERATORS / MATRIX-TYPES / MATRIX-LOOPS /
MATRIX-FUNCTIONS; everything defined there applies to Lua and R as well,
except where this document records a delta.

Backends: `src/features/emitters/lua/lua.ts`, `src/features/emitters/r/r.ts`.
Tests: `tests/emitters/phase7.test.ts`, `tests/emitters/r.test.ts`.

## 1. Operators

| esc | Lua | R |
|---|---|---|
| `a + b`, `a - b`, `a * b` | native | native |
| `a / b` (real divide) | `/` | `/` |
| `a div b` (truncating) | `esc_idiv(a, b)` shim ¹ | `esc_idiv(a, b)` shim ¹ |
| `a mod b` (dividend sign) | `esc_mod(a, b)` shim ² | `esc_mod(a, b)` shim ² |
| `a ^ b` (real power) | `^` | `^` |
| `a & b` (concat) | `..` | `paste0(a, b)` |
| `a contains b` | `(string.find(a, b, 1, true) ~= nil)` | `grepl(b, a, fixed = TRUE)` |
| `a starts with b` | `(string.sub(a, 1, #b) == b)` | `startsWith(a, b)` |
| `a ends with b` | `(string.sub(a, -#b) == b)` | `endsWith(a, b)` |
| `a band b` / `bor` / `bxor` | `&` / `|` / `~` | `bitwAnd` / `bitwOr` / `bitwXor` |
| `a << n` / `a >> n` | `<<` / `>>` | `bitwShiftL` / `bitwShiftR` |
| `a == b` / `a != b` | `==` / `~=` | `==` / `!=` |
| `a and b` / `a or b` | `and` / `or` | `&&` / `||` |
| `not a` | `not a` | `!a` |
| `bnot a` | `~a` | `bitwNot(a)` |
| `a or else b` | IIFE, nil-only ³ | IIFE, NA-only ³ |
| `if c then a else b` | `(c and {a} or {b})[1]` | `ifelse(c, a, b)` (lazy IIFE if a branch is impure) |

1. Lua `//` floors and R `%/%` floors; esc `div` truncates toward zero. The
   shim computes the floor result and corrects it when the operands have
   different signs and the division is inexact.
2. R `%%` keeps the divisor's sign; Lua `%` floors. The shim is
   `a - esc_idiv(a, b) * b` (exact for integers).
3. `a or b` is wrong for both targets: Lua treats `false` as falsy and R
   `ifelse` evaluates both branches. The IIFE evaluates the left once and the
   right lazily, testing only nil/NA.

## 2. Types and literals

| esc | Lua | R |
|---|---|---|
| `integer` / `real` | number | numeric vector (length 1) |
| `boolean` | boolean | `TRUE` / `FALSE` |
| `string` | string | character vector |
| `missing` | `nil` | `NA` |
| `list of T` | `{...}` table | `c(...)` vector |
| `dictionary of K to V` | `{[k] = v}` table | named `list(k = v)` |
| `optional of T` | `nil` | `NA` |
| `record` | structured error | structured error |

Both targets are dynamically typed: `local x as T` drops the annotation but
the backend records `T` to choose list-vs-dictionary lowering (§5).

## 3. Statements

| esc | Lua | R |
|---|---|---|
| `put v into x` | `x = v` | `x <- v` |
| `put v after x` | `x = x .. v`; lists: `table.insert(x, v)` | `x <- paste0(x, v)`; lists: `x[[length(x) + 1]] <- v` |
| `put v before x` | `x = v .. x`; lists: `table.insert(x, 1, v)` | `x <- paste0(v, x)`; lists: `x <- c(v, x)` |
| `add v to x` etc. | `x = x + v` | `x <- x + v` |
| `x = v` | `x = v` | `x <- v` |
| `answer v` | `print(v)` | `print(v)` |
| `ask "p"` | `esc_ask("p")` shim (`io.read`) | `readline(prompt = "p")` |
| `exit repeat` / `next repeat` | `break` / `goto continue` (label after each body) | `break` / `next` |

## 4. Loops

| esc | Lua | R |
|---|---|---|
| `repeat with i = a to b [by s]` | `for i = a, b[, s]` (native direction handling) | `for (i in esc_seq(from = a, to = b[, by = s]))` ¹ |
| `repeat with x in xs` | `for _, x in ipairs(xs)` | `for (x in xs)` |
| `repeat n times` | `for escI = 1, n` | `for (escI in seq_len(n))` |
| `repeat while c` | `while c` | `while (c)` |
| `repeat until c` | `while not (c)` | `while (!(c))` |
| `repeat forever` | `while true` | `while (TRUE)` |

1. R `seq(a, b)` counts *down* when `a > b`, while esc ranges run zero times
   when the direction is exhausted. `esc_seq` guards with
   `(to - from) * by < 0` and returns an empty vector.

`next repeat` in Lua needs a `::continue::` label at the end of every loop
body (Lua has no `continue` statement).

## 5. Indexing (0-based esc, 1-based hosts)

esc indices are always 0-based (MATRIX-CORE §4). Both targets are 1-based
for sequences:

| esc | Lua | R |
|---|---|---|
| `xs[i]` (list) | `xs[(i) + 1]` | `xs[[(i) + 1]]` |
| `d[k]` (dictionary) | `d[k]` (raw key) | `d[[k]]` (raw key) |
| `put v into xs[i]` | `xs[(i) + 1] = v` | `xs[[(i) + 1]] <- v` |
| `put v into d[k]` | `d[k] = v` | `d[[k]] <- v` |

The backend tracks variable types from annotations, literals, loop variables
and handler parameters. When the type of a base is unknown it falls back to
the raw 0-based form, so annotate or initialize before indexing.

## 6. Handlers and program shape

| esc | Lua | R |
|---|---|---|
| `on f p as T returns U` | `function f(p)` | `f <- function(p)` |
| `return v` / `return` | `return v` / `return` | `return(v)` / `return(invisible(NULL))` |
| `exit <handler>` | `do return end` | `return(invisible(NULL))` |
| `on main` | body inlined at file end | body inlined at file end |
| globals | file-scope assignment | file-scope assignment |

Neither target emits return/parameter type annotations.

## 7. Known deltas

- Lua `ipairs` iterates sequence tables only; `repeat with x in d` over a
  dictionary yields nothing.
- Lua `and`/`or` keep Lua truthiness; R `&&`/`||` are scalar-only.
- `put after/before` on lists is lowered for C, JS, TS, Python, Lua and R;
  the remaining brace targets still concatenate with their `+` token
  (tracked in SPEC.md §6).
- R coercion of `missing` to `boolean` and the reverse are value-dependent
  (NA is neither true nor false).
