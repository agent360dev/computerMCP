// Real loopback identity for model/hook tests that do not need a full gateway.
// Runs in a child because those tests deliberately make synchronous hook calls.
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
// answerAfterMs (I4, 23/11): a gateway that is alive but answers /healthz late - its event loop busy, as under load
export async function gatewayFixture({ answerAfterMs = 0 } = {}) {
  const runId = randomUUID();
  const child = spawn(process.execPath, ['-e', `
    const http = require('node:http');
    const identity = { pid: process.pid, panelPid: process.ppid, runId: ${JSON.stringify(runId)}, remoteEnabled: true };
    const s = http.createServer((q,r) => { const end = () => r.end(JSON.stringify(identity)); ${Number(answerAfterMs) || 0} ? setTimeout(end, ${Number(answerAfterMs) || 0}) : end(); });
    s.listen(0, '127.0.0.1', () => console.log(JSON.stringify({ ...identity, port: s.address().port })));
    process.stdin.resume(); process.stdin.on('end', () => process.exit(0));
  `], { stdio: ['pipe', 'pipe', 'inherit'] });
  const identity = await new Promise((resolve, reject) => {
    child.once('error', reject); child.once('exit', c => reject(new Error(`fixture exit ${c}`)));
    child.stdout.once('data', d => resolve(JSON.parse(String(d))));
  });
  child.unref(); child.stdin.unref(); child.stdout.unref();
  return identity;
}
