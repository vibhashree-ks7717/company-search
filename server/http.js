import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { handleCompanySearch, handleHealth } from './company-api.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const types = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.csv': 'text/csv; charset=utf-8', '.svg': 'image/svg+xml' };

export function createAppServer() {
  return createServer(async (req, res) => {
    const pathname = new URL(req.url, 'http://localhost').pathname;
    if (pathname === '/api/health') return handleHealth(req, res);
    if (pathname === '/api/company-search') return handleCompanySearch(req, res);
    try {
      const path = decodeURIComponent(pathname === '/' ? '/index.html' : pathname);
      if (!/^\/(index\.html|mark\.svg|src\/[\w./-]+|data\/[\w./-]+)$/.test(path)) throw new Error('Not found');
      const file = resolve(root, '.' + path);
      if (!file.startsWith(resolve(root) + sep)) throw new Error('Not found');
      const body = await readFile(file);
      res.writeHead(200, { 'Content-Type': types[extname(file)] || 'application/octet-stream' });
      res.end(body);
    } catch {
      res.writeHead(404); res.end('Not found');
    }
  });
}
