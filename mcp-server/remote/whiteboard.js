// Computer MCP Remote - the bridge to the whiteboard service: an optional component that is installed separately (#1200).
// The contract it is spoken to by is WHITEBOARD-PROTOCOL.md, beside this file.
//
// The service runs as its own process (an Emergency STOP of this gateway cuts the AI
// off; the boards stay saved and on screen). Its tool API listens on 127.0.0.1 and
// answers only to the secret in its service.json (0600). Its tools are offered to the
// remote client like this gateway's own, behind the same permission check.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';

export const WB_DIR = process.env.CMCP_WHITEBOARD_DIR || join(homedir(), '.local', 'state', 'computer-mcp', 'whiteboard');

export class WhiteboardProxy {
  constructor(dir = WB_DIR) { this.dir = dir; this.cache = null; }

  svc() {
    const s = JSON.parse(readFileSync(join(this.dir, 'service.json'), 'utf8'));
    try { process.kill(s.pid, 0); } catch (e) { if (e.code === 'ESRCH') throw new Error('the whiteboard service is not running'); }
    return s;
  }

  /// (#1200) The whiteboard is installed separately. null = there is one to talk to, or there may be (installed, not running
  /// now); otherwise { code, reason } - why there is none:
  /// - its starter (whiteboard-starter/main.js) found no valid release and wrote «not-installed» into starter.json, or
  /// - nothing has ever served this data folder (neither service.json nor starter.json: e.g. a gateway run without the panel).
  /// A service that runs is installed, whatever an older record says. Read anew on every call (two small files), so an
  /// installation is seen at the next call. `reason` is the starter's own line, with local paths: never sent to a remote client.
  notInstalled() {
    const rd = (f) => { try { return JSON.parse(readFileSync(join(this.dir, f), 'utf8')); } catch { return null; } };
    const svc = rd('service.json'), st = rd('starter.json');
    if (svc?.pid) { try { process.kill(svc.pid, 0); return null; } catch (e) { if (e.code === 'EPERM') return null; } }
    if (st?.state === 'not-installed') return { code: String(st.code || ''), reason: String(st.reason || '') };
    if (!svc && !st) return { code: 'never-started', reason: 'no whiteboard has run on this data folder' };
    return null;
  }

  async req(path, body) {
    const s = this.svc();
    const r = await fetch(`http://127.0.0.1:${s.port}${path}`, {
      method: body === undefined ? 'GET' : 'POST', signal: AbortSignal.timeout(60_000),
      headers: { authorization: `Bearer ${s.secret}`, 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body) });
    if (!r.ok) throw new Error(`whiteboard service answered ${r.status}`);
    return r.json();
  }

  async listTools() {
    if (this.cache && Date.now() - this.cache.at < 30_000) return this.cache.tools;
    const { tools } = await this.req('/api/tools');
    this.cache = { at: Date.now(), tools };
    return tools;
  }
  async find(name) { return (await this.listTools()).find(t => t.name === name) || null; }
  /// _meta comes from the gateway only (Atlas S5: taint), beside the model's args - never inside them
  call(name, args, actor, meta) { return this.req(`/api/tools/${encodeURIComponent(name)}`, { args, actor, ...(meta ? { _meta: meta } : {}) }); }
  task(task, meta) { return this.req('/api/display/task', { task, ...(meta ? { _meta: meta } : {}) }); }

  // Atlas D2/D3 (locked v1): HTTP routes with the service's secret - never tools, never in ChatGPT's tool list.
  /// The answer with its status code: the caller decides what a 404 or a 409 means.
  async raw(path, body) {
    const s = this.svc();
    const r = await fetch(`http://127.0.0.1:${s.port}${path}`, {
      method: body === undefined ? 'GET' : 'POST', signal: AbortSignal.timeout(15_000),
      headers: { authorization: `Bearer ${s.secret}`, 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body) });
    let json = null; try { json = await r.json(); } catch { /* no body */ }
    return { status: r.status, json };
  }
  taskGet(taskId) { return this.raw(`/api/tasks/${encodeURIComponent(taskId)}`); }
  /// {state, at, delivery_id, note?} - the gateway's own words only
  taskStatus(taskId, body) { return this.raw(`/api/tasks/${encodeURIComponent(taskId)}/status`, body); }
}
