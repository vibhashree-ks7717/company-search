import { readFile, writeFile } from 'node:fs/promises';

const read = async path => (await readFile(new URL(path, import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
const [html, css, search, live, app, csv] = await Promise.all([
  read('./index.html'), read('./src/styles.css'), read('./src/search.js'),
  read('./src/live.js'), read('./src/app.js'), read('./data/companies.csv')
]);
const script = search.replace(/^export /gm, '') + '\n' + live.replace(/^export /gm, '') + '\n' + app
  .replace(/^import .*?;\s*/gm, '')
  .replace("const response = await fetch(new URL('../data/companies.csv', import.meta.url));\n    if (!response.ok) throw new Error('Unable to load records');\n    const rows = parseCSV(await response.text());",
    "const rows = parseCSV(JSON.parse(document.getElementById('embedded-data').textContent));");
if (script.includes('import.meta.url')) throw new Error('Preview still depends on a module URL');
const output = html
  .replace(/  <link rel="icon"[^>]*>\n/, '')
  .replace('  <link rel="stylesheet" href="./src/styles.css">', '  <style>\n' + css + '\n  </style>')
  .replace('  <script type="module" src="./src/app.js"></script>',
    '  <script id="embedded-data" type="application/json">' + JSON.stringify(csv).replace(/</g, '\\u003c') +
    '</script>\n  <script type="module">\n' + script + '\n  </script>');
await writeFile(new URL('../company-search-preview.html', import.meta.url), output, 'utf8');
console.log('Created company-search-preview.html beside the project folder.');
