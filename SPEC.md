# SPEC.md — esc (English Syntax Compiler)

Software Requirements Specification. This document is the reference for any
future agent working on the project. Normative matrix documents live in
`docs/`; this file links them and defines the architecture.

## 1. Purpose

esc is a CoffeeScript-style transpiler: it compiles an English-like,
HyperTalk/Inform-7-inspired source language into 20 target languages with a
1:1 mapping of every operator, type, loop, and function-declaration form.

Target languages: C, C++, Python, Haskell, PHP, Java, Rust, SQL, JavaScript,
C#, Swift, Go, Dart, TypeScript, Lisp (Common Lisp), Mathematica, Matlab,
Objective-C, **Lua, R** (added in Phase 7 as the extensibility proof).

**Correctness contract**: emitted code must be *grammatically valid* in each
target (self-consistent, parseable). Runtime behavior is the matrix's
responsibility; each test asserts the specific lowering decisions, and the
C output is additionally compiled and executed with gcc as a smoke proof.

## 2. Architecture

(v1.2) Three layers per docs/CONCEPTS.md: the **concept model** (the typed
IR plus the packet registry and normalization N in
`src/features/concepts/`) is the hub; esc is one rendering of it (the
printer); the 20 backends are the other renderings. **Importers**
(`src/features/importers/`) lower target code back into the model — tier A
is the machine-checked round-trip contract
`N(IR(import(E(p)))) == N(IR(p))`; tier B is flagged-fidelity verbalization
of arbitrary target code (tolerant mode skips unmodeled spans and reports
them; strict mode raises structured `UnmodeledError` naming the packet id).
Importers are registered in `importers/registry.ts` and driven in batch by
`importers/coverage.ts`; `src/index.ts` is the public library entry point
(published through the package `exports`).

```
                         ┌──────────────────────────────────────┐
 .esc source ──► Lexer ─►│ Parser (recursive descent + Pratt)   │
                         │ src/features/lexer, parser           │
                         └──────────────┬───────────────────────┘
                                        │ typed IR (src/features/ir)
                         ┌──────────────▼───────────────────────┐
                         │ BaseEmitter (src/features/emitters/  │
                         │   base/expr.ts)                      │
                         │  - operator specs (form + precedence)│
                         │  - precedence-driven parenthesization│
                         │  - ident/funcIdent/member/index hooks│
                         ├──────────────┬───────────────────────┤
                         │ CBraceEmitter│ (brace+semicolon base)│
                         └──────┬───────┴───────────┬───────────┘
        ┌───────────────────────┼───────┬───────────┼──────────────────┐
        ▼                       ▼       ▼           ▼                  ▼
   tier1 backends          tier2 (C,C++,  tier3 (Haskell,Lisp,  phase7 (Lua, R)
   (Py,JS,TS,Java,C#,      Rust,ObjC)     WL,Matlab,SQL)
   Go,Dart,PHP,Swift)      shims/prototypes  paradigm lowering
        └───────────────────────┴───────┴───────────┴──────────────────┘
                                        │ EmittedFile[]
                         ┌──────────────▼───────────────────────┐
                         │ CLI (src/features/cli/main.ts)       │
                         │ esc file.esc -t py,go,c --out dir    │
                         └──────────────────────────────────────┘
```

### 2.1 Frontend
- **Lexer** (`lexer/lexer.ts`): case-insensitive keywords, case-sensitive
  identifiers, reserved `esc` prefix, comments (`--`, `#`, `(* *)`),
  string escapes, line continuation, greedy punctuation.
- **Parser** (`parser/parser.ts`): statements by keyword dispatch; Pratt
  expression parser driven by MATRIX-OPERATORS §10 precedence; word
  operators (`is greater than or equal to`, `to the power of`,
  `starts with`, `or else`, `band`/`bxor`...); trailing `then` opens
  blocks; implicit `main` from top-level statements.

### 2.2 IR (`ir/nodes.ts`)
Typed, target-agnostic AST. 9 statement kinds per statement list in
MATRIX-CORE §3; 6 loop forms; 16 expression kinds; `bigint` integer
literals for 64-bit fidelity. `ir/printer.ts` renders IR back to English
(round-trip tested).

