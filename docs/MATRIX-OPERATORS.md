# MATRIX-OPERATORS.md — Operator mapping, esc → 20 target languages

Covers the original 18 targets in the tables below; Lua and R are specified
in [MATRIX-PHASE7.md](MATRIX-PHASE7.md) §1.

This is a normative spec. Every esc operator MUST have exactly one lowering
per target. Backends implement exactly what is written here; the test corpus
exercises every row.

## 0. Canonical semantics (esc side)

To make one lowering per cell possible, esc fixes its own semantics first.
All backends agree on these:

| Decision | Value |
|---|---|
| `integer` | 64-bit signed two's complement |
| `real` | IEEE 754 binary64 (double) |
| `divide a by b` | real (binary64) division, always |
| `div a by b` (operator `div`) | integer division, **truncating toward zero** (C-style) |
| `mod` | remainder with **sign of the dividend** (C-style `rem`, not floored) |
| `^` / `to the power of` | real power (binary64) |
| equality `is` | value equality (deep for containers) |
| strings | immutable sequences of Unicode code points |
| `boolean` | true / false only (no truthiness) |

Dialect caveats that follow from these decisions are noted inline.
When a target's native operator disagrees with esc semantics, the cell
shows the **conforming expression** (casts/adjustments included), not the
naive native one.

Language labels: C, C++ (C++17), Py (Python 3), Hs (Haskell/GHC), PHP 8,
Java 17, Rs (Rust), SQL (SQLite/ANSI), JS (ES2020), C# 10, Sw (Swift 5),
Go, Dart 3, TS 5, CL (Common Lisp), WL (Wolfram/Mathematica), M (Matlab),
OC (Objective-C). `esc-str` = emitted from the esc runtime shim for that
target (see Phase 3 shim policy).

## 1. Arithmetic (binary)

| esc | C | C++ | Py | Hs | PHP | Java | Rs | SQL | JS | C# | Sw | Go | Dart | TS | CL | WL | M | OC |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| `a + b` | `a + b` | `a + b` | `a + b` | `a + b` | `$a + $b` | `a + b` | `a + b` | `a + b` | `a + b` | `a + b` | `a + b` | `a + b` | `a + b` | `a + b` | `(+ a b)` | `a + b` | `a + b` | `a + b` |
| `a - b` | `a - b` | `a - b` | `a - b` | `a - b` | `$a - $b` | `a - b` | `a - b` | `a - b` | `a - b` | `a - b` | `a - b` | `a - b` | `a - b` | `a - b` | `(- a b)` | `a - b` | `a - b` | `a - b` |
| `a * b` | `a * b` | `a * b` | `a * b` | `a * b` | `$a * $b` | `a * b` | `a * b` | `a * b` | `a * b` | `a * b` | `a * b` | `a * b` | `a * b` | `a * b` | `(* a b)` | `a * b` | `a * b` | `a * b` |
| `divide a by b` (real) | `((double)a) / ((double)b)` | `((double)a) / ((double)b)` | `a / b` | `fromIntegral a / fromIntegral b` | `$a / $b` | `((double)a) / ((double)b)` | `(a as f64) / (b as f64)` | `(a * 1.0) / (b * 1.0)` | `a / b` | `((double)a) / ((double)b)` | `Double(a) / Double(b)` | `float64(a) / float64(b)` | `a / b` | `a / b` | `(/ (coerce a 'double-float) (coerce b 'double-float))` | `a / b` | `a / b` | `((double)a) / ((double)b)` |
| `div a by b` (trunc int) | `a / b` | `a / b` | `int(a / b)` ¹ | `a \`quot\` b` | `intdiv($a, $b)` | `a / b` | `a / b` | `a / b` ² | `Math.trunc(a / b)` | `a / b` | `a / b` | `a / b` | `a ~/ b` | `a ~/ b` | `(trunc a b)` ³ | `IntegerPart[a/b]` ⁴ | `idivide(a, b)` | `a / b` |
| `a mod b` (sign of dividend) | `a % b` | `a % b` | `int(math.fmod(a, b))` ⁵ | `a \`rem\` b` | `fmod($a, $b)` ⁶ | `a % b` | `a % b` | `a % b` ⁷ | `a % b` | `a % b` | `a % b` | `a % b` | `a.remainder(b)` ⁸ | `a % b` | `(rem a b)` | `a - b*IntegerPart[a/b]` | `rem(a, b)` | `a % b` |
| `a ^ b` (real power) | `pow(a, b)` esc-str | `std::pow(a, b)` | `a ** b` | `a ** b` | `$a ** $b` | `Math.pow(a, b)` | `f64::powf(a, b)` esc-str | `power(a, b)` esc-str ⁹ | `a ** b` | `Math.Pow(a, b)` | `pow(a, b)` | `math.Pow(a, b)` | `pow(a, b)` | `a ** b` | `(expt a b)` | `a ^ b` | `a ^ b` | `pow(a, b)` |
| `-a` (unary) | `-a` | `-a` | `-a` | `negate a` | `-$a` | `-a` | `-a` | `-a` | `-a` | `-a` | `-a` | `-a` | `-a` | `-a` | `(- a)` | `-a` | `-a` | `-a` |

