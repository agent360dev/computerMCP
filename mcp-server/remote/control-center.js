// Computer MCP Remote - Agent & Task Control Center, read-only MVP (8/11, delivery #70).
//
// One snapshot of every Claude Code / Codex chat on this Mac: who it is, what state it is in, whether an instruction can
// reach it now, what the queue holds for it, and which background jobs it started - each fact marked with WHERE it comes
// from: "observed" (Claude Code's own list of live sessions, the process table, file times, the queue's own records) or
// "claimed" (what an agent wrote in a report). It reads; it changes nothing, starts nothing, sends nothing.
//
// Background jobs: a chat's Bash commands run under its own process; a job it started stays in that process tree, or - when
// detached (nohup, &) and adopted by launchd - still carries the chat's session id in its shell wrapper's command line
// (CODEX_COMPANION_SESSION_ID, measured 8/11). So an IDLE chat with a job running is shown as "idle, job running", never as
// stopped. MCP servers a chat runs are tools, not jobs, and are counted apart.

import { execFileSync } from 'node:child_process';
import { basename } from 'node:path';
import { Bridge, discover, liveClaudeSessions } from './bridge.js';
import { redactSecrets, clip } from './state.js';
import { hmText } from './slice.js';

const MCP = /mcp[-_]server|computer-mcp|browser-mcp|\/mcp-server\/|chrome-devtools-mcp|playwright-mcp|mcp-remote|@modelcontextprotocol|ms-365-mcp/i;
const WRAPPER = /^\/bin\/zsh -c source .*shell-snapshots/;
const MARK = /CODEX_COMPANION_SESSION_ID='([0-9a-f-]{36})'/;
/// What a job is, in one word: the script it runs (kopier.sh, beviskort.sh), else the program.
export function jobLabel(cmd) {
  const toks = String(cmd).split(/\s+/);
  const script = toks.find(t => /\.(sh|mjs|js|py|ts|rb)$/.test(t));
  return basename(script || toks[0] || '').slice(0, 40);
}
/// Test chats (Computer MCP's own live tests) are not the owner's work: hidden unless asked for.
const isTest = (cwd, name) => /\/\.playwright-mcp\/cmcp-mod-live\//.test(cwd || '') || /^Testchat|^Svar kun med ordet/.test(name || '');
const ago = (ms, now) => { const s = Math.round((now - ms) / 1000); return s < 90 ? `${s} s` : s < 5400 ? `${Math.round(s / 60)} min` : s < 172800 ? `${Math.round(s / 3600)} h` : `${Math.round(s / 86400)} d`; };

