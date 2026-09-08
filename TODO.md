# TODO.md — esc (English Syntax Compiler)

Status: v1.2 complete — 20 targets, 251 tests green (4 skipped: broken R
grammar), tree-sitter harness, dict literals, concept hub with three
round-trip importers (python/javascript/go).
See SPEC.md for architecture and known gaps (SPEC.md §6).

## v1.2 — concept-model hub (done)

Goal: esc as a verbalisable English pivot. Two-tier contract:
(a) provable round-trip `N(IR(import(E(p)))) = N(IR(p))`, machine-checked;
(b) flagged-fidelity verbalization of arbitrary target code.

- [x] docs/CONCEPTS.md — ontology: IR kinds as concept packets, missing
      concepts, packet extension mechanism, contract definitions
- [x] Concept registry + fidelity types + IR normalization (constant
      folding; sugar collapse; pos/key-order-independent IR equality)
- [x] Importer framework (tree-sitter based, structured errors for
      unmodeled constructs, fidelity notes)
- [x] Python importer + round-trip IR-equality tests over corpus (4/4)
- [x] JavaScript importer + round-trip tests (4/4)
- [x] Go importer + round-trip tests (4/4)
- [x] Emitter bugs found by round-trip work: python elif/else indentation,
      JS/TS/Go/Dart/Swift/Java/C# concat rendered as `&` (invalid) → per-
      target `+`; JS/TS/Go/Dart untruncating intdiv → Math.trunc/int64()/~/;
      Go `for !x > 100` precedence → `for !(x)`; Go/python first-put
      declarations (`:=`); JS/Python main wrapped in a named function so
      globals vs main locals are unambiguous for importers

### v1.2 follow-ups (open)

- [ ] Importers for remaining grammar-covered targets (ts, java, php,
      csharp, swift, rust, c)
- [ ] CLI `--from <target>` flag to import target files to esc
- [ ] Concept packets for unmodeled constructs (exceptions, closures with
      capture, concurrency) — grows the verbalizable surface
- [ ] Known N-limitations (documented in CONCEPTS.md §4): string `+` vs
      concat on non-literal operands; real `/` on int-typed Go/Java/C#;
      Go main handler is hardcoded to the name `main`

## v1.1 (done)

- [x] Dynamic (non-constant) loop steps on C-family (trip-count precompute)
- [x] Haskell conditional expressions in expression position (read hoisting)
- [x] Matlab statement-splitting for conditional expressions and `or else`
- [x] C dynamic list shims (EscIntList/EscRealList/EscStrList) + typed
      put/index/for-each/first-put declaration inference
- [x] C string-keyed dict shim (EscDict): literals, reads, index-put, decls
- [x] Dictionary literals end-to-end for 18 of 20 targets (SQL = structured
      error per MATRIX-TYPES §7); Haskell/ObjC/index-put deltas implemented
- [x] Tree-sitter validation harness (`scripts/ts-validate.cjs` +
      `tests/treesitter.test.ts`): emitted output must parse cleanly with the
      target grammar for c, python, javascript, typescript, go, java, php,
      csharp, swift, rust (r/lua/sql/matlab/haskell/cpp grammars unavailable
      on this toolchain — auto-skipped)
- [x] Golden-file snapshots per corpus file per target (72 files)

## Bugs found + fixed by the grammar harness (v1.1)

- Rust emitted C-style function signatures (`i64 f(i64 n)`) → `fn f(n: i64) -> i64`
- Go emitted `while (...)` → `for` (new `whileHead`/`untilHead` config hooks)
- C shim `ESC_LIST_LIT` used empty macro args (trailing comma) → arg removed
- Haskell emitted `main = do` indented under its signature (GHC layout) → col 0
- Haskell dict/list reads emitted `m["k"]` → `Map.findWithDefault` / `!!`

## v1.1 remaining (small, optional)

- [ ] C dict values are stringified (string→string shim); typed dict values
      land with the type checker
- [ ] Haskell index-target put (`put v into d["k"]`) still a structured error
- [ ] tree-sitter-r is an empty npm husk on this machine; reinstall when fixed
      upstream; lua/sql/matlab/haskell/cpp grammars failed to build (Windows)

## v2 (parked, needs approval)

- [ ] Records/dict typed construction via a real type checker
- [ ] First-class handler values (fn pointers/delegates/closures per target)
- [ ] SQL: queries over records (`SELECT ... FROM ... WHERE`)
- [ ] Chunk expressions (`char 1 to 3 of x`), HyperCard message hierarchy