Caveats:

1. Python `//` floors; esc `div` truncates. The backend emits
   `esc_idiv(a, b)`: exact `abs(a) // abs(b)` with a sign correction for
   integer operands (no binary64 round-trip), `int(a / b)` for reals.
2. SQL integer division is dialect-dependent (SQLite truncates; PostgreSQL
   floors). The SQL backend emits `a / b` and documents the dialect; esc
   source relying on negative-`div` behavior is non-portable to SQL.
3. CL: emitted as a shim function `(defun trunc (a b) ...)` in the preamble.
4. WL `Quotient` floors; esc truncates, hence `IntegerPart[a/b]`.
5. Python `%` takes the divisor's sign. The backend emits `esc_mod(a, b)` =
   `a - esc_idiv(a, b) * b` for integers (exact) and `int(math.fmod(a, b))`
   for reals.
6. PHP `%` already takes the dividend's sign; `fmod` is for reals. The
   emitter picks per operand type.
7. SQLite `%` matches esc semantics.
8. Dart `%` floors; `.remainder()` truncates.
9. SQLite has no `power()`; the shim registers a user function in the
   generated preamble.

## 2. Equality and comparison

| esc | C | C++ | Py | Hs | PHP | Java | Rs | SQL | JS | C# | Sw | Go | Dart | TS | CL | WL | M | OC |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| `a is b` (`a == b`) | `a == b` | `a == b` | `a == b` | `a == b` | `$a === $b` ¹ | `a == b` ² | `a == b` | `a = b` | `a === b` | `a == b` | `a == b` | `a == b` | `a == b` | `a === b` | `(= a b)` ³ | `a == b` | `a == b` | `a == b` ² |
| `a is not b` | `a != b` | `a != b` | `a != b` | `a /= b` | `$a !== $b` | `a != b` | `a != b` | `a != b` | `a !== b` | `a != b` | `a != b` | `a != b` | `a != b` | `a !== b` | `(/= a b)` | `a != b` | `a ~= b` | `a != b` |
| `a < b` | `a < b` | `a < b` | `a < b` | `a < b` | `$a < $b` | `a < b` | `a < b` | `a < b` | `a < b` | `a < b` | `a < b` | `a < b` | `a < b` | `a < b` | `(< a b)` | `a < b` | `a < b` | `a < b` |
| `a > b` | `a > b` | `a > b` | `a > b` | `a > b` | `$a > $b` | `a > b` | `a > b` | `a > b` | `a > b` | `a > b` | `a > b` | `a > b` | `a > b` | `a > b` | `(> a b)` | `a > b` | `a > b` | `a > b` |
| `a <= b` | `a <= b` | `a <= b` | `a <= b` | `a <= b` | `$a <= $b` | `a <= b` | `a <= b` | `a <= b` | `a <= b` | `a <= b` | `a <= b` | `a <= b` | `a <= b` | `a <= b` | `(<= a b)` | `a <= b` | `a <= b` | `a <= b` |
| `a >= b` | `a >= b` | `a >= b` | `a >= b` | `a >= b` | `$a >= $b` | `a >= b` | `a >= b` | `a >= b` | `a >= b` | `a >= b` | `a >= b` | `a >= b` | `a >= b` | `a >= b` | `(>= a b)` | `a >= b` | `a >= b` | `a >= b` |

