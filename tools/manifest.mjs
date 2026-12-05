// Rebuild deliverables/manifest.json with every artifact and its sha256.
// Usage: node tools/manifest.mjs [repo-root]
import {readFileSync, writeFileSync, readdirSync, statSync} from 'node:fs';
import {join, resolve, relative} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';

const ROOT = process.argv[2] ? resolve(process.argv[2]) : resolve(fileURLToPath(new URL('..', import.meta.url)));
const OUT = join(ROOT, 'deliverables');
const sha256 = buf => createHash('sha256').update(buf).digest('hex');

function listFiles(dir) {
  const out = [];
  for (const name of readdirSync(dir, {withFileTypes: true})) {
    const p = join(dir, name.name);
    if (name.isDirectory()) out.push(...listFiles(p));
    else if (name.isFile()) out.push(p);
  }
  return out.sort();
}
const files = listFiles(OUT).filter(p => relative(OUT, p) !== 'manifest.json').map(p => ({
  path: relative(ROOT, p),
  bytes: statSync(p).size,
  sha256: sha256(readFileSync(p)),
}));
const manifest = {schema: 'groove-gauge/deliverables-manifest/1', root: 'deliverables', fileCount: files.length, files};
writeFileSync(join(OUT, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
console.log(`manifest: ${files.length} files`);
