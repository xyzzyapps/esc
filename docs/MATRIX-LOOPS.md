# MATRIX-LOOPS.md — Loop constructs, esc → 20 target languages

Covers the original 18 targets in the tables below; Lua and R are specified
in [MATRIX-PHASE7.md](MATRIX-PHASE7.md) §4.

Normative. esc has 6 loop forms plus 2 control statements. Every target
implements every cell (or reports a defined compile-time error, SQL only).

## 1. The esc loop forms

```
repeat with i = 1 to 10 ... end repeat              -- inclusive range, optional "by step"
repeat with i = 10 to 1 by -1 ... end repeat        -- descending
repeat while c ... end repeat                       -- pre-test
repeat until c ... end repeat                       -- pre-test, negated
repeat forever ... end repeat                       -- infinite
repeat with x in myList ... end repeat              -- for-each over list
repeat 5 times ... end repeat                       -- counted
exit repeat                                          -- break
next repeat                                          -- continue
```

Semantics fixed on the esc side:
- Range is **inclusive on both ends** (`1 to 10` = ten iterations).
- `by step` may be negative; a zero step is a compile-time error.
- `while`/`until` test **before** each iteration (pre-test).
- `repeat with x in l` iterates values (not indices); mutating `l`
  during iteration is unspecified (type checker warns).
- The loop variable of `repeat with i = a to b` is a fresh local per
  iteration scope (esc does not leak it after `end repeat`).

Loop labels: targets that need labeled blocks (nested exit) are noted in
§4; v1 supports `exit repeat` for the innermost loop only.

## 2. Range loop — `repeat with i = a to b [by s]`

| Target | Emission (ascending, s = 1) | Descending / stepped |
|---|---|---|
| C | `for (long long i = a; i <= b; i++) { ... }` | `for (long long i = a; i >= b; i += s) { ... }` — emitter picks comparison by sign of constant step; non-constant step uses shim `esc_range` or pre-computed trip count ¹ |
| C++ | `for (std::int64_t i = a; i <= b; i++)` | same strategy as C |
| Py | `for i in range(a, b + 1):` | `for i in range(a, b + s, s):` (native, handles negatives) |
| Hs | `forM_ [a .. b] $ \i -> do ...` shim ² | `forM_ [a, a+s .. b] $ \i -> ...` |
| PHP | `for ($i = $a; $i <= $b; $i++) { ... }` | `for ($i = $a; $i >= $b; $i += $s) { ... }` (step-sign logic as C) |
| Java | `for (long i = a; i <= b; i++) { ... }` | as C |
| Rs | `for i in a..=b { ... }` | stepped: `for i in (a..=b).step_by(s_usize)` (positive only; descending lowers to reverse + step) |
| SQL | **error**: loops are not expressible in SQL | error |
| JS | `for (let i = a; i <= b; i++) { ... }` | as C |
| C# | `for (long i = a; i <= b; i++) { ... }` | as C |
| Sw | `for i in a...b { ... }` | `stride(from: a, through: b, by: s)` |
| Go | `for i := a; i <= b; i++ { ... }` | as C |
| Dart | `for (var i = a; i <= b; i++) { ... }` | as C |
| TS | `for (let i = a; i <= b; i++) { ... }` | as C |
| CL | `(loop for i from a to b do ...)` | `(loop for i from a to b by s do ...)` |
| WL | `Do[body, {i, a, b}]` | `Do[body, {i, a, b, s}]` (step sign native) |
| M | `for i = a:b` | `for i = a:s:b` (sign native) |
| OC | `for (long long i = a; i <= b; i++) { ... }` | as C |

1. Non-constant steps with target-native loop forms that require a
   compile-time comparison direction: the emitter pre-computes the trip
   count as a temp (`escTrip`) and emits a counted loop. Applies to
   C-family with dynamic step.
2. Haskell: bodies with `exit repeat`/`next repeat` use the shim's
   `escLoop` (callCC-based) wrapper; see §4.

## 3. Remaining loop forms