1. PHP uses strict `===` to match esc value+type equality.
2. Java and OC `==` is reference equality for objects; the backend emits
   `.equals(...)` (Java) / `isEqualToString:`-style or `[a isEqual:b]` (OC)
   for non-primitive, non-pointer operands. For raw values, `==` is kept.
3. CL `=` is numeric; for general equality the backend emits `(equalp a b)`
   when operands are not provably numeric.

## 3. Logical operators

| esc | C | C++ | Py | Hs | PHP | Java | Rs | SQL | JS | C# | Sw | Go | Dart | TS | CL | WL | M | OC |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| `a and b` | `a && b` | `a && b` | `a and b` | `a && b` | `$a && $b` | `a && b` | `a && b` | `a AND b` | `a && b` | `a && b` | `a && b` | `a && b` | `a && b` | `a && b` | `(and a b)` | `a && b` | `a && b` | `a && b` |
| `a or b` | `a || b` | `a || b` | `a or b` | `a || b` | `$a || $b` | `a || b` | `a || b` | `a OR b` | `a || b` | `a || b` | `a || b` | `a || b` | `a || b` | `a || b` | `(or a b)` | `a || b` | `a || b` | `a || b` |
| `not a` | `!a` | `!a` | `not a` | `not a` | `!$a` | `!a` | `!a` | `NOT a` | `!a` | `!a` | `!a` | `!a` | `!a` | `!a` | `(not a)` | `!a` | `~a` | `!a` |

esc booleans are real booleans (no truthiness). Targets with truthiness
(JS, PHP, Python, WL, M, OC-as-C) receive explicit boolean operands from
the type checker; comparisons are never implicitly coerced.

## 4. Bitwise and shift operators

| esc | C | C++ | Py | Hs | PHP | Java | Rs | SQL | JS | C# | Sw | Go | Dart | TS | CL | WL | M | OC |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| `a band b` (bitAnd) | `a & b` | `a & b` | `a & b` | `a .&. b` | `$a & $b` | `a & b` | `a & b` | `a & b` | `a & b` | `a & b` | `a & b` | `a & b` | `a & b` | `a & b` | `(logand a b)` | `BitAnd[a, b]` | `bitand(a, b)` | `a & b` |
| `a bor b` (bitOr) | `a | b` | `a | b` | `a | b` | `a .|. b` | `$a | $b` | `a | b` | `a | b` | `a | b` | `a | b` | `a | b` | `a | b` | `a | b` | `a | b` | `a | b` | `(logior a b)` | `BitOr[a, b]` | `bitor(a, b)` | `a | b` |
| `a bxor b` (bitXor) | `a ^ b` | `a ^ b` | `a ^ b` | `a \`xor\` b` | `$a ^ $b` | `a ^ b` | `a ^ b` | `a ^ b` | `a ^ b` | `a ^ b` | `a ^ b` | `a ^ b` | `a ^ b` | `a ^ b` | `(logxor a b)` | `BitXor[a, b]` | `bitxor(a, b)` | `a ^ b` |
| `bnot a` (bitNot) | `~a` | `~a` | `~a` | `complement a` | `~$a` | `~a` | `!a` | `~a` | `~a` | `~a` | `~a` | `^a` ¹ | `~a` | `~a` | `(lognot a)` | `BitNot[a]` | `bitcmp(a)` | `~a` |
| `a << n` | `a << n` | `a << n` | `a << n` | `a \`shiftL\` n` | `$a << $n` | `a << n` | `a << n` | `a << n` | `a << n` | `a << n` | `a << n` | `a << n` | `a << n` | `a << n` | `(ash a n)` ² | `BitShiftLeft[a, n]` | `bitshift(a, n)` | `a << n` |
| `a >> n` | `a >> n` | `a >> n` | `a >> n` | `a \`shiftR\` n` | `$a >> $n` | `a >> n` | `a >> n` | `a >> n` | `a >> n` | `a >> n` | `a >> n` | `a >> n` | `a >> n` | `a >> n` | `(ash a (- n))` | `BitShiftRight[a, n]` | `bitshift(a, -n)` | `a >> n` |

