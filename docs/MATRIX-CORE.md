# MATRIX-CORE.md — The esc core language (English grammar)

Normative definition of the source language itself. This is what the
lexer and parser implement, and what MATRIX-OPERATORS/TYPES/LOOPS/FUNCTIONS
lower per target. Target-specific deltas for Lua and R live in
[MATRIX-PHASE7.md](MATRIX-PHASE7.md); the original 18 targets are covered by
the other matrix documents.

## 1. Lexical rules

| Rule | Definition |
|---|---|
| Statements | one per line (preferred), or separated by `;` on a line |
| Case sensitivity | keywords case-insensitive (`Put 1 into x` ≡ `put 1 into x`); identifiers case-SENSITIVE |
| Identifiers | `[A-Za-z_][A-Za-z0-9_]*`; leading `esc` prefix is RESERVED for emitter temporaries (parse-time error) |
| Comments | `--` to end of line, or `#` to end of line; `(* ... *)` block |
| Integer literal | `[0-9]+`, optional `-` |
| Real literal | digits with `.` or exponent (`1e3`, `3.5`) |
| String literal | double quotes `"..."`; escapes `\n \t \\ \"`; no interpolation in v1 |
| Boolean literals | `true`, `false` |
| Line continuation | trailing `\` continues the statement |

## 2. Program structure

```
-- comments allowed anywhere
global g as integer                 -- optional globals section
on main                             -- entry point; required for runnable programs
  put 5 into g
  put sayHello("world") into message
  answer message                    -- print/show
end main

on sayHello who as string returns string
  return "hello, " & who
