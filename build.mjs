import { restoreMca } from './scripts/restore-mca.mjs';
await restoreMca();
import { mkdir, cp } from 'node:fs/promises';

const at = path => new URL(path, import.meta.url);
await mkdir(at('./public/data/'), { recursive: true });
// Only publish assets needed by the browser. The MCA database stays on the server.
for (const path of ['index.html', 'mark.svg', 'src', 'data/companies.csv']) {
  await cp(at('./' + path), at('./public/' + path), { recursive: true });
}
console.log('Static frontend built in public/. API functions are in api/.');

