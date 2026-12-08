# esc — English Syntax Compiler

An English-like programming language (inspired by HyperTalk and Inform 7)
that transpiles **1:1** to **20 target languages**, CoffeeScript-style:

> **C, C++, Python, Haskell, PHP, Java, Rust, SQL, JavaScript, C#, Swift,
> Go, Dart, TypeScript, Common Lisp, Mathematica, Matlab, Objective-C,
> Lua, R**

Every operator, type syntax, loop construct, and function-declaration form
in the source language has exactly one well-defined lowering per target,
specified in the matrix documents under [`docs/`](docs/).

## Example

Source (`corpus/fib.esc`):

```
on fib n as integer returns integer
  if n is less than 2 then
    return n
  end if
  return fib(n - 1) + fib(n - 2)
end fib

on main
  repeat with i = 0 to 10
    answer fib(i)
  end repeat
end main
```

Compile to Python, Go, and C:

```
npx tsx src/features/cli/main.ts corpus/fib.esc -t python,go,c --out out
```

The Python output:

```python
def fib(n: int) -> int:
    if n < 2:
        return n
    return fib(n - 1) + fib(n - 2)

for i in range(0, 10 + 1):
    print(fib(i))
```

The C output compiles with gcc and runs correctly (asserted by
`tests/c-smoke.test.ts`, which compiles and executes `corpus/fib.esc` when
gcc is available):

```
0 1 1 2 3 5 8 13 21 34 55
```

## Getting started

```bash
npm install
npm run build      # tsc
npm test           # vitest: unit, corpus, grammar, round-trip, CLI and gcc smoke
npm run lint       # biome
```

Run the compiler:

```bash
npx tsx src/features/cli/main.ts <file.esc> -t <targets> [--out dir] [--list] [--verbose]
# e.g.
npx tsx src/features/cli/main.ts corpus/demo.esc -t python,rust,lua --out out
```

Import target code back to English (and measure coverage):

```bash
npx tsx src/features/cli/main.ts mycode.py --from python
npx tsx src/features/cli/main.ts a.py b.py --from python --report
```

`--report` prints the acceptance rate (100% of grammar-valid files) plus the
unmodeled spans per concept id, so partial imports are visible, never silent.

Targets with limited support (SQL: query/CTE subset only) fail with
**structured compile-time errors** — never with invalid emitted code.

## The language (quick reference)

```
global counter as integer = 0

on main
  put ask "your name? " into who        -- input
  answer "hello, " & who                -- print

  local xs as list of integer = [1, 2, 3]
  repeat with x in xs                   -- for-each
    put x as real into xf
  end repeat

  repeat with i = 1 to 10               -- inclusive range
    if i mod 2 is 0 then next repeat
    add i to counter
  end repeat

  repeat while counter < 100            -- also: repeat until c,
    exit repeat                         -- repeat forever, repeat n times
  end repeat

  if s starts with "a" then             -- and/or/not, contains, ends with
    answer "yes"
  else if s contains "b" then
    answer "maybe"
  else
    answer "no"
  end if

  put 7 div 2 into q                    -- truncating integer division
  put 7 mod 2 into r                    -- dividend-sign remainder
  put 2 ^ 10 into p                     -- real power
  put a band b into w                   -- bitwise: band bor bxor bnot
  put (if c then 1 else 2) into t       -- conditional expression

  local cfg as dictionary of string to string = {"a": 1, "b": 2}
  answer cfg["a"]                       -- dict read
  put 9 into cfg["c"]                   -- dict index-put
end main
```

## Architecture

```
source → lexer → parser → typed IR → BaseEmitter (precedence-driven
parenthesization) → per-target backend → emitted files
```

See [`SPEC.md`](SPEC.md) for the full SRS and
[`docs/MATRIX-*.md`](docs/) for the normative per-target mapping tables
(operators, types, loops, functions, core grammar).

## Project layout

```
src/features/lexer/      tokens
src/features/parser/     recursive descent + Pratt
src/features/ir/         typed AST + round-trip printer
src/features/concepts/   concept hub: packets, fidelity, normalization N
src/features/importers/  target → esc (python, javascript, go) + registry,
                         batch coverage
src/features/emitters/   base/ + one module per target + registry
src/features/cli/        esc command line
src/index.ts             public library entry point
src/shared/              logger, diagnostics
corpus/                  test programs
scripts/                 golden generator, tree-sitter runner, import dumps
tests/                   unit + conformance + corpus + grammar + round-trip
docs/                    normative mapping matrices (+ MATRIX-PHASE7.md for
                         Lua/R) + CONCEPTS.md
```

## Adding a target

A new target needs a backend module, one `register()` call, an entry in the
`TargetId` union (`emitters/emitter.ts`), and its matrix rows (or a section
in MATRIX-PHASE7.md-style doc) — no core changes. Lua and R were added
exactly this way (see `tests/emitters/phase7.test.ts`).

## Status

v1.2 (hardened): 20 targets, 322 tests green, concept-model hub
(docs/CONCEPTS.md) with three round-trip importers — every corpus program
emitted to python, javascript, and go re-imports IR-identically (tier A);
unmodeled target constructs verbalize with flagged fidelity or structured
errors (tier B). Plus v1.1: tree-sitter grammar harness, dictionary
literals, C/OC shims.

Importer coverage is now 100% syntactic acceptance: any grammar-valid file
imports without throwing (unmodeled spans are skipped and reported in
tolerant mode; strict mode still raises), through the batch API
(`importFiles`) exposed from the library entry point `src/index.ts`.

The hardening pass fixed: R dictionary indexing, `not`, descending ranges
and div/mod; Lua list indexing, div/mod, `not`-equivalent `!=`, string
operators and nil-only coalesce; list `put after/before` on JS/TS/Python/
Lua/R; exact Python integer div/mod; single-evaluation coalesce; CLI
`--list`/target validation/shebang; packaging (`files`, `prepublishOnly`,
dev-only grammars, `.npmrc`); caret alignment; CRLF continuation; `is not`
as one operator; index/member assignment sugar; handler end-name checking;
"did you mean" keyword suggestions. Known gaps are listed in SPEC.md §6 and
TODO.md.

## Credits

- **AI credit: GLM-5.3-Flash** — GLM-5.3-Flash was the AI used to design and
  build esc (language, architecture, all 20 backends, importers, and tests).
- Grammar parsing for the validation harness and importers is powered by
  [tree-sitter](https://tree-sitter.github.io/) grammars.
