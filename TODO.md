# TODO.md — esc (English Syntax Compiler)

Status: v1.1 complete — 20 targets, 229 tests green (3 skipped: broken R
grammar), tree-sitter grammar harness, dict literals, golden snapshots.
See SPEC.md for architecture and known gaps (SPEC.md §6).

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