### 2.3 Emitter framework
- **BaseEmitter**: per-target operator table (`infix`/`method`/`call`
  forms with optional `swap`), per-target unary table, precedence-driven
  parenthesization (`emitExpr(e, minPrec)`), hooks: `ident`, `funcIdent`,
  `memberAccess`, `indexForm`, `memberForm`, `methodCall`, custom binary/
  unary lowerings, conditional-expression and coercion handlers, shim
  preamble accumulation, `esc`-prefixed temporaries.
- **CBraceEmitter**: shared brace-and-semicolon statement layer; config
  object per backend (int/real/bool/string type names, declare form,
  forEach/range/times heads, print, pow, divideForm, casts, ask, zero
  values); `handlerSignature` hook for return-type placement.

### 2.4 Backends (one module per target, `emitters/<target>/`)
See `docs/MATRIX-*.md` for the authoritative per-target decisions.
Highlights: C/ObjC printf-format inference via declaration tracking and a
generated `esc_shim.h`; Rust Mutex globals; Java/C# wrapper classes;
Haskell IORef/do-block lowering with read-hoisting and ExceptT break/
continue; Lisp `loop` macro + `block`; Mathematica `Module`/`Do`;
Matlab file-per-handler; SQL CTE-chain subset with structured errors;
Lua goto-continue; R 1-based index shifting with list-vs-dictionary tracking,
`esc_seq` inclusive ranges, and `esc_idiv`/`esc_mod` exact shims (see
`docs/MATRIX-PHASE7.md`).

### 2.5 Registry (`emitters/registry.ts`)
`register(target, factory)` + `getEmitter(target)`. Adding a target =
new backend module + one `register` line + an entry in the `TargetId` union
(`emitter.ts`) + matrix rows (demonstrated by Lua/R).

## 3. CLI

```
npx tsx src/features/cli/main.ts [sources...] [-t t1,t2,...] [--out dir] [--list] [--verbose]
npx tsx src/features/cli/main.ts file.py [more.py...] --from python [--report]
```

Emit mode takes exactly one `.esc` source. Import mode (`--from <target>`)
accepts many target-language files, prints English per file, and with
`--report` prints the coverage table instead (files accepted, modeled
statements, unmodeled spans per concept id). `--list` works without a source
file and prints the registered targets. Unknown target ids are rejected with
the registered list (never a raw registry error). `--verbose` (or
`ESC_VERBOSE=1`) enables debug traces. The published bin has a shebang and
reads its version from package.json.

Emit outputs to `<out>/<target>/<files>`; errors print `file:line:col` with
a caret snippet and exit non-zero. Verified: `corpus/fib.esc -t python,go,c`
produces working output (the C file compiles with gcc and prints the
correct Fibonacci sequence in `tests/c-smoke.test.ts`).

## 4. Requirements traceability

| Requirement | Where |
|---|---|
| Every operator mapped 1:1 × 20 | `docs/MATRIX-OPERATORS.md`, backend `setOp` tables |
| All type/data-type syntax | `docs/MATRIX-TYPES.md`, backend `typeOf`/zero/literals |
| All loop constructs | `docs/MATRIX-LOOPS.md`, backend `emitStmt` repeat cases |
| All function declarations | `docs/MATRIX-FUNCTIONS.md`, backend `handlerSignature` |
| English-like grammar | `docs/MATRIX-CORE.md`, lexer + parser |
| Grammar-valid output | conformance tests per backend; `tests/treesitter.test.ts` parses every emitted file with the target grammar; gcc compile+run smoke |
| SQL subset contract | `docs/MATRIX-CORE.md` §7; `emitters/sql` |
| Extensibility (Lua, R) | `tests/emitters/phase7.test.ts` |

## 5. Test strategy

- `tests/parser.test.ts` — lexer/parser + IR round-trip stability (incl. CRLF
  continuation, `is not`, assignment sugar, end-name checking, keyword
  suggestions)
- `tests/scaffold.test.ts` — toolchain smoke + diagnostics caret alignment
- `tests/concepts.test.ts` — normalization N: idempotence, folding keeps
  positions, sugar collapse, position/order-insensitive equality
- `tests/emitters/python.test.ts` — framework exemplar: precedence,
  parens, all loop forms, coercions
- `tests/emitters/tier1.test.ts` — 9 C-family targets, matrix decisions
- `tests/emitters/tier2.test.ts` — C/C++/Rust/ObjC: shims, prototypes,
  Mutex globals, autoreleasepool, bracket syntax
