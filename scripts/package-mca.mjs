import { createReadStream } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { createGzip } from 'node:zlib';
import { pipeline } from 'node:stream/promises';
import { Readable, Transform } from 'node:stream';
import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

// Package a separately prepared, address-free SQLite index for deployment.
const [source, output] = process.argv.slice(2);
if (!source || !output) throw Error('Usage: node scripts/package-mca.mjs source.sqlite output-directory');
const db = new DatabaseSync(resolve(source), { readOnly:true });
const count = db.prepare('SELECT count(*) AS n FROM companies').get().n;
const addresses = db.prepare("SELECT count(*) AS n FROM companies WHERE address <> ''").get().n;
db.close();
if (addresses) throw Error('Refusing to publish an index containing registered addresses.');
await mkdir(output, { recursive:true });
const hash = createHash('sha256');
const tap = new Transform({ transform(chunk, encoding, callback) { hash.update(chunk); callback(null,chunk); } });
const gzip = createGzip({ level: 6 });
const stream = Readable.from(createReadStream(source)).pipe(tap).pipe(gzip);
const parts = [], size = 48 * 1024 * 1024;
let pieces = [], length = 0, index = 0;
async function flush() {
  const name = 'mca.part-' + String(index++).padStart(3,'0');
  await writeFile(resolve(output,name), Buffer.concat(pieces, length));
  parts.push(name); pieces = []; length = 0;
  console.log('Wrote',name);
}
for await (const chunk of stream) {
  let offset = 0;
  while (offset < chunk.length) {
    const take = Math.min(size - length, chunk.length - offset);
    pieces.push(chunk.subarray(offset, offset + take)); length += take; offset += take;
    if (length === size) await flush();
  }
}
if (length) await flush();
await writeFile(resolve(output,'manifest.json'), JSON.stringify({ count, sha256:hash.digest('hex'), parts },null,2) + '\n');
