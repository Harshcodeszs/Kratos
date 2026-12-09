// Run from your Frontend folder:  node tools/check-imports.mjs js
// Lists every named import that points at an export that does not exist (the cause of "does not provide an export named ..." in the browser console).
// Static check: every named import in every JS file must exist as an export of the file it points to.
import fs from 'fs'; import path from 'path';
const root = process.argv[2];
const files = [];
(function walk(d){ for (const f of fs.readdirSync(d)) { const p = path.join(d,f); if (fs.statSync(p).isDirectory()) { if (!/node_modules|\.git|Backend/.test(f)) walk(p); } else if (p.endsWith('.js')) files.push(p); } })(root);
const exportsOf = (src) => {
  const out = new Set();
  for (const m of src.matchAll(/^export\s+(?:async\s+)?(?:function\*?|const|let|class)\s+([A-Za-z_$][\w$]*)/gm)) out.add(m[1]);
  for (const m of src.matchAll(/^export\s*\{([^}]*)\}/gm)) m[1].split(',').forEach(s => { const n = s.trim().split(/\s+as\s+/).pop(); if (n) out.add(n); });
  if (/^export\s+default/m.test(src)) out.add('default');
  return out;
};
let bad = 0;
for (const f of files) {
  const src = fs.readFileSync(f,'utf8').replace(/\r/g,'');
  for (const m of src.matchAll(/^import\s*\{([^}]*)\}\s*from\s*'(\.[^']+)'/gm)) {
    const target = path.resolve(path.dirname(f), m[2]);
    if (!fs.existsSync(target)) { console.log('MISSING FILE', path.relative(root,f), '->', m[2]); bad++; continue; }
    const ex = exportsOf(fs.readFileSync(target,'utf8').replace(/\r/g,''));
    for (const name of m[1].split(',').map(s => s.trim().split(/\s+as\s+/)[0]).filter(Boolean)) if (!ex.has(name)) { console.log('NOT EXPORTED:', name, '  imported by', path.relative(root,f), ' from', path.relative(root,target)); bad++; }
  }
}
console.log(bad ? `${bad} problem(s)` : 'all named imports resolve');