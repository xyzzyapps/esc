const Parser = require('tree-sitter');
const lang = require(process.argv[3] ? process.argv[3] : 'tree-sitter-python');
const p = new Parser();
p.setLanguage(lang);
const fs = require('fs');
const src = process.argv[2] && process.argv[2].startsWith('@')
  ? fs.readFileSync(process.argv[2].slice(1), 'utf8')
  : (process.argv[2] ?? 'x');
const t = p.parse(src);
const dump = (n, d) => {
  if (d > 6) return;
  console.log('  '.repeat(d) + n.type + (n.isNamed ? '' : ' [anon]') + ' = ' + JSON.stringify(n.text.slice(0, 40)));
  for (let i = 0; i < n.childCount; i++) dump(n.child(i), d + 1);
};
dump(t.rootNode, 0);