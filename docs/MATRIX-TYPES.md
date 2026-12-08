# MATRIX-TYPES.md — Type system, literal syntax, and declaration syntax

Normative. esc has 9 primitive/compound types. Every target receives a
mapping for the type, its literal syntax, and its declaration syntax. The
original 18 targets are in the tables below; Lua and R are in
[MATRIX-PHASE7.md](MATRIX-PHASE7.md) §2.

## 1. The esc type universe

| esc type | Meaning |
|---|---|
| `integer` | 64-bit signed |
| `real` | IEEE 754 binary64 |
| `boolean` | true/false |
| `string` | immutable Unicode text |
| `list of T` | ordered, growable, mixed allowed (dyn) or homogeneous |
| `dictionary of K to V` | key→value map, insertion-ordered where possible |
| `record` | named fields, value semantics |
| `optional of T` | T or nothing |
| `missing` | the absent value (unit-ish; result of failed lookups) |

Inference: esc infers types from literals and handlers; explicit
annotation: `local count as integer`, `local names as list of string`,
`local price as optional of real`.

## 2. Scalar type mapping

| esc | C | C++ | Py | Hs | PHP | Java | Rs | SQL | JS | C# | Sw | Go | Dart | TS | CL | WL | M | OC |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| `integer` | `long long` | `std::int64_t` | `int` ¹ | `Integer` | `int` | `long` | `i64` | `INTEGER` | `number` ² | `long` | `Int` | `int64` | `int` | `number` ² | `integer` | `Integer` | `int64` | `long long` |
| `real` | `double` | `double` | `float` | `Double` | `float` | `double` | `f64` | `REAL` | `number` | `double` | `Double` | `float64` | `double` | `number` | `double-float` | `Real` | `double` | `double` |
| `boolean` | `bool` (stdbool) | `bool` | `bool` | `Bool` | `bool` | `boolean` | `bool` | `INTEGER` 0/1 | `boolean` | `bool` | `Bool` | `bool` | `bool` | `boolean` | `boolean` (t/nil) | `True/False` | `logical` | `BOOL` |
| `string` | `EscStr` shim ³ | `std::string` | `str` | `String` | `string` | `String` | `String` | `TEXT` | `string` | `string` | `String` | `string` | `String` | `string` | `string` | `String[""]` | `string` ⁴ | `NSString*` shim |
| `missing` | shim `ESC_MISSING` | `std::nullopt` | `None` | `Nothing` (in Maybe) | `null` | `null` | `None` | `NULL` | `null` | `null` | `nil` | `nil` | `null` | `null` | `nil` | `Missing[]` | `missing` | `nil` |

1. Python ints are arbitrary-precision; esc integer semantics are a
   subset, so emission is direct.
2. JS/TS `number` is binary64 — integers above 2^53 lose precision; the
   type checker warns when an integer literal exceeds 2^53.
3. C and OC strings use the generated shim (`EscStr` = `const char*` +
   helpers in `esc_shim.h`).
4. Matlab uses double-quoted `string` (R2017a+); char arrays are not
   emitted.

## 3. Compound type mapping

