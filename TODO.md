# TODO.md — esc (English Syntax Compiler)

Status: v0.1 complete — 20 targets, 102 tests green, CLI working, committed.
See SPEC.md for architecture and known gaps (SPEC.md §6).

## v1.1 candidates (open)

- [ ] Records/dictionary literals + construction (types already render per target)
- [ ] C/ObjC dynamic list/dict shims (currently precise compile-time errors)
- [ ] Matlab statement-splitting for conditional expressions and `or else`
- [ ] Haskell conditional expressions in expression position (read hoisting)
- [ ] Dynamic (non-constant) loop steps on C-family (trip-count precompute)
- [ ] Tree-sitter validation harness (parse every emitted file with the
      target grammar; parse error = test failure)
- [ ] Golden-file snapshots per corpus file per target

## v2 (parked, needs approval)

- [ ] First-class handler values (fn pointers/delegates/closures per target)
- [ ] SQL: queries over records (`SELECT ... FROM ... WHERE`)
- [ ] Chunk expressions (`char 1 to 3 of x`), HyperCard message hierarchy
