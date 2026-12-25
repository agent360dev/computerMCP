// Computer MCP Remote - processes started on the person's behalf.
//
// Every command, Claude Code run and Codex run is a job: its own process group
// (so a stop reaches its children too), output kept in a bounded buffer, a hard
// time limit, and a place in status.json so the panel's STOP can kill it even
// when this process is gone.

import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { clip } from './state.js';
import { RefusedError } from './projects.js';

const MAX_BUF = 1024 * 1024;
const HEAD_KEEP = 16 * 1024;

export class Jobs {
  constructor({ onChange = () => {} } = {}) { this.map = new Map(); this.onChange = onChange; this.closed = false; }

  /// R2 F3 (8/12): STOP and shutdown close the runner - a call that was still waiting (Claude Code's list can take 15 s) starts no
  /// job after them. Remote off only kills (killAll): it can be switched on again in the same run.
  close() { this.closed = true; this.killAll('SIGKILL'); }

  start({ kind, summary, cmd, args, cwd, env, timeoutMs, client, clientId }) {
    if (this.closed) throw new RefusedError('Computer MCP Remote is shutting down (STOP, or the panel closed it) - no job was started.');
    const id = 'j_' + randomBytes(5).toString('hex');
    const child = spawn(cmd, args, { cwd, env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const job = { id, kind, summary: clip(summary, 120), client, clientId, cwd, child, pgid: child.pid, startedAt: Date.now(),
                  endedAt: null, exitCode: null, signal: null, timedOut: false, cancelled: false,
                  head: '', tail: '', dropped: 0, waiters: [] };
    const add = (d) => {
      const s = d.toString('utf8');
      if (job.head.length < HEAD_KEEP) { const room = HEAD_KEEP - job.head.length; job.head += s.slice(0, room); if (s.length <= room) return; job.tail += s.slice(room); }
      else job.tail += s;
      if (job.tail.length > MAX_BUF) { job.dropped += job.tail.length - MAX_BUF; job.tail = job.tail.slice(-MAX_BUF); }
    };
    child.stdout.on('data', add);
    child.stderr.on('data', add);
    const timer = setTimeout(() => { job.timedOut = true; this.killGroup(job); }, timeoutMs);
    const done = (code, signal) => {
      if (job.endedAt) return;
      clearTimeout(timer);
      job.endedAt = Date.now(); job.exitCode = code; job.signal = signal;
      for (const w of job.waiters.splice(0)) w();
      this.prune();
      this.onChange();
    };
    child.on('exit', done);
    child.on('error', (e) => { add(Buffer.from(`\n[could not start: ${e.message}]\n`)); done(127, null); });
    this.map.set(id, job);
    this.onChange();
    return job;
  }

  get(id) { return this.map.get(String(id)); }

  wait(job, ms) {
    if (job.endedAt) return Promise.resolve();
    return new Promise((res) => {
      const t = setTimeout(res, Math.max(0, ms));
      job.waiters.push(() => { clearTimeout(t); res(); });
    });
  }

  /// 0.5.5 (R19b F2): `fn` once the job has ended (at once if it has) - no timer of its own, so nothing waits on a job for nothing.
  onEnd(job, fn) {
    if (job.endedAt) fn();
    else job.waiters.push(fn);
  }

  killGroup(job, sig = 'SIGTERM') {
    if (job.endedAt) return;
    try { process.kill(-job.pgid, sig); } catch { /* already gone */ }
    if (sig === 'SIGTERM') setTimeout(() => { if (!job.endedAt) { try { process.kill(-job.pgid, 'SIGKILL'); } catch { /* gone */ } } }, 3000).unref();
  }

  cancel(id) {
    const j = this.get(id);
    if (!j) return null;
    j.cancelled = true;
    this.killGroup(j);
    return j;
  }

  /// STOP and shutdown: no grace period.
  killAll(sig = 'SIGKILL') { for (const j of this.map.values()) if (!j.endedAt) { j.cancelled = true; try { process.kill(-j.pgid, sig); } catch { /* gone */ } } }

  running() { return [...this.map.values()].filter(j => !j.endedAt); }

  view(job, maxChars = 12_000) {
    let out = job.head + (job.dropped ? `\n… [${job.dropped} characters dropped] …\n` : '') + job.tail;
    let cut = 0;
    if (out.length > maxChars) { cut = out.length - maxChars; out = out.slice(0, 2000) + `\n… [${cut} characters not shown - the end follows] …\n` + out.slice(-(maxChars - 2000)); }
    return {
      job_id: job.id, kind: job.kind, running: !job.endedAt,
      exit_code: job.exitCode, signal: job.signal, timed_out: job.timedOut, cancelled: job.cancelled,
      seconds: Math.round(((job.endedAt || Date.now()) - job.startedAt) / 100) / 10,
      output: out,
    };
  }

  statusList(owns = () => true) {
    return [...this.map.values()].filter(owns).slice(-20).map(j => ({ id: j.id, kind: j.kind, pgid: j.pgid, startedAt: j.startedAt,
      running: !j.endedAt, summary: j.summary }));
  }

  prune() {
    const done = [...this.map.values()].filter(j => j.endedAt).sort((a, b) => a.endedAt - b.endedAt);
    while (done.length > 30) this.map.delete(done.shift().id);
  }
}