| esc | C | C++ | Py | Hs | PHP | Java | Rs | SQL | JS | C# | Sw | Go | Dart | TS | CL | WL | M | OC |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| `list of T` | `EscList` shim | `std::vector<T>` | `list[T]` | `[T]` | `array` | `List<T>` (`ArrayList`) | `Vec<T>` | error ¹ | `T[]` | `List<T>` | `[T]` | `[]T` | `List<T>` | `T[]` | `list` | `List` `{}` | `cell` / `T[]` ² | `NSArray<T>*` |
| `list` (dynamic/mixed) | `EscList` shim | `std::vector<EscVal>` shim | `list` | `[EscVal]` shim | `array` | `List<Object>` | `Vec<EscVal>` shim | error | `Array` | `List<object>` | `[Any]` | `[]any` | `List<dynamic>` | `any[]` | `list` | `List` | `cell` | `NSArray*` |
| `dictionary of K to V` | `EscDict` shim | `std::unordered_map<K,V>` | `dict[K, V]` | `Map K V` (Data.Map) | `array` | `HashMap<K,V>` | `HashMap<K,V>` | error | `Map<K,V>` | `Dictionary<K,V>` | `[K: V]` | `map[K]V` | `Map<K,V>` | `Map<K,V>` / `Record<K,V>` | `hash-table` | `Association` `<||>` | `containers.Map` | `NSDictionary<K,V>*` |
| `record` | `struct` | `struct` | `@dataclass` ³ | `data` | class | `record` | `struct` | `CREATE TABLE` ⁴ | class / object literal | `record` | `struct` | `struct` | `class` | `interface` | `defstruct` | `Association` | `struct` | struct or `@interface` |
| `optional of T` | `T*` shim (NULL) | `std::optional<T>` | `T \| None` | `Maybe T` | `?T` / `null` | `Optional<T>` | `Option<T>` | `T` + `NULL` | `T \| null` | `T?` | `T?` | `*T` | `T?` | `T \| null` | `T or nil` | `T or Missing` | `T or missing` | `T*` (nil) |

1. SQL has no container values; the SQL backend reports a compile-time
   error for list/dict/record use. (Aggregate results via SELECT are the
   intended SQL idiom; see MATRIX-CORE.md §SQL.)
2. Matlab: homogeneous numeric lists → arrays (`[1 2 3]`); mixed or
   non-numeric → cell arrays; the backend decides per inferred type.
3. Python records are emitted as `@dataclass` in the preamble region.
4. SQL records map onto tables; the SQL backend emits `CREATE TABLE`
   when a record is used in query context only.

## 4. Literal syntax

| esc literal | C | C++ | Py | Hs | PHP | Java | Rs | SQL | JS | C# | Sw | Go | Dart | TS | CL | WL | M | OC |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| integer `42` | `42` | `42` | `42` | `42` | `42` | `42L` | `42` | `42` | `42` | `42` | `42` | `42` | `42` | `42` | `42` | `42` | `42` | `42` |
| integer `-7` | `-7` | `-7` | `-7` | `-7` | `-7` | `-7L` | `-7` | `-7` | `-7` | `-7` | `-7` | `-7` | `-7` | `-7` | `-7` | `-7` | `-7` | `-7` |
| real `3.5` | `3.5` | `3.5` | `3.5` | `3.5` | `3.5` | `3.5` | `3.5` | `3.5` | `3.5` | `3.5` | `3.5` | `3.5` | `3.5` | `3.5` | `3.5d0` | `3.5` | `3.5` | `3.5` |
| real exponent `1e3` | `1e3` | `1e3` | `1e3` | `1e3` | `1.0e3` | `1e3` | `1e3` | `1e3` | `1e3` | `1e3` | `1e3` | `1e3` | `1e3` | `1e3` | `1d3` | `1*^3` ¹ | `1e3` | `1e3` |
| boolean true | `true` | `true` | `True` | `True` | `true` | `true` | `true` | `1` | `true` | `true` | `true` | `true` | `true` | `true` | `t` | `True` | `true` | `YES` |
| boolean false | `false` | `false` | `False` | `False` | `false` | `false` | `false` | `0` | `false` | `false` | `false` | `false` | `false` | `false` | `nil` | `False` | `false` | `NO` |
| string `"hi\n"` | `"hi\n"` | `"hi\n"` | `"hi\n"` | `"hi\n"` | `"hi\n"` | `"hi\n"` | `"hi\n"` | `'hi' || chr(10)` ² | `"hi\n"` | `"hi\n"` | `"hi\n"` | `"hi\n"` | `"hi\n"` | `"hi\n"` | `"hi\n"` | `"hi\n"` | `"hi" + newline` | `@"hi\n"` |
| list `[1, 2, 3]` | shim `esc_list(3, ...)` | `{1, 2, 3}` | `[1, 2, 3]` | `[1, 2, 3]` | `[1, 2, 3]` | `List.of(1L, 2L, 3L)` | `vec![1, 2, 3]` | error | `[1, 2, 3]` | `new List<long>{1,2,3}` ³ | `[1, 2, 3]` | `[]int64{1, 2, 3}` | `[1, 2, 3]` | `[1, 2, 3]` | `'(1 2 3)` ⁴ | `{1, 2, 3}` | `{1; 2; 3}` ⁵ | `@[@1, @2, @3]` |
| dict `{"a": 1}` | shim `EscDict_lit(1, "a", "1")` ⁷ | `std::unordered_map<std::string, V>{{"a", 1}}` ⁶ | `{"a": 1}` | `Map.fromList [("a",1)]` | `["a" => 1]` | `Map.of("a", 1)` | `HashMap::from([("a",1)])` | error | `new Map([["a",1]])` | `new Dictionary<object, object>{["a"]=1}` | `["a": 1]` | `map[any]any{"a": 1}` | `{"a": 1}` | `{ "a": 1 }` | shim `make-hash-table` | `<|"a" -> 1|>` | `containers.Map({'a'},{1})` | `@{"a": @1}` |