| esc | C | C++ | Py | Hs | PHP | Java | Rs | SQL | JS | C# | Sw | Go | Dart | TS | CL | WL | M | OC |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| `repeat while c` | `while (c) { ... }` | `while (c)` | `while c:` | shim `escWhile (return c) $ do` ¹ | `while ($c) { ... }` | `while (c) { ... }` | `while c { ... }` | error | `while (c) { ... }` | `while (c) { ... }` | `while c { ... }` | `for c { ... }` | `while (c) { ... }` | `while (c) { ... }` | `(loop while c do ...)` | `While[c, body]` | `while c ... end` | `while (c) { ... }` |
| `repeat until c` | `while (!(c)) { ... }` | `while (!(c))` | `while not c:` | shim `escWhile (not <$> c) $ do` | `while (!$c) { ... }` | `while (!(c)) { ... }` | `while !c { ... }` | error | `while (!(c)) { ... }` | `while (!(c)) { ... }` | `while !c { ... }` | `for !c { ... }` | `while (!(c)) { ... }` | `while (!(c)) { ... }` | `(loop until c do ...)` | `While[!c, body]` / `Until[c, body]` ² | `while ~c ... end` | `while (!(c)) { ... }` |
| `repeat forever` | `for (;;) { ... }` | `for (;;)` | `while True:` | `forever $ do` | `while (true) { ... }` | `while (true) { ... }` | `loop { ... }` | error | `while (true) { ... }` | `while (true) { ... }` | `while true { ... }` | `for { ... }` | `while (true) { ... }` | `while (true) { ... }` | `(loop do ...)` | `While[True, body]` | `while true ... end` | `for (;;) { ... }` |
| `repeat with x in l` | shim index loop ³ | `for (const auto& x : l)` | `for x in l:` | `forM_ l $ \x -> do` | `foreach ($l as $x) { ... }` | `for (T x : l) { ... }` | `for x in &l { ... }` | error | `for (const x of l) { ... }` | `foreach (var x in l) { ... }` | `for x in l { ... }` | `for _, x := range l { ... }` | `for (var x in l) { ... }` | `for (const x of l) { ... }` | `(loop for x in l do ...)` | `Do[body, {x, l}]` | `for x = l` | `for (T x in l) { ... }` ⁴ |
| `repeat n times` | `for (long long i = 0; i < n; i++) { ... }` | same | `for _ in range(n):` | `replicateM_ n $ do` | `for ($i = 0; $i < $n; $i++) { ... }` | `for (long i = 0; i < n; i++) { ... }` | `for _ in 0..n { ... }` | error | `for (let i = 0; i < n; i++) { ... }` | `for (long i = 0; i < n; i++) { ... }` | `for _ in 0..<n { ... }` | `for i := 0; i < n; i++ { ... }` | `for (var i = 0; i < n; i++) { ... }` | `for (let i = 0; i < n; i++) { ... }` | `(loop repeat n do ...)` | `Do[body, {n}]` | `for i = 1:n` | `for (long long i = 0; i < n; i++) { ... }` |
| `exit repeat` | `break;` | `break;` | `break` | shim `escBreak` ⁵ | `break;` | `break;` | `break;` | error | `break;` | `break;` | `break` | `break` | `break;` | `break;` | `(return-from escBlock nil)` ⁵ | `Break[]` | `break` | `break;` |
| `next repeat` | `continue;` | `continue;` | `continue` | shim `escNext` ⁵ | `continue;` | `continue;` | `continue;` | error | `continue;` | `continue;` | `continue` | `continue` | `continue;` | `continue;` | shim ⁵ | `Continue[]` | `continue` | `continue;` |

1. Haskell: `while` with a mutable condition lowers via the shim's
   `escWhile :: IO Bool -> IO () -> IO ()` (fixpoint on IORef state).
2. WL `Until[c, body]` exists in 13.3+; for compatibility the backend
   emits `While[!c, body]`.
3. C list iteration emits `for (size_t escI = 0; escI < l.len; escI++) {
   T x = l.items[escI]; ... }` over the shim list struct.
4. OC fast enumeration `for (T x in collection)` requires an
   NSArray-compatible collection; shim lists are emitted as NSArray.
5. See §4.

## 4. break/continue in paradigm-mismatch targets

- **Haskell**: bodies containing `exit repeat`/`next repeat` are wrapped
  in `escLoop :: (IO (Either a b) -> IO ())`-style callCC helper from the
  shim preamble. `exit repeat` → `escBreak`, `next repeat` → `escNext`.
  Grammatically valid GHC Haskell; monomorphic helpers are generated per
  loop site.
- **Common Lisp**: `exit repeat` emits `(loop do ... (loop-finish))` when
  the loop is a plain `loop`; `next repeat` wraps the body in
  `(block escBody ... (return-from escBody))` — grammatically valid in
  all implementations.
- **Wolfram / Matlab / C-family / all others**: native `Break[]`/`Continue[]`
  and `break`/`continue`.

## 5. Loop-variable naming collisions

Emitters generate loop temporaries (`escI`, `escTrip`, `escTern*`, ...)
with a per-function counter to avoid shadowing user identifiers; user
identifiers beginning with `esc` are rejected at parse time with a
naming-diagnostic (reserved-prefix rule, MATRIX-CORE.md §names).