export function readProcesses() {
  const out = execFileSync('/bin/ps', ['-axo', 'pid=,ppid=,etime=,command='], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  return out.split('\n').map(l => l.match(/^\s*(\d+)\s+(\d+)\s+(\S+)\s+(.*)$/)).filter(Boolean).map(m => ({ pid: +m[1], ppid: +m[2], etime: m[3], cmd: m[4] }));
}

/// Which background jobs belong to which chat: the process tree under the chat's own process, plus detached jobs whose shell
/// wrapper names the chat's session id. Pure: the inputs are passed in (testable).
export function attributeJobs(live, procs) {
  const kids = new Map(); for (const p of procs) { if (!kids.has(p.ppid)) kids.set(p.ppid, []); kids.get(p.ppid).push(p); }
  const under = (pid) => { const out = [], st = [pid]; while (st.length) for (const c of kids.get(st.pop()) || []) { out.push(c); st.push(c.pid); } return out; };
  const bySession = new Map();
  const add = (sid, p) => { if (!bySession.has(sid)) bySession.set(sid, { jobs: [], tools: 0 }); const e = bySession.get(sid);
    if (MCP.test(p.cmd)) e.tools++; else if (!WRAPPER.test(p.cmd) && !/^\(.*\)$/.test(p.cmd)) e.jobs.push({ pid: p.pid, running: p.etime, what: jobLabel(p.cmd), cmd: clip(redactSecrets(p.cmd), 120) }); };
  const seen = new Set();
  for (const s of live) for (const p of under(s.pid)) { add(s.sessionId, p); seen.add(p.pid); }
  for (const p of procs) {                                   // detached: adopted by launchd, still naming the chat
    if (p.ppid !== 1 || seen.has(p.pid)) continue;
    const m = p.cmd.match(MARK); if (!m) continue;
    for (const c of [p, ...under(p.pid)]) if (!seen.has(c.pid)) { add(m[1], c); seen.add(c.pid); }
  }
  return bySession;
}

export function snapshot({ live = liveClaudeSessions({ fresh: true }), procs = null, bridge = null, recent = null, now = Date.now(), includeTests = false } = {}) {
  const b = bridge || new Bridge();
  const liveList = live || [];
  const jobs = attributeJobs(liveList, procs || readProcesses());
  const reg = new Map(b.sessions().map(s => [s.session_id, s]));
  const disc = recent || discover({ limit: 60 });
  const ids = new Set([...liveList.map(x => x.sessionId), ...reg.keys(), ...disc.filter(d => now - d.lastActivity < 24 * 3600_000).map(d => d.sessionId)]);
  const items = b.open(), pend = b.db.prepare("SELECT * FROM deliveries WHERE status IN ('pending','handed_over')").all();
  const postbud = b.postbudAlive ? b.postbudAlive() : false;
  const chats = [...ids].filter(Boolean).map(sid => {
    const l = liveList.find(x => x.sessionId === sid), s = reg.get(sid), d = disc.find(x => x.sessionId === sid);
    const j = jobs.get(sid) || { jobs: [], tools: 0 };
    const state = l ? (l.status || 'open') : 'closed';
    const wake = !s ? 'not registered - nothing reaches it' : (s.mod_at && now - s.mod_at < 90_000) ? 'its mod (within 2 s)'
      : state === 'closed' ? (postbud ? 'postbud continues it' : 'when it is opened') : state === 'busy' ? 'at the end of its turn'
      : postbud ? 'postbud wakes it' : 'only when the owner writes there';
    const myItems = items.filter(i => i.session_id === sid);
    const name = s?.label || d?.title?.slice(0, 50) || l?.name || sid.slice(0, 8);
    return {
      test: isTest(d?.cwd || s?.cwd || l?.cwd, name),
      name, session: sid, agent: s?.agent || d?.agent || 'claude',
      project: basename(d?.cwd || s?.cwd || l?.cwd || '') || '-',
      state: { value: state === 'idle' && j.jobs.length ? 'idle, job running' : state, source: l ? 'observed: claude agents' : 'observed: no live process' },
      lastActivity: d?.lastActivity ? { at: d.lastActivity, ago: ago(d.lastActivity, now), source: 'observed: transcript file time' } : null,
      registered: !!s, wake,
      jobs: j.jobs, tools: j.tools,
      queue: { questions: myItems.filter(i => i.kind === 'question').length, reports: myItems.filter(i => i.kind !== 'question').length,
        instructionsWaiting: pend.filter(x => x.session_id === sid).map(x => ({ id: x.id, status: x.status })),
        lastReport: myItems.at(-1) ? { text: clip(redactSecrets(myItems.at(-1).summary || ''), 100), source: 'claimed: the agent\'s report' } : null },
    };
  });
  const hiddenTests = chats.filter(c => c.test).length;
  if (!includeTests) for (let i = chats.length - 1; i >= 0; i--) if (chats[i].test) chats.splice(i, 1);
  const rank = { busy: 0, 'idle, job running': 1, idle: 2, open: 2, closed: 3 };
  chats.sort((x, y) => (rank[x.state.value] ?? 4) - (rank[y.state.value] ?? 4) || (y.lastActivity?.at || 0) - (x.lastActivity?.at || 0));
  return {
    at: now, postbud, queueMode: b.mode ? b.mode().mode : 'active', hiddenTests: includeTests ? 0 : hiddenTests,
    totals: { chats: chats.length, busy: chats.filter(c => c.state.value === 'busy').length, idleWithJob: chats.filter(c => c.state.value === 'idle, job running').length,
      idle: chats.filter(c => c.state.value === 'idle').length, closed: chats.filter(c => c.state.value === 'closed').length,
      questions: items.filter(i => i.kind === 'question').length, reports: items.filter(i => i.kind !== 'question').length, instructionsWaiting: pend.length },
    chats,
    tasks: { status: 'not built yet (phase 2): no task is shown that is not registered', items: [] },
  };
}

export function formatSnapshot(s) {
  const t = s.totals;
  const head = `Agents & tasks · ${hmText(s.at)} · ${t.chats} chats: ${t.busy} working, ${t.idleWithJob} idle with a job running, ${t.idle} idle, ${t.closed} closed · queue ${s.queueMode.toUpperCase()}: ${t.questions} questions, ${t.reports} reports, ${t.instructionsWaiting} instructions on their way · postbud ${s.postbud ? 'running' : 'not running'}`;
  const rows = s.chats.map(c => `${c.state.value.padEnd(18)} ${c.name.slice(0, 34).padEnd(34)} ${c.project.slice(0, 16).padEnd(16)} ${(c.lastActivity?.ago || '-').padStart(6)}  ${c.jobs.length ? `jobs ${c.jobs.length}: ${[...new Set(c.jobs.map(j => j.what))].slice(0, 3).join(', ')}` : ''}${c.queue.instructionsWaiting.length ? ` · ${c.queue.instructionsWaiting.length} instr.` : ''}${c.registered ? '' : ' · not registered'}`);
  return [head, '', ...rows, '', ...(s.hiddenTests ? [`(${s.hiddenTests} test chats hidden - --all shows them)`] : []), `Tasks: ${s.tasks.status}.`, 'Sources: state = Claude Code\'s live list; jobs = process table; last activity = transcript time; reports = the agents\' own words.'].join('\n');
}
