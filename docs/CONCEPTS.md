# CONCEPTS.md — the concept-model hub (v1.2 architecture)

Status: normative. Defines the three-layer architecture, the concept packet
mechanism, and the two-tier contract. See SPEC.md §2 for the surrounding
system and TODO.md for implementation status.

## 1. Purpose

esc is a **verbalisable English pivot**: every construct expressible in a
modeled target must be *sayable* in English, and every esc program must
compile to every target without semantic loss. The v1.0/v1.1 architecture
conflated esc's *grammar* with the *semantic model* (the IR `is` esc's
sentence patterns). That closes the ontology at esc's syntax and makes
`target → esc` partial in the wrong way: there is nothing for the English
to say about constructs the IR cannot name.

The fix is a three-layer architecture:

```
        Concept model (open ontology)
       /              \
  esc surface      target surfaces (20)
  (rendering)      (renderings, one per target)
```

- **Concept model** — an open ontology of semantic constructs. Each entry is
  a **concept packet**: an identity, an English template, zero or more IR
  kinds, and per-target lowering status.
- **esc surface** — English text rendered from the model (the IR printer).
  esc is a *rendering of the model*, not the model itself.
- **Target surfaces** — the 20 backends. Renderings with the existing
  deterministic, precedence-driven emitter machinery (unchanged from v1.1).

## 2. Concept packets

A concept packet is the growth mechanism. Adding a construct from any
target language means adding exactly one packet:

```ts
interface ConceptPacket {
  id: string;            // "loop.counted", "value.optional", ...
  summary: string;       // one-line semantic description
  english: string;       // esc template, e.g. 'repeat with I = A to B ... end repeat'
  ir: string[];          // IR kinds that realize it today ([] = not yet in IR)
  targets?: string[];    // targets with a faithful lowering (omitted = not annotated)
  tier: Fidelity;        // "exact" | "normalized" | "unmodeled"
}
```

Rules:

1. **One concept, one packet.** Two IR kinds that render to the same target
   text (e.g. `RepeatTimes` and `RepeatRange(0, n-1)`) are one concept with
   a normalization rule (see §4).
2. **Reserved namespace.** Emitter-introduced names (`escT*`, `escTrip*`,
   `escI`, `escCo*`, `escTern*`) are part of the packet contract; importers
   use them to invert emitter scaffolding (Obstruction 2 in the bijectivity
   analysis).
3. **Growth is additive.** A new packet never changes existing packets.
   Where a target lacks the concept, the lowering is a structured error or
   a shim, declared in the packet — never a silent paraphrase.

### 2.1 Ontology (current, modeled — tier "exact")

| Packet id | English template | IR kinds |
|---|---|---|
| `value.integer` | `42` (arbitrary precision) | `IntLit` |
| `value.real` | `3.5` | `RealLit` |
| `value.boolean` | `true` / `false` | `BoolLit` |
| `value.string` | `"..."` | `StrLit` |
| `value.missing` | `missing` | `MissingLit` |
| `value.list` | `[a, b, c]` | `ListLit` |
| `value.dictionary` | `{K: V, ...}` | `DictLit` |
| `value.record` | `make record f v, ...` | `RecordLit` |
| `op.arithmetic` | `a + b`, `a - b`, `a * b` | `Binary` |
| `op.divide` | `a divide b` (real), `a div b` (truncating) | `Binary realdiv/intdiv` |
| `op.remainder` | `a mod b` | `Binary mod` |
| `op.power` | `a ^ b` (right assoc) | `Binary pow` |
| `op.concat` | `a & b` | `Binary concat` |
| `op.substring-test` | `s contains t`, `starts with`, `ends with` | `Binary` |
| `op.bitwise` | `band bor bxor bnot shl shr` | `Binary/Unary` |
| `op.comparison` | `is`, `is not`, `is less/greater...` | `Binary ==..>=` |
| `op.logic` | `and`, `or`, `not` | `Binary and/or`, `Unary not` |
| `op.coalesce` | `a otherwise b` | `Binary coalesce` |
| `op.negate` | `-a` | `Unary neg` |
| `convert.explicit` | `x as integer/real/string` | `Coerce` |
| `read.input` | `ask "prompt"` | `AskExpr` |
| `read.variable` | name | `Ident` |
| `read.element` | `xs[i]`, `obj.f` | `Index`, `Member` |
| `call.handler` | `f(a, b)` | `Call` |
| `cond.expression` | `if c then a else b` | `IfExpr` |
| `stmt.assign` | `put v into x`, `before/after` | `Put` |
| `stmt.assign-op` | `add v to x` (+ mult/sub/div) | `Arith` |
| `stmt.assign-set` | `set x to v` (assign form) | `Assign` |
| `stmt.branch` | `if c ... else if ... else ... end if` | `If` |
| `loop.range` | `repeat with i = a to b [by s]` | `RepeatRange` |
| `loop.while` | `repeat while c` | `RepeatWhile` |
| `loop.until` | `repeat until c` | `RepeatUntil` |
| `loop.forever` | `repeat forever` | `RepeatForever` |
| `loop.iterate` | `repeat with x in xs` | `RepeatIn` |
| `loop.times` | `repeat n times` — normalizes to `loop.range` | `RepeatTimes` |
| `loop.control` | `exit repeat` / `next repeat` | `ExitRepeat/NextRepeat` |
| `decl.local` | `local x as T [= v]` | `LocalDecl` |
| `decl.global` | `global x as T = v` | `GlobalDecl` |
| `proc.return` | `return [v]`, `exit handler` | `Return/ExitHandler` |
| `io.answer` | `answer v` | `Answer` |
| `handler.decl` | `on name p as T ... end name` | `Handler` |
| `type.scalar/list/dictionary/optional/record` | `dictionary of K to V`, ... | `EscType` |