end sayHello
```

- `on main` is the program entry; targets with a `main`-function concept
  emit `main` (C, C++, Java wrapper `main`, Rs `fn main`, Go `func main`,
  Sw `@main`, Dart `main`, C# `Main`, OC `main`, Matlab `main.m` script);
  script-style targets (Py, JS, PHP, TS, CL, WL) emit top-level statements
  from `main` in source order. SQL: `main` is the query script.
- Handlers, globals, and `main` may appear in any order.

## 3. Statements (command grammar)

| Statement | Forms |
|---|---|
| put | `put <expr> into <target>` (also `after`/`before` = append/prepend for strings and lists) |
| arithmetic cmds | `add e to t`, `subtract e from t`, `multiply t by e`, `divide t by e` |
| assign (sugar) | `t = e` (single `=`, never `==`) |
| if | `if <cond> then <stmt>` (one-line) or `if <cond>` newline ... [`else if <cond>` ...] [`else` ...] `end if` |
| repeat | six forms + `exit repeat` + `next repeat` (MATRIX-LOOPS) |
| local/global | `local x`, `local x as T`, `global g` |
| return | `return`, `return <expr>` |
| exit | `exit repeat`, `exit main` (early return) |
| ask | `ask "prompt"` → yields string response (I/O, §6) |
| answer | `answer <expr>` → display/print (I/O, §6) |
| call | `handlerName(args...)` or `handlerName with (args...)` |

## 4. Expressions

- Primary: literals, identifiers, parenthesized expressions, calls,
  index `xs[0]` (**0-based** everywhere, including Matlab/WL emission ¹),
  member `rec.field`.
- Operators: symbolic (§10 of MATRIX-OPERATORS for precedence) and word
  synonyms (§9 there).
- Word `&` = string concat; word `mod`, `div` = integer ops.
- Conditional expression: `if c then a else b` (lowest precedence).

1. esc indexes are ALWAYS 0-based. Matlab and WL are natively 1-based:
   the emitter adds 1 to every index expression (`xs[(i) + 1]`), with
   the original expression parenthesized. R and Lua are also 1-based;
   their backends distinguish list indices (shifted) from dictionary keys
   (raw) - see MATRIX-PHASE7.md §5. The corpus tests this row
   explicitly. Negative indices are a runtime-domain concern: esc
   forbids them statically only when provable; otherwise emitted as-is
   (native behavior applies).

## 5. Type annotations

```
local n as integer
local xs as list of integer
local m as dictionary of string to integer
local r as record with (name as string, age as integer)
local o as optional of real
on f a as real, b as list of string returns boolean
```

Records: `record with (field as T, ...)`; construction:
`record name: "ada", age: 30`? — v1 syntax: `make record name "ada", age 30`;
member access `r.name`; record literals only with all fields specified.

## 6. I/O commands (ask / answer)

`answer` = print; `ask` = read line (string). Mapping:

| Target | `answer e` | `ask "p"` (string result) |
|---|---|---|
| C | shim `esc_print(...)` (printf-based) | shim `esc_readline("p")` |
| C++ | `std::cout << e << std::endl;` | shim `esc_readline` |
| Py | `print(e)` | `input("p")` |
| Hs | `print e` (IO) | shim `esc_ask "p"` (putStr + getLine) |
| PHP | `echo $e, PHP_EOL;` | shim `readline("p")` |
| Java | `System.out.println(e);` | shim `escReadLine("p")` (Scanner) |
| Rs | `println!("{}", e);` | shim `esc_ask("p")` |
| SQL | **error**: no I/O | error |
| JS | `console.log(e);` | `prompt("p")` (browser) / shim note ¹ |
| C# | `Console.WriteLine(e);` | `Console.ReadLine()` (prompt printed separately) |
| Sw | `print(e)` | shim `readLine()` |
| Go | `fmt.Println(e)` | shim `escAsk` (bufio) |
| Dart | `print(e);` | shim `stdin.readLineSync()` |
| TS | `console.log(e);` | as JS |
| CL | `(format t "~&~a~%" e)` | shim `(esc-ask "p")` |
| WL | `Print[e]` | error ² |
| M | `disp(e)` / `fprintf('%s\n', e)` | `input('p', 's')` |
| OC | shim `esc_print` | shim `esc_readline` |
| Lua | `print(e)` | shim `esc_ask("p")` (`io.write` + `io.read`) |
| R | `print(e)` | `readline(prompt = "p")` |

1. Node has no `prompt`; the JS/TS backend emits a shim that throws
   "ask not supported in this runtime" — grammatically valid, clearly
   failing only when executed (per the grammar-first contract).
2. WL is not an interactive-console target; `ask` is a compile-time
   error for WL.

## 7. The SQL backend contract (subset)

SQL is a declarative language; the SQL backend supports ONLY:

| esc construct | SQL lowering |
|---|---|
| scalar constants and expressions (§MATRIX-OPERATORS) | `SELECT <expr>` |
| `local x = expr` | CTE: `WITH x AS (SELECT <expr>)` chained |
| conditional expression | `CASE WHEN ... END` |
| string ops (`contains`, `starts with`, concat `\|\|`) | SQL equivalents (MATRIX-OPERATORS §5) |
| `record` used as table | `CREATE TABLE` |
| queries over records | `SELECT ... FROM ... WHERE` (v2; v1 raises "not yet implemented" with a precise span) |
| handlers, loops, I/O, lists, dicts | compile-time error naming the construct and location |

Rule: the SQL backend NEVER emits grammatically invalid SQL; anything
outside the subset is a structured compile-time error.

## 8. Reserved words (cannot be identifiers)

put into after before add subtract multiply divide if then else end
repeat while until forever times with in by exit next local global
return on ask answer to from and or not mod div as of record make
contains starts ends true false missing is equals at least most the
power than less greater equal integer real boolean string list
dictionary optional band bor bxor bnot

(`starts with` / `ends with` are two-word operators; `ends` reserved to
keep lexing simple. Type names and bitwise word-operators are keywords.)

## 9. Naming conventions per target

- esc identifiers are emitted VERBATIM (no case conversion) — this keeps
  the 1:1 contract auditable: for any emitted identifier, grep the esc
  source and find the same name.
- Targets with convention linters (Rust snake_case, Go, Matlab function
  file names) are silenced via allow-attributes (`#![allow(non_snake_case)]`)
  or naming is preserved (Go is case-sensitive and fine; Matlab file name
  = handler name verbatim).
- Emitter temporaries all start `esc` (reserved prefix, §1).

## 10. Diagnostics contract

Every compile error names: file, line, column, the offending construct,
and the nearest valid alternative. Example:
`demo.esc:4:3 unknown word 'repaet' — did you mean 'repeat'?`