1. WL: `1*^3` = 1×10³. Plain `1e3` in WL is symbol multiplication; the
   WL backend MUST translate exponent literals.
2. SQL strings have no escape sequences (SQLite); newline is emitted via
   `|| chr(10)` concatenation, quotes doubled `''`.
3. C# integer list literals: element suffix `L` per integer mapping.
4. CL: quoted list literal for constants; `(list 1 2 3)` when elements
   are non-constant expressions.
5. Matlab column cell `{1; 2; 3}` preserves 1-based ordered semantics;
   numeric homogeneous lists use `[1, 2, 3]`.
6. C++ dict literals are emitted as initializer-list construction of the
   declared/annotated `unordered_map`; the value type is inferred from the
   entries (`std::string` / `long long` / `double` / `std::any`) and numeric
   values are coerced with `std::to_string` when the declared value type is
   string. Keys must be string literals.
7. C dict shim is string→string (EscDict in `esc_shim.h`): keys must be
   strings; integer/real/boolean values are stringified at runtime with
   `esc_int_to_str` / `esc_real_to_str` / ternary. Typed dict values land
   with the type checker.

## 5. Variable declaration syntax

esc: `local x` / `local x as T` / `global g` / `local xs as list of integer`.

| Target | local with type | local without type (inferred) | global |
|---|---|---|---|
| C | `long long x = <init>;` | error (C needs types; init-literal inference allowed) | file-scope definition + `extern` decl ¹ |
| C++ | `std::int64_t x = <init>;` | `auto x = <init>;` | namespace-scope definition ¹ |
| Py | `x: int = <init>` | `x = <init>` | module level ² |
| Hs | `x :: T` + `x <- ...` / IORef | `x <- ...` | top-level `Global` IORef in shim module ² |
| PHP | `$x = <init>;` (typed: `int $x` params only) | `$x = <init>;` | `global $x;` in scope / top-level ² |
| Java | `long x = <init>;` | `var x = <init>;` | static field of wrapper class ² |
| Rs | `let x: i64 = <init>;` | `let x = <init>;` | `static`/`thread_local!` shim ² ³ |
| SQL | n/a (CTE names) | `WITH x AS (...)` | n/a |
| JS | `let x = <init>;` | `let x = <init>;` | module-scope `let` ² |
| C# | `long x = <init>;` | `var x = <init>;` | static field of wrapper class ² |
| Sw | `var x: Int = <init>` | `var x = <init>` | top-level `var` ² |
| Go | `var x int64 = <init>` | `x := <init>` | package `var` ² |
| Dart | `int x = <init>;` | `var x = <init>;` | top-level ² |
| TS | `let x: number = <init>;` | `let x = <init>;` | module-scope `let` ² |
| CL | `(let ((x <init>)) ...)` | same | `(defparameter *x* <init>)` ² |
| WL | `Module[{x = <init>}, ...]` | same | `Global\`x` assignment ² |
| M | `arguments: x (1,1) int64 = <init> block ⁷ / x = <init>;` | `x = <init>;` | `global x` declared in each function using it ² |
| OC | `long long x = <init>;` | error (init-literal inference allowed) | file-scope `static` ¹ |

1. C/C++/OC globals are hoisted to a definitions section at the top of
   the emitted file, in declaration order.
2. Globals become module/class/namespace-level declarations in source
   order; Haskell globals are `IORef`s created in the shim module.
3. Rust globals with interior mutability use `Mutex<T>`/`thread_local!`
   from the shim; `put` on a global lowers to `.lock().unwrap() = v`.
7. Matlab typed locals use an `arguments` block only for parameters;
   plain locals are untyped assignments.

## 6. Type-conversion operators

esc: `x as integer`, `x as real`, `x as string`, `x as boolean`.

| esc | C | C++ | Py | Hs | PHP | Java | Rs | SQL | JS | C# | Sw | Go | Dart | TS | CL | WL | M | OC |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| `as integer` (from real: truncate) | `(long long)a` | `(std::int64_t)a` | `int(a)` | `truncate a` ¹ | `(int)$a` | `(long)a` | `a as i64` | `CAST(a AS INTEGER)` | `Math.trunc(a)` | `(long)a` | `Int(a)` ¹ | `int64(a)` | `a.toInt()` | `Math.trunc(a)` | `(truncate a)` | `IntegerPart[a]` | `int64(a)` | `(long long)a` |
| `as real` | `(double)a` | `(double)a` | `float(a)` | `realToFrac a` | `(float)$a` | `(double)a` | `a as f64` | `CAST(a AS REAL)` | `a * 1.0` | `(double)a` | `Double(a)` | `float64(a)` | `a.toDouble()` | `a * 1.0` | `(coerce a 'double-float)` | `N[a]` | `double(a)` | `(double)a` |
| `as string` | shim `esc_str(a)` | `std::to_string(a)` ² | `str(a)` | `show a` | `(string)$a` | `String.valueOf(a)` | `a.to_string()` | `CAST(a AS TEXT)` | `String(a)` | `a.ToString()` | `String(a)` | `strconv.FormatInt64(a)` ³ | `a.toString()` | `String(a)` | `(princ-to-string a)` | `ToString[a]` | `string(a)` | shim `esc_str(a)` |
| `as boolean` | `(a != 0)` ⁴ | `(bool)a` | `bool(a)` ⁴ | odd shim ⁴ | `(bool)$a` | `a != 0L` ⁴ | `a != 0` ⁴ | `a != 0` | `Boolean(a)` ⁴ | `Convert.ToBoolean(a)` ⁴ | `a != 0` ⁴ | `a != 0` ⁴ | `a != 0` ⁴ | `Boolean(a)` ⁴ | `(and a t)` ⁴ | `TrueQ[a] != True` shim ⁴ | `logical(a)` ⁴ | `(a != 0)` ⁴ |
| string→number | shim `esc_atof` | `std::stod(a)` | `float(a)` | `read a :: Double` | `(float)$a` | `Double.parseDouble(a)` | `a.parse::<f64>()` shim | `CAST(a AS REAL)` | `Number(a)` | `double.Parse(a)` | `Double(a)!` ⁵ | `strconv.ParseFloat(a, 64)` | `double.parse(a)` | `Number(a)` | `(read-from-string a)` shim | `ToExpression[a]` shim | `str2double(a)` | shim |

1. Haskell `truncate` for Double→Integer.
2. C++ `to_string` for bools gives `1`/`0`; the backend post-processes
   boolean-to-string via a ternary to emit `true`/`false` words where esc
   semantics demand them (esc `1 as string` is `"1"`, `true as string` is
   `"true"`).
3. Go string conversion is type-specific; the backend picks
   `FormatInt`/`FormatFloat` per operand type.
4. esc numeric→boolean is `a != 0` (esc has no truthiness); string→boolean
   is a compile-time error.
5. Swift forced unwrap is emitted only when the parse failure mode is
   declared `missing`-checked by the type checker; otherwise the shim
   `esc_parse_double` is used.