1. Go unary bitwise-not is `^a` (there is no `~`).
2. CL `ash` with negative shift is arithmetic right shift; matches esc on
   two's-complement semantics for `integer` (64-bit is emulated by the
   bignum).

## 5. String operators

| esc | C | C++ | Py | Hs | PHP | Java | Rs | SQL | JS | C# | Sw | Go | Dart | TS | CL | WL | M | OC |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| `a & b` (concat) | esc-str `esc_strcat` | `a + b` | `a + b` | `a <> b` | `$a . $b` | `a + b` | `format!("{}{}", a, b)` esc-str | `a || b` | `a + b` | `a + b` | `a + b` | `a + b` | `a + b` | `a + b` | `(concatenate 'string a b)` | `a <> b` | `a + b` | esc-str `esc_strcat` |
| `a contains b` | esc-str `esc_strstr != NULL` | `a.find(b) != std::string::npos` | `b in a` | `isInfixOf b a` | `str_contains($a, $b)` | `a.contains(b)` | `a.contains(b)` | `instr(a, b) > 0` | `a.includes(b)` | `a.Contains(b)` | `a.contains(b)` | `strings.Contains(a, b)` | `a.contains(b)` | `a.includes(b)` | `(search b a)` shim | `StringContainsQ[a, b]` | `contains(a, b)` | esc-str |
| `a starts with b` | esc-str | `a.rfind(b, 0) == 0` | `a.startswith(b)` | `isPrefixOf b a` | `str_starts_with($a, $b)` | `a.startsWith(b)` | `a.starts_with(b)` | `substr(a, 1, length(b)) = b` | `a.startsWith(b)` | `a.StartsWith(b)` | `a.hasPrefix(b)` | `strings.HasPrefix(a, b)` | `a.startsWith(b)` | `a.startsWith(b)` | shim | `StartsWithString[a, b]` | `startsWith(a, b)` | esc-str |
| `a ends with b` | esc-str | shim | `a.endswith(b)` | `isSuffixOf b a` | `str_ends_with($a, $b)` | `a.endsWith(b)` | `a.ends_with(b)` | shim | `a.endsWith(b)` | `a.EndsWith(b)` | `a.hasSuffix(b)` | `strings.HasSuffix(a, b)` | `a.endsWith(b)` | `a.endsWith(b)` | shim | `EndsWithString[a, b]` | `endsWith(a, b)` | esc-str |

`&` is concat only when at least one operand is provably `string`; the
type checker rejects ambiguous uses and suggests `+`-free word form
`concat a and b` which is unambiguous.

## 6. Assignment and compound assignment (statement forms)

esc statements: `put v into x`, `add v to x`, `subtract v from x`,
`multiply x by v`, `divide x by v`, plus symbolic `x = v` sugar.

