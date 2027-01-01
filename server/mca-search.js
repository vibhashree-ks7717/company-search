import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

export async function mcaIndexStatus() {
  const path = resolve(process.env.MCA_DB_PATH || 'data/mca.sqlite');
  if (!existsSync(path)) return { available:false, count:0 };
  try {
    const { getMcaReader } = await import('./mca-index.js');
    const count = getMcaReader().prepare('SELECT count(*) AS n FROM companies').get().n;
    return { available:count > 0, count };
  } catch { return { available:false, count:0 }; }
}

export async function searchStoredMca(query, page) {
  const path = resolve(process.env.MCA_DB_PATH || 'data/mca.sqlite');
  if (!existsSync(path)) return null;
  const { getMcaReader, searchMca } = await import('./mca-index.js');
  const db = getMcaReader();
  const name = /^ey(?:\s+india)?$/i.test(query.trim()) ? 'ernst young' : query;
  return db ? searchMca(db, name, page) : null;
}
