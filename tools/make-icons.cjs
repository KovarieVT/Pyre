// Regenerates client/js/ui/icons.js from lucide-static.
//   npm install --no-save lucide-static && node tools/make-icons.cjs
const fs = require('fs');
const path = require('path');
const out = path.join(__dirname, '..', 'client', 'js', 'ui', 'icons.js');
const current = fs.readFileSync(out, 'utf8');
const names = [...current.matchAll(/^"?([a-z0-9-]+)":/gm)].map((m) => m[1]).concat(process.argv.slice(2));
const dir = path.dirname(require.resolve('lucide-static/package.json')) + '/icons/';
const icons = {};
for (const n of new Set(names)) {
  const svg = fs.readFileSync(dir + n + '.svg', 'utf8');
  icons[n] = svg.replace(/<!--[\s\S]*?-->/g, '').replace(/<svg[\s\S]*?>/, '').replace('</svg>', '').replace(/\s*\n\s*/g, '').replace(/ \/>/g, '/>').trim();
}
fs.writeFileSync(out, '// Generated from lucide-static (ISC license, https://lucide.dev). Do not edit by hand; see tools/make-icons.cjs.\nexport const ICONS = ' +
  JSON.stringify(icons).replace(/","/g, '",\n"') + ';\n');
console.log(`${Object.keys(icons).length} icons written`);
