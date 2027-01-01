import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, rm, rename, readFile, access } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGunzip } from 'node:zlib';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const bundle = resolve(root, 'data/deploy-index');
const target = resolve(process.env.MCA_DB_PATH || resolve(root, 'data/mca.sqlite'));
const exists = async path => { try { await access(path); return true; } catch { return false; } };

export async function restoreMca() {
  if (await exists(target)) { console.log('MCA database already present.'); return; }
  const manifest = JSON.parse(await readFile(resolve(bundle, 'manifest.json'), 'utf8'));
  const hash = createHash('sha256');
  const verify = new Transform({ transform(chunk, encoding, callback) {
    hash.update(chunk); callback(null, chunk);
  }});
  async function* chunks() {
    for (const name of manifest.parts) {
      if (!/^mca[.]part-[0-9]+$/.test(name)) throw Error("Invalid bundle part name");
      yield* createReadStream(resolve(bundle, name));
    }
  }
  const temporary = target + '.tmp';
  await mkdir(dirname(target), { recursive: true });
  try {
    await pipeline(Readable.from(chunks()), createGunzip(), verify, createWriteStream(temporary));
    if (hash.digest('hex') !== manifest.sha256) throw Error('MCA database checksum mismatch');
    await rename(temporary, target);
    console.log('Restored MCA database with', manifest.count, 'records.');
  } catch (error) {
    await rm(temporary, { force: true });
    throw error;
  }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await restoreMca();
