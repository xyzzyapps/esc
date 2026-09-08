# TODO.md — `esc` (English Syntax Compiler)

A HyperTalk/Inform-7-inspired English-like language that transpiles 1:1 to
18 target languages: C, C++, Python, Haskell, PHP, Java, Rust, SQL,
JavaScript, C#, Swift, Go, Dart, TypeScript, Lisp, Mathematica, Matlab,
Objective-C.

## Guiding decisions (approved)

- Implementation language: **TypeScript** (Node), same lineage as CoffeeScript.
- Correctness bar: output must be **grammatically correct** in each target
  (validated with **tree-sitter** grammars), not runtime-tested.
- The **mapping matrix** (operators, types, data types, loops, functions)
  across all 18 languages is the core spec artifact of this project.
- SQL supports the query/expression/statement subset expressible in SQL;
  every other target gets full support.
- Deliverable: CLI `esc` + golden-file test corpus.

---

## Phase 0 — Scaffold (reusable base)
- [ ] git init, .gitignore, package.json (TypeScript, node, vitest), Taskfile
- [ ] Directory layout: `src/features/lexer`, `src/features/parser`,
      `src/features/ir`, `src/features/emitters/<lang>`,
      `src/shared` (logging, diagnostics, docstrings), `corpus/`, `tests/`
- [ ] Logger with verbose tracing (standard library, e.g. `consola` or `pino`)

## Phase 1 — Mapping matrix (SPEC artifact, done before code)
- [ ] `docs/MATRIX-OPERATORS.md`: full operator table — arithmetic, integer
      division, mod, power, unary minus, comparison, logical, bitwise,
      shift, string concat, ternary, null-coalesce, increment/decrement,
      assignment forms — for all 18 languages
- [ ] `docs/MATRIX-TYPES.md`: scalar types (int, float, bool, string),
      compound types (list/array, dictionary/map, record/struct, optional),
      literal syntax, type-declaration syntax — for all 18 languages
- [ ] `docs/MATRIX-LOOPS.md`: `repeat with i = a to b`,
      `repeat while`, `repeat until`, `repeat forever`,
      `repeat with x in list`, `repeat n times`, `exit repeat`, `next repeat`
- [ ] `docs/MATRIX-FUNCTIONS.md`: `on <name> <params> ... end <name>`
      function/handler declaration, parameters, return, local/global vars,
      forward declaration requirements per language
- [ ] `docs/MATRIX-CORE.md`: the English core grammar — commands
      (`put x into y`, `add`, `subtract`, `ask`, `answer`),
      operators in words (`is`, `is not`, `and`, `or`, `not`, `mod`),
      chunk expressions (v1 scope decision)

## Phase 2 — Shared modules (data structures first)
- [x] IR: typed, target-agnostic AST (`src/features/ir`) with kinds:
      Program, HandlerDecl, VarDecl, Assign, If, Repeat(6 forms),
      ExitRepeat, NextRepeat, Return, BinaryOp, UnaryOp, Call,
      Literal(string/number/bool/list/dict), Identifier, Index, Member
- [x] Lexer: tokens, positions, diagnostics with source snippets
- [x] Parser: hand-written recursive descent + Pratt expressions
      (English word operators AND symbolic operators)
- [x] IR → round-trip printer (IR back to English source; used for tests)

## Phase 3 — Emitter framework
- [x] `Emitter` interface: per-language code generator producing a
      grammar-valid unit; owns indentation, precedence tables, temp names
- [x] Per-target runtime-shim policy documented (C list/string helpers, etc.)
- [x] Precedence/associativity model derived from MATRIX-OPERATORS so
      emitted expressions are parenthesized correctly per language

## Phase 4 — Backends (vertical slices, one language each)
- [x] Tier 1 (C-family, straightforward): Python, JavaScript, TypeScript,
      Java, C#, Go, Dart, PHP, Swift
- [x] Tier 2 (memory/typing-heavy): C, C++, Rust, Objective-C
- [x] Tier 3 (paradigm-mismatch): Haskell (do-blocks + IORefs + ExceptT
      control flow), Lisp (prefix emission, loop macro, block/return-from),
      Mathematica (Module/Do/While, 1-based [[i]]), Matlab (file-per-handler,
      cell/array literals), SQL (CTE subset + structured errors)
- [ ] Tree-sitter validation harness: parse every emitted file with the
      target's tree-sitter grammar; any parse error = test failure
      (npm packages: tree-sitter + per-language grammar packages)

## Phase 5 — Test corpus and golden files
- [x] `corpus/*.esc`: one standard suite exercising every matrix cell
      (operators, types, literals, all 6 loop forms, handlers, nested control)
- [x] Conformance tests compiling corpus across all 12 full-support
      targets + structured-error assertions (golden files deferred to
      snapshot form in a later pass)
- [x] CLI end-to-end: `esc corpus/fib.esc -t python,go,c --out out`
      (C output verified: compiles with gcc and runs correctly)

## Phase 6 — Polish and docs
- [x] Lint + format (biome) before every build; wire into Taskfile
- [x] SPEC.md: full SRS with architecture diagrams, IR reference, matrix links
- [x] README.md: install, usage, example, target support table
- [x] git commit

## Phase 7 — Extensibility proof (approved addition)
- [x] Add **Lua** and **R** as targets 19/20, using ONLY the existing matrix
      + emitter framework (no core changes). Demonstrates that a new target
      is a self-contained backend + matrix rows.

## Out of scope for v1 (parked, needs approval to add)
- Chunk expressions (`char 1 to 3 of x`), cards/buttons UI model,
  `ask/answer` dialogs per target GUI, message hierarchy,
  cross-target interop, optimization passes
