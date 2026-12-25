// MCP Events, sender side (prototype, delivery #74) - against a receiver on this Mac only. Nothing leaves the machine.
import http from 'node:http';
import { createHmac, randomBytes } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
process.env.CMCP_REMOTE_DIR = mkdtempSync('/tmp/ev-');
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const E = await import(join(ROOT, 'mcp-server', 'remote', 'events.js'));
const fails = [];
const check = (l, c, d = '') => { console.log(`${c ? 'OK  ' : 'DUMP'} ${l}${d ? ' - ' + String(d).slice(0, 200) : ''}`); if (!c) fails.push(l); };
const raw = randomBytes(32), SECRET = 'whsec_' + raw.toString('base64');
// the receiver: verifies exactly as a Standard Webhooks consumer would; answers from a script
const got = []; let script = [];
const srv = http.createServer((req, res) => { let b = ''; req.on('data', d => { b += d; }); req.on('end', () => {
  const id = req.headers['webhook-id'], ts = req.headers['webhook-timestamp'], sig = req.headers['webhook-signature'];
  const expect = 'v1,' + createHmac('sha256', raw).update(`${id}.${ts}.${b}`).digest('base64');
  got.push({ id, ts, sigOk: sig === expect, sub: req.headers['x-mcp-subscription-id'], body: JSON.parse(b) });
  res.writeHead(script.shift() ?? 200); res.end(); }); });
await new Promise(r => srv.listen(0, '127.0.0.1', r));
const sub = { id: 'sub_test', url: `http://127.0.0.1:${srv.address().port}/hook`, secret: SECRET };
const opts = { allowHttpLocal: true, sleep: async () => {} };
try {
  let bad = 0; for (const s of ['abc', 'whsec_' + randomBytes(8).toString('base64'), 'whsec_' + randomBytes(80).toString('base64')]) { try { E.secretBytes(s); } catch { bad++; } }
  check('secret: only whsec_ + base64 of 24-64 bytes is accepted', bad === 3 && E.secretBytes(SECRET).length === 32);
  const item = { id: 42, kind: 'question', summary: 'Skal jeg køre migrationen?  token ghp' + '_' + 'a'.repeat(36) + ' ' + 'x'.repeat(400), body: 'HELE RAPPORTEN', instruction: 'nope' };
  const ev = E.itemEvent(item, { chat: 'Eget OS', waiting: 3 });
  check('event: minimal (item, chat, kind, 200-char summary, waiting), secret redacted, never the body or an instruction; stable id per item',
    ev.eventId === 'item-42' && ev.name === 'bridge.item_ready' && ev.data.summary.length <= 200 && !/ghp_a{10}/.test(ev.data.summary) && !JSON.stringify(ev).includes('HELE RAPPORTEN') && !('instruction' in ev.data) && /T.*[+-Z]/.test(ev.timestamp), JSON.stringify(ev.data).slice(0, 160));
  const r1 = await E.deliver(sub, ev, opts);
  check('deliver: one signed POST, acknowledged by 2xx; the receiver verifies the Standard Webhooks signature and sees the subscription id',
    r1.status === 'acked' && r1.attempts === 1 && got[0].sigOk && got[0].sub === 'sub_test' && got[0].id === 'item-42', JSON.stringify(r1));
  got.length = 0; script = [503, 503, 200];
  const r2 = await E.deliver(sub, ev, opts);
  check('retry: transient failures are retried - the same event id, signed afresh at each attempt, every signature valid',
    r2.status === 'acked' && r2.attempts === 3 && got.length === 3 && got.every(g => g.id === 'item-42' && g.sigOk), JSON.stringify(got.map(g => [g.id, g.ts, g.sigOk])));
  got.length = 0; script = [410];
  const r3 = await E.deliver(sub, ev, opts);
  got.length = 0; script = [413];
  const r4 = await E.deliver(sub, ev, opts);
  got.length = 0; script = [400];
  const r5 = await E.deliver(sub, ev, opts);
  check('stop: 410 = subscription gone (drop it), 413 = too large, other 4xx = failed - none retried', r3.status === 'gone' && r3.attempts === 1 && r4.status === 'too_large' && r4.attempts === 1 && r5.status === 'failed' && r5.attempts === 1);
  let called = false;
  const r6 = await E.deliver({ ...sub, url: 'https://evil.example.com/hook' }, ev, { fetchImpl: async () => { called = true; return { status: 200 }; }, sleep: async () => {} });
  const r7 = await E.deliver({ ...sub, url: 'http://hooks.chatgpt.com/x' }, ev, { fetchImpl: async () => { called = true; return { status: 200 }; }, sleep: async () => {} });
  check('only https to an allowed OpenAI/ChatGPT host is ever contacted - anything else is refused without a request', r6.status === 'refused' && r7.status === 'refused' && !called, JSON.stringify([r6, r7]));
  const t = new E.Throttle({ perMinute: 6, perHour: 60 }); const now = Date.now();
  const okMin = Array.from({ length: 8 }, () => t.allow(now)).filter(Boolean).length;
  const t2 = new E.Throttle({ perMinute: 6, perHour: 10 }); let okHour = 0; for (let m = 0; m < 30; m++) if (t2.allow(now + m * 61_000)) okHour++;
  check('rate limit: at most 6 events a minute and the hourly cap per subscription (the rest wait in the queue)', okMin === 6 && okHour === 10, `${okMin} / ${okHour}`);
} catch (e) { check('no unexpected error', false, e.stack); }
finally { srv.close(); }
console.log(fails.length ? `\nDUMPET: ${fails.length} - ${fails.join(' | ')}` : '\nALT BESTAAET');
process.exit(fails.length ? 1 : 0);
