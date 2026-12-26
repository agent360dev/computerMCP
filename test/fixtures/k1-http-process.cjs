// Executed only through copies under the fixture's bin directory.
const fs = require('node:fs'), path = require('node:path'), cp = require('node:child_process');
const root = process.env.K1_HTTP_ROOT;
const cfg = JSON.parse(fs.readFileSync(path.join(root, 'fixture.json'), 'utf8'));
const kind = path.basename(process.argv[1]), argv = process.argv.slice(2);
const record = (extra = {}) => fs.appendFileSync(path.join(root, 'calls.jsonl'), JSON.stringify({ kind, argv, cwd: process.cwd(), ...extra }) + '\n');
const arg = flag => argv[argv.indexOf(flag) + 1];
if (kind === 'helper-stub') {
  const stdin = argv[0] === 'wait-for' ? fs.readFileSync(0, 'utf8') : '';
  record({ stdin });
  let r;
  switch (argv[0]) {
    case 'permissions': r = { accessibility: false, screenRecording: true, macos: 'K1-HTTP-26.1' }; break;
    case 'apps': r = { apps: [{ name: 'K1 HTTP Notes', bundleId: 'dk.fixture.http.notes', pid: 4321, active: false }] }; break;
    case 'wait-for': {
      const match = argv.includes('--match-stdin') ? JSON.parse(stdin) : {};
      r = match.title === 'K1 søgefelt' && match.contains === 'fixture-æøå'
        ? { found: true, matches: [{ id: 'http-field-27', role: 'AXTextField', title: match.title }] }
        : { ok: false, code: 'timeout', error: 'K1 HTTP fixture: matching element absent' };
      break;
    }
    default: r = { ok: false, code: 'unexpected-fixture-command', error: argv[0] };
  }
  console.log(JSON.stringify({ ok: true, ...r }));
  process.exitCode = r.ok === false ? 1 : 0;
} else if (kind === 'claude') {
  if (argv[0] === 'agents') {
    const live = fs.readFileSync(path.join(root, 'live.json'), 'utf8');
    record({ live: JSON.parse(live) }); console.log(live);
  }
  else if (argv[0] === '-p') {
    record({ hidden: process.env.CMCP_HIDDEN_RUN });
    console.log(JSON.stringify({ type: 'result', result: 'K1 CLAUDE RESULT', session_id: 'k1-headless' }));
  } else if (argv.includes('--session-id')) {
    record();
    const sid = arg('--session-id'), prompt = argv.at(-1), cwd = process.cwd();
    const dir = path.join(cfg.claude, cwd.replace(/[^a-zA-Z0-9]/g, '-'));
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, sid + '.jsonl'), ['user', 'assistant'].map(type => JSON.stringify({
      sessionId: sid, cwd, timestamp: new Date().toISOString(), type,
      message: { role: type, content: type === 'user' ? prompt : [{ type: 'text', text: 'K1 start received' }] },
    })).join('\n') + '\n');
    fs.writeFileSync(path.join(root, 'live.json'), JSON.stringify([{ sessionId: sid, pid: process.pid, name: 'K1 new chat', cwd, kind: 'interactive', status: 'busy' }]));
    // Keep the observed PID alive through both bridge_start calls. Cleanup
    // stops the gateway's own process group, including opener and this child.
    // 4/12: 180 s, not 30 - remote-bridge-start-deadline.mjs starts with a
    // 30-s wait, re-checks three times (15 s each) and then checks this PID
    // is still alive.
    setTimeout(() => {}, 180000);
  } else { record(); process.exitCode = 99; }
} else if (kind === 'codex') {
  record({ hidden: process.env.CMCP_HIDDEN_RUN });
  if (argv[0] !== 'exec' || !argv.includes('-o')) process.exitCode = 99;
  else { fs.writeFileSync(arg('-o'), 'K1 CODEX RESULT'); console.log('K1 CODEX PROGRESS'); }
} else if (kind === 'opener-stub') {
  const file = argv[1];
  if (argv[0] !== '-g' || !file.startsWith(root + path.sep)) throw new Error('Not a fixture command');
  const command = fs.readFileSync(file, 'utf8');
  if (!command.includes(`exec '${path.join(root, 'bin', 'claude')}'`)) throw new Error('Not the fixture agent');
  record({ command });
  // -f: no personal zsh startup files; this is the generated command, not a GUI.
  const result = cp.spawnSync('/bin/zsh', ['-f', file], { env: process.env, encoding: 'utf8' });
  process.stdout.write(result.stdout || ''); process.stderr.write(result.stderr || '');
  process.exitCode = result.status ?? 99;
} else throw new Error('Unknown fixture executable');