- `tests/emitters/tier3.test.ts` — paradigm backends
- `tests/emitters/phase7.test.ts` — Lua/R extensibility proof
- `tests/emitters/r.test.ts` — R regressions: dict vs list indexing, `!`,
  `esc_seq`, div/mod shims, list append
- `tests/emitters/append.test.ts` — `put after/before` on lists
  (JS/TS/Python/C)
- `tests/emitters/coalesce.test.ts` — native `??` where available,
  single-evaluation desugars, structured errors elsewhere
- `tests/importers.test.ts` — tolerant import (no throw on grammar-valid
  source, spans reported), strict mode still raises, coverage aggregation,
  registry errors, public library surface
- `tests/cli.test.ts` — CLI end-to-end via child process: `--list` without a
  source, unknown targets, output layout, `--version`, `--from`/`--report`
- `tests/c-smoke.test.ts` — emitted C compiles with gcc and runs (skips
  without gcc)
- `tests/corpus.test.ts` — `corpus/*.esc` compiled across targets;
  structured-error assertions for out-of-subset targets
- `tests/treesitter.test.ts` — grammar-first validation: every emitted file
  for a target with an available tree-sitter grammar must parse cleanly
  (`rootNode.hasError === false`). Runs via `scripts/ts-validate.cjs` in a
  child process (native addons misbehave under vitest's module runner).
  Available grammars: c, python, javascript, typescript, go, java, php,
  csharp, swift, rust. Unavailable grammars auto-skip (see §6).
- `tests/dict.test.ts` — dictionary literals: parser IR, printer round-trip,
  per-target emission, SQL structured error
- `tests/roundtrip.test.ts` — tier-A contract: every corpus file emitted to
  python/javascript/go and re-imported must be IR-identical (canonical
  forms: positions dropped, sugar collapsed, literals folded)
- `tests/golden.test.ts` — 72 golden snapshots (`tests/golden/*.txt`) over
  all four corpus files, regenerated by `npx tsx scripts/gen-goldens.ts`;
  per-target files are skipped when a target fails on that corpus
  (out-of-subset)

## 6. Known gaps (parked)

- No static type checker: annotations are carried and partially consumed
  (C declaration tracking, R/Lua index lowering), but nothing verifies
  types. Several lowerings depend on annotations being present.
- Records are modeled in the parser/IR/printer but no backend emits them;
  every target raises a structured error. Dictionary/record construction
  types land with the type checker.
- `put after/before` on LISTS is lowered for C, JS, TS, Python, Lua and R;
  the other brace targets concatenate with their `+` token, which stringifies
  or fails for list targets (MATRIX-CORE §3 promises list support).
- `or else` (coalesce) is native on JS/TS/C#/Dart/PHP/Swift and desugared on
  Python/R/Lua/Go/Haskell/Rust/Lisp/Mathematica/Matlab/SQL/ObjC; C, C++ and
  Java raise a structured error (no faithful single-evaluation lowering yet).
- C dict values are stringified (string→string shim); Haskell index-target
  put (`put v into d["k"]`) is a structured error.
- ObjC dynamic list literals remain a precise compile-time error.
- Handler values (first-class functions) are not modeled.
- Importers exist for Python, JavaScript and Go (registry + batch coverage
  API + tolerant mode). The other 17 targets need an importer each, and
  tolerant import is 100% syntactic acceptance, not semantic completeness:
  unmodeled spans are reported per packet id, and only a subset of each
  language's constructs has concept packets.
- Tree-sitter grammars that fail to build on this Windows toolchain
  (lua, sql, matlab, haskell, cpp) and the unavailable R grammar are
  auto-skipped by the harness; those targets stay covered by conformance
  tests and golden snapshots. Lua and R are specified in MATRIX-PHASE7.md.
- Dev-toolchain advisories: the vitest 2.x dependency chain carries open
  moderate/critical advisories (vite/esbuild/tinypool/source-map-js). They
  affect tests only (`npm audit --omit=dev` is clean); the vitest 5 upgrade
  is a breaking change tracked in TODO.md.

## 7. Toolchain

Node ≥ 20, TypeScript strict, vitest, biome (lint+format), Taskfile.
`.npmrc` sets `legacy-peer-deps` because tree-sitter grammar packages
declare peer ranges older than the tree-sitter runtime. CI runs
typecheck + lint + test + build on Ubuntu and Windows (`npm ci`).
Commands: `npm run build|test|lint|format|typecheck`.