| esc | C | C++ | Py | Hs ¹ | PHP | Java | Rs | SQL ² | JS | C# | Sw | Go | Dart | TS | CL ¹ | WL ¹ | M | OC |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| `put v into x` | `x = v;` | `x = v;` | `x = v` | `x := v` (IORef: `writeIORef x v`) | `$x = $v;` | `x = v;` | `x = v;` | `x = v` (CTE/param) | `x = v;` | `x = v;` | `x = v` | `x = v` | `x = v;` | `x = v;` | `(setf x v)` | `x = v` | `x = v;` | `x = v;` |
| `add v to x` | `x += v;` | `x += v;` | `x += v` | `modifyIORef' x (+ v)` | `$x += $v;` | `x += v;` | `x += v;` | n/a | `x += v;` | `x += v;` | `x += v` | `x += v` | `x += v;` | `x += v;` | `(incf x v)` | `x += v` | `x = x + v;` | `x += v;` |
| `subtract v from x` | `x -= v;` | `x -= v;` | `x -= v` | `modifyIORef' x (subtract v)` | `$x -= $v;` | `x -= v;` | `x -= v;` | n/a | `x -= v;` | `x -= v;` | `x -= v` | `x -= v` | `x -= v;` | `x -= v;` | `(decf x v)` | `x -= v` | `x = x - v;` | `x -= v;` |
| `multiply x by v` | `x *= v;` | `x *= v;` | `x *= v` | `modifyIORef' x (* v)` | `$x *= $v;` | `x *= v;` | `x *= v;` | n/a | `x *= v;` | `x *= v;` | `x *= v` | `x *= v` | `x *= v;` | `x *= v;` | `(setf x (* x v))` | `x *= v` | `x = x * v;` | `x *= v;` |
| `divide x by v` | `x /= (double)v;` ³ | `x /= (double)v;` | `x /= v` | `modifyIORef' x (/ v)` | `$x /= $v;` | `x /= (double)v;` | `x = (x as f64) / (v as f64);` | n/a | `x /= v;` | `x /= (double)v;` | `x = Double(x)/Double(v)` ⁴ | `x = float64(x)/float64(v)` | `x /= v;` | `x /= v;` | `(setf x (/ (coerce x 'double-float) (coerce v 'double-float)))` | `x = x/v` | `x = x / v;` | `x /= (double)v;` |
| `x++` / `add 1 to x` | `x++;` | `x++;` | `x += 1` | `modifyIORef' x (+ 1)` | `$x++;` | `x++;` | `x += 1;` | n/a | `x++;` | `x++;` | `x += 1` | `x++` | `x++;` | `x++;` | `(incf x)` | `x++` | `x = x + 1;` | `x++;` |

1. Haskell/CL/WL do not have mutable variables natively in the esc subset:
   - Haskell: handler bodies are lowered to `do` blocks with `IORef`s
     (declared in the shim preamble), so `put` = `writeIORef`, reads =
     `readIORef`. Pure expression contexts use `let` bindings instead.
   - CL: `setf`/`incf`/`decf` on `let`-bound lexicals.
   - WL: `Set` (`=`) and `AddTo` (`+=`); locals live in `Module`.
2. SQL: variables exist only as query parameters / CTE columns; scalar
   statements are rewritten into a CTE chain by the SQL backend. `add to`
   etc. become `x + v` expressions inside the CTE.
3. C compound `/=` on an integer variable would be integer division;
   since esc `divide` is real, the C family casts. (If the variable is
   typed `real`, the cast is omitted.)
4. Swift has no compound cast; expanded form emitted.

## 7. Conditional expression (ternary)

esc: `if c then a else b` usable as an expression (and as a statement).

| Target | Emission |
|---|---|
| C, C++, OC, Java, PHP, JS, TS, C#, Sw, Dart | `c ? a : b` (Swift: parenthesized; PHP: `$c ? $a : $b`) |
| Go | IIFE: `func() T { if c { return a }; return b }()` — `T` inferred by backend; statement context collapses to plain `if/else` |
| Py | `a if c else b` |
| Hs | `if c then a else b` |
| Rs | `if c { a } else { b }` (expression, both branches typed) |
| SQL | `CASE WHEN c THEN a ELSE b END` |
| CL | `(if c a b)` |
| WL | `If[c, a, b]` |
| M | No ternary: emitter performs statement-splitting — hoists a temp var `escTernN` with an `if` block, expression references `escTernN` |

## 8. Null-conditional operators (optional values)

esc: `a or else b` (coalesce), `o?.field` (null-safe member), `o?item`
(null-safe index). Supported only where the target can express them;
otherwise the backend either desugars (`or else` → `if is-null then b
else a`) or reports a compile-time error (see table).

