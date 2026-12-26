// No personal names in the repository (#1199, 24/11-2026): the public version names no real person in code, comments,
// tests, examples or paths. The names are held only as sha256 prefixes of the lower-cased word, so this file names nobody.
// docs/ is left out (the website's author credit is the owner's choice). The whiteboard is not in version 1 (#1200): its folder
// and its own tests are gone from the tree, so nothing is left out for them - the whiteboard STARTER and its tests
// (mcp-server/remote/whiteboard-starter/, test/whiteboard-starter*.mjs, test/whiteboard-purge-starter.mjs) are this
// repository's own and are read like everything else. test/fixtures/board-agents-* (copies of the whiteboard's agents parser
// at three commits) are still left out.
// A canary word, hashed the same way, proves the scan itself can go red. ("atlas" is not on the list: it is a whiteboard
// feature name, data-atlas-id.)
//   node test/ingen-personnavne.mjs
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const NAMES = new Set(['1e84ad8842d5888638aa', '8e65af91ee08fe5e8c58', 'a6ea733f411ade2188e9', '693b286515bd1dd00865', 'a3166f9b7acd4a7e21e0',
  '09cf980b5ff304ac11b7', '4fe516104958c2c46da0', '960f984285701c6d8dba', '800a6a05b1b3b761337a', '8ee9938e4b960a50540f',
  '9ef5657453a9dca43ae1']);
const CANARY = 'kanariefugl';
// The whiteboard is not in version 1 (#1200); its starter and the starter's tests are, and they ARE scanned. The three OLD copies
// of the board's parser are listed by name: no test reads them any more (C12 uses the copy at 77c87f0, which names nobody and IS
// scanned), and they go out with the next removal. docs/ is the website.
const SKIP = ['docs/', 'test/fixtures/board-agents-27e85ee.mjs', 'test/fixtures/board-agents-e9bc794.mjs', 'test/fixtures/board-agents-b28d37d.mjs'];
// One exact exception: a public registry address whose path is the listing's account name (it cannot change without moving the listing)
const ALLOW = [['scripts/tavle.py', /https:\/\/smithery\.ai\/server\/[a-z0-9-]+\/computer-mcp/g]];
const BINARY = /\.(png|jpe?g|gif|ico|icns|mp4|mov|webm|woff2?|pdf|zip|mcpb|sqlite)$/i;
const h = (w) => createHash('sha256').update(w.toLowerCase()).digest('hex').slice(0, 20);
const WORD = /[\p{L}\p{M}]+/gu;

let fails = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'OK  ' : 'DUMP'} ${name}${ok ? '' : ` - ${detail}`}`); if (!ok) fails++; };

function scan(files, deny) {
  const hits = [];
  for (const f of files) {
    let t; try { t = readFileSync(f.abs, 'utf8'); } catch { continue; }
    const allow = ALLOW.filter(([file]) => file === f.rel).map(([, re]) => re);
    const lines = t.split('\n').map(l => allow.reduce((s, re) => s.replace(re, ''), l));
    for (let i = 0; i < lines.length; i++) for (const m of lines[i].matchAll(WORD)) if (deny.has(h(m[0]))) hits.push(`${f.rel}:${i + 1}`);
  }
  return hits;
}

// canary: the scan finds a hashed word it was given
const tmp = mkdtempSync(join(process.env.TMPDIR || tmpdir(), 'navne-'));
try {
  writeFileSync(join(tmp, 'x.js'), `// a line with the word ${CANARY[0].toUpperCase() + CANARY.slice(1)} in it\n`);
  const canaryHits = scan([{ abs: join(tmp, 'x.js'), rel: 'x.js' }], new Set([h(CANARY)]));
  check('the scan finds a hashed word (canary), with file:line', canaryHits.length === 1 && canaryHits[0] === 'x.js:1', JSON.stringify(canaryHits));
} finally { rmSync(tmp, { recursive: true, force: true }); }

const files = execFileSync('git', ['-C', ROOT, 'ls-files'], { encoding: 'utf8' }).split('\n').filter(Boolean)
  .filter(f => !SKIP.some(s => f.startsWith(s)) && !BINARY.test(f)).map(f => ({ abs: join(ROOT, f), rel: f }));
check('the scan reads the tracked files (more than 300)', files.length > 300, String(files.length));
const pathHits = files.filter(f => [...f.rel.matchAll(WORD)].some(m => NAMES.has(h(m[0])))).map(f => f.rel);
check('no file path carries a personal name', pathHits.length === 0, pathHits.slice(0, 10).join(', '));
const hits = scan(files, NAMES);
check('no personal name in code, comments, tests or examples', hits.length === 0, `${hits.length} hits: ${hits.slice(0, 15).join(', ')}`);

console.log(`\n${fails ? `DUMPET: ${fails}` : 'ALT BESTAAET'}`);
process.exit(fails ? 1 : 0);
