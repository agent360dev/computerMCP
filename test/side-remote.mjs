#!/usr/bin/env node
// side-remote.mjs - the public texts about Computer MCP Remote (SENERE 25, 26, 55). Node's own modules only, writes nothing.
//   1. no public surface names «Grok Bot»
//   2. no soft promise («installed separately when it is available»)
//   3. REMOTE.md carries no internal notes (clock times, the maintainer's own machine, to-do remarks, a first-person runbook)
//   4. every paragraph that says «nothing wakes ...» also names events.enabled, the switch the code has, off by default
//   5. the tldraw row (REMOTE.md line 45) is byte for byte what it was: it waits for the owner's answer
// Exit 0 = green, 1 = red («RØD: ...»).

import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8');
const walk = (dir) => readdirSync(join(ROOT, dir), { withFileTypes: true })
  .flatMap(e => e.isDirectory() ? walk(join(dir, e.name)) : /\.(html|txt|md|xml)$/.test(e.name) ? [join(dir, e.name)] : []);
const SURFACES = [...walk('docs'), 'README.md', 'mcp-server/README.md', 'llms-install.md', 'REMOTE.md'].map(rel => ({ rel, text: read(rel) }));
const red = [];
const check = (label, found) => { if (found.length) red.push(`${label}: ${found.join(' · ')}`); else console.log(`OK   ${label}`); };
const hits = (files, re) => files.flatMap(({ rel, text }) => text.split('\n').flatMap((l, i) => re.test(l) ? [`${rel}:${i + 1}`] : []));

check('no public surface names «Grok Bot»', hits(SURFACES, /grok\s*(&nbsp;)?bot/i));
check('no soft promise «when it is available»', hits(SURFACES, /when it is available/i));

const guide = SURFACES.filter(s => s.rel === 'REMOTE.md');
const NOTES = [
  ['a clock time', /\b(\d{1,2}\/\d{1,2}|20\d\d),? \d{1,2}[.:]\d\d\b/],
  ['status.json clients', /`status\.json` clients/],
  ['the maintainer\'s machine', /16 GB Mac/],
  ['an owner\'s-decision remark', /the owner's decision \d/],
  ['a to-do remark', /\(not done\)/],
  ['a private project name or an owner\'s-rule remark', /forbrugeragent|\(the owner's rule\)/i],
  ['a first-person runbook', /\bI (create|run|confirm)\b|This chat is registered/],
];
for (const [name, re] of NOTES) check(`REMOTE.md has no internal note: ${name}`, hits(guide, re));

check('events are off by default in the code (the sentence below rests on it)', /events: \{ enabled: false \}/.test(read('mcp-server/remote/state.js')) ? [] : ['mcp-server/remote/state.js']);
for (const [rel, split] of [['docs/remote/index.html', /<\/(?:li|p)>/], ['REMOTE.md', /\n[ \t]*\n/]]) {
  const saying = read(rel).split(split).filter(p => /nothing wakes/i.test(p));
  check(`${rel}: «nothing wakes» is there and names events.enabled in the same paragraph`,
    saying.length === 0 ? ['the sentence is gone'] : saying.filter(p => !/events\.enabled/.test(p)).map(p => p.trim().slice(-90)));
}

const TLDRAW = '| tldraw licence | The code treats any `http:` origin (localhost, a LAN IP) as development. Over `https:` on a real domain the editor needs a licence key (else console errors and a blank editor after 5 s). Licence terms: https://tldraw.dev/pricing | V (code) · D (terms) |';
check('REMOTE.md line 45 (tldraw) is unchanged', read('REMOTE.md').split('\n')[44] === TLDRAW ? [] : ['line 45 differs']);

for (const r of red) console.log(`RØD: ${r}`);
process.exit(red.length ? 1 : 0);
