// Loaded only in the real gateway child by remote-agents-gateway.mjs.
// EPIPE/ECONNRESET are OS-dependent. First perform a REAL HTTP request to the
// stand-in board, require its socket to close, then translate only that error's
// cause code. Never call agentsSender or replace its retry loop/model/proxy.
const fs = require('node:fs');
const file = process.env.AGENTS_GATEWAY_FAULT_FILE, trace = process.env.AGENTS_GATEWAY_TRACE;
if (!file || !trace || !process.env.STOP_E2E_ROOT || !file.startsWith(process.env.STOP_E2E_ROOT + '/')) throw new Error('missing agents gateway fixture');
const realFetch = globalThis.fetch;
const snapshots = new Map();
globalThis.fetch = async (input, options) => {
  const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
  if (url.pathname !== '/api/display/agents' || url.hostname !== '127.0.0.1') return realFetch(input, options);
  const snap = JSON.parse(options.body);
  // Pin the fault to this snapshot, including its retries. A timer round still
  // finishing when the parent selects the next case must keep its original fault.
  if (!snapshots.has(snap.at)) snapshots.set(snap.at, JSON.parse(fs.readFileSync(file, 'utf8')));
  const cfg = snapshots.get(snap.at);
  const entry = { scenario: cfg.name, snapshot: snap.at };
  const headers = new Headers(options.headers);
  headers.set('x-cmcp-test-scenario', cfg.name);
  try {
    const response = await realFetch(input, { ...options, headers });
    fs.appendFileSync(trace, JSON.stringify({ ...entry, status: response.status }) + '\n');
    return response;
  } catch (e) {
    const originalCode = e?.cause?.code;
    if (cfg.code && ['UND_ERR_SOCKET', 'ECONNRESET', 'EPIPE'].includes(originalCode)) {
      e = Object.assign(new TypeError(e.message), { cause: Object.assign(new Error('fixture closed socket'), { code: cfg.code }) });
    }
    fs.appendFileSync(trace, JSON.stringify({ ...entry, originalCode, code: e?.cause?.code, error: e.name }) + '\n');
    throw e;
  }
};