### 2.2 Ontology (unmodeled — tier "unmodeled", growth backlog)

Concepts present in at least one target language, not yet packets. Importers
encountering them produce structured errors naming the packet id.

| Packet id (proposed) | Appears in | Notes |
|---|---|---|
| `exec.concurrent` | Go, Java, ObjC | goroutines, threads; needs execution-model concept |
| `memory.reference` | C, C++, Go, ObjC | pointers/references distinct from value semantics |
| `error.propagation` | Haskell, Java, JS, Swift, Go | exceptions/results/panics; unifies ExceptT lowering |
| `func.closure` | JS, TS, Go, Swift, Lua | first-class functions with capture |
| `type.generic` | Java, Swift, TS, C# | parametric polymorphism |
| `string.interpolation` | JS, TS, Python, Swift | normalizes to `op.concat` today |
| `iter.custom` | Python, JS, Go, R | protocols beyond list iteration |
| `module.import` | all except SQL | esc currently single-file; needed for multi-file verbalization |

## 3. The two-tier contract

**Tier A — provable round-trip.** For every corpus program `p` and every
target `t` with an importer:

```
N(IR(import_t(E_t(p))))  ==  N(IR(p))
```

where `N` is the normalization function of §4 and equality is structural,
positions stripped. This is machine-checked per corpus file per target
(`tests/roundtrip.test.ts`). Tier A is the formal correctness claim: it
proves the English text and the target text are two lossless renderings of
one model.

**Tier B — flagged verbalization.** For arbitrary target source, the
importer is a *total* function into esc text plus fidelity metadata:

- constructs with packets → esc text, fidelity recorded per site
- constructs without packets → in **tolerant mode** (the default for
  verbalization) the span is skipped and recorded as an unmodeled note with
  its packet id and 1-based source position; the rest of the file still
  becomes English. In **strict mode** the first such construct raises
  `UnmodeledError`.
- source that does not parse at all is rejected — never accepted blindly

The acceptance contract is 100% of grammar-valid input files: a file is
accepted when the importer returns (possibly with partial English). The
`importFiles` coverage report (`src/features/importers/coverage.ts`) exposes
the acceptance rate and the unmodeled histogram per packet id, so semantic
completeness is measured separately from acceptance. Tier B output is judged
like translation: faithful or not — never claimed reversible.

## 4. Normalization `N`

Bijectivity holds up to `N`, applied identically on both sides of Tier A:

1. **Constant folding.** Pure arithmetic on literals folds (`10 + 1 - 1 →
   10`); division by zero folds to nothing (stays unfolded) — emitted
   inclusive ranges introduce such expressions.
2. **Sugar collapse.** `RepeatTimes(n)` ≡ `RepeatRange(0, n-1)`; emitter
   scaffolding patterns (`escI`-named counted loops, `escTrip*` precomputes)
   map back to their source packet.
3. **Position erasure.** `SourcePos` never participates in equality.

`N` must be a function (deterministic, idempotent): `N(N(x)) = N(x)`.

## 5. Importers

One importer per target, built on the target's tree-sitter grammar where
available (`src/features/importers/<target>.ts`):

- walk the tree-sitter tree; each node either maps to a packet's IR kind,
  to an emitter-scaffolding inverse (rule 2 of §4), or raises a structured
  error with the packet id
- emitter boilerplate (imports, package headers, shims) is recognized and
  skipped
- fidelity notes are collected, never thrown away

Targets without a usable grammar on this toolchain (lua, matlab, haskell,
sql, cpp, objc, dart, r) get importers later; tier B remains undefined for
them until then.

Importers are registered in `importers/registry.ts` (`getImporter`) and
driven in batch by `importers/coverage.ts` (`importFiles`), which reuses one
native parser per importer and frees each parse tree after lowering. The
public library entry point for all of this is `src/index.ts` (published as
`dist/index.js` via the package `exports`).