| Construct | C | C++ | Py | Hs | PHP | Java | Rs | SQL | JS | C# | Sw | Go | Dart | TS | CL | WL | M | OC |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| `a or else b` | error ¹ | `a.value_or(b)` ¹ | `a if a is not None else b` | `fromMaybe b a` | `$a ?? $b` | `Optional.ofNullable(a).orElse(b)` ² | `a.unwrap_or(b)` | `COALESCE(a, b)` | `a ?? b` | `a ?? b` | `a ?? b` | desugar ³ | `a ?? b` | `a ?? b` | `(or a b)` ⁴ | desugar ⁵ | desugar ⁵ | desugar (C shim) |
| `o?.f` | error | error | desugar ⁶ | error | `$o?->f` | error ² | desugar (match) | error | `o?.f` | `o?.f` | `o?.f` | desugar ³ | `o?.f` | `o?.f` | error | error | error | error |
| `o?i` | error | error | desugar ⁶ | error | error | error | desugar (match) | error | `o?.[i]` | `o?[i]` | `o?[i]` | desugar ³ | `o?[i]` | `o?.[i]` | error | error | error | error |

1. Only when the operand type is `std::optional`/shim pointer; otherwise error.
2. Java desugars to `if (a != null) ... else ...` for member access.
3. Go: `if a != nil { ... }` temp-variable desugaring by statement-splitting.
4. CL: `(or a b)` returns first non-nil; esc `missing` maps to `nil`.
5. WL: `Replace[a, Missing[_] :> b]` / `MissingQ[o]`-guarded forms.
6. Python: `a.f if a is not None else None` (temp hoisted if `a` is not
   a simple identifier, to avoid double evaluation).

Double-evaluation rule (all targets): any desugar that duplicates an
expression first hoists that expression into a fresh temporary in an
enclosing statement position. Backends MUST NOT duplicate side-effectful
or non-idempotent expressions. Python, R and Lua satisfy this with
single-evaluation lambdas/IIFEs for `or else` (MATRIX-PHASE7 §1); targets
without a faithful coalesce emit a structured error instead of `??`.
Targets with the native operator (JS, TS, C#, Dart, PHP, Swift) emit `??`.

## 9. Word-operator synonyms (parser-level, normalized before lowering)

| esc word form | Canonical operator |
|---|---|
| `is`, `equals` | `==` |
| `is not`, `does not equal` | `!=` |
| `is less than` | `<` |
| `is greater than` | `>` |
| `is less than or equal to`, `at most` | `<=` |
| `is greater than or equal to`, `at least` | `>=` |
| `and` | `&&` (logical) |
| `or`, `or else` | `||` / coalesce (contextual) |
| `not` | `!` |
| `mod` | `%` (see §1 semantics) |
| `div` | truncating integer division |
| `to the power of` | `^` (real power) |
| `band`, `bor`, `bxor`, `bnot` | bitwise and/or/xor/not (§4) |
| `contains`, `starts with`, `ends with` | string operators (§5) |

## 10. Operator precedence (esc canonical)

From tightest to loosest. Backends parenthesize according to their own
native precedence; the emitter consults each target's precedence table
(MATRIX-CORE.md §P) and inserts parens only when the native binding
differs from esc's.

1. `(...)`, literals, index `[]`, member `.`
2. unary `-`, `not`, `~`
3. `^` (right-associative)
4. `*`, `/`, `div`, `mod`
5. `+`, `-`, `&` (concat)
6. `<<`, `>>`
7. `<`, `>`, `<=`, `>=`, `contains`, `starts with`, `ends with`
8. `==`, `!=`
9. `&` (bitAnd — symbolic only), `|` (bitOr), `^` (bitXor — symbolic only)
10. `and`
11. `or`, `or else`
12. `if ... then ... else ...` (lowest)

Note: esc's symbolic `^` is ALWAYS power and symbolic `&` is ALWAYS string
concat. Bitwise operations use unambiguous word forms `band`, `bor`,
`bxor`, `bnot` (symbolic `<<`/`>>` remain shifts). There is no contextual
overloading anywhere in esc — every token has exactly one canonical op.
