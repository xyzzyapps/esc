/**
 * Tree-sitter validation runner (plain node — native tree-sitter addons
 * misbehave under vitest's module runner, so this runs as a child process).
 *
 * Usage: node scripts/ts-validate.cjs <target>   (code arrives on stdin)
 * Prints "OK" if the code parses cleanly, otherwise a diagnostic; exit 1 on
 * load failure with "LOADFAIL: <msg>".
 */
const SPECS = {
  c: () => require("tree-sitter-c"),
  python: () => require("tree-sitter-python"),
  javascript: () => require("tree-sitter-javascript"),
  go: () => require("tree-sitter-go"),
  rust: () => require("tree-sitter-rust"),
  java: () => require("tree-sitter-java"),
  typescript: () => require("tree-sitter-typescript").typescript,
  php: () => require("tree-sitter-php").php,
  swift: () => require("tree-sitter-swift"),
  r: () => require("tree-sitter-r"),
  // ESM-only binding: must load via dynamic import.
  csharp: () => import("tree-sitter-c-sharp"),
};

async function loadLang(target) {
  const loader = SPECS[target];
  if (!loader) throw new Error(`no grammar for target '${target}'`);
  const loaded = await loader();
  // ESM import() wraps CJS exports in a namespace; tree-sitter's setLanguage
  // needs the RAW module (it reads .language AND .nodeTypeInfo).
  if (loaded && typeof loaded === "object" && !loaded.nodeTypeInfo && loaded.default) {
    return loaded.default;
  }
  return loaded;
}

function parseAndReport(Parser, lang, code) {
  const parser = new Parser();
  parser.setLanguage(lang);
  const tree = parser.parse(code);
  if (!tree.rootNode.hasError) {
    console.log("OK");
    process.exit(0);
  }
  const stack = [tree.rootNode];
  while (stack.length > 0) {
    const n = stack.pop();
    if (n.type === "ERROR" || n.isMissing) {
      const pos = n.startPosition;
      console.error(
        `parse error: ${n.type} at ${pos.row + 1}:${pos.column + 1} — "${n.text.slice(0, 60)}"`,
      );
      process.exit(2);
    }
    for (let i = 0; i < n.childCount; i++) stack.push(n.child(i));
  }
  console.error("parse error (unknown node)");
  process.exit(2);
}

loadLang(process.argv[2])
  .then((lang) => {
    const Parser = require("tree-sitter");
    const chunks = [];
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (d) => chunks.push(d));
    process.stdin.on("end", () => parseAndReport(Parser, lang, chunks.join("")));
  })
  .catch((e) => {
    console.error(`LOADFAIL: ${(e && e.message) || e}`);
    process.exit(1);
  });
