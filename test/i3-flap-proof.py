#!/usr/bin/env python3
"""I3: isolated copies of the tests, deliberate delays, red mutants, then green again.

TMPDIR must be <worktree>/.tmp. No product file is edited. --full repeats the
whole selected test three times; otherwise T13 / S are the focused repetitions.
Every child has a process group; SIGINT/SIGTERM/SIGHUP reap it and the groups
registered by bro-runtime before deleting our copies and temporary directory.
"""
import argparse
import json
import os
from pathlib import Path
import re
import shlex
import shutil
import signal
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parent.parent
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('target', choices=['t13', 'panel'])
parser.add_argument('--report', type=Path, required=True)
parser.add_argument('--full', action='store_true')
args = parser.parse_args()
tmp = ROOT / '.tmp'
if Path(os.environ.get('TMPDIR', '')).resolve() != tmp.resolve():
    parser.error('export TMPDIR="$PWD/.tmp" from the worktree first')
args.report.mkdir(parents=True, exist_ok=True)
work = Path(tempfile.mkdtemp(prefix='i3-proof-', dir=tmp))
copies, active = [], None
registry = work / 'groups'
node = shutil.which('node')


def cleanup():
    if active and active.poll() is None:
        try:
            os.killpg(active.pid, signal.SIGTERM)
            active.wait(timeout=5)
        except (ProcessLookupError, subprocess.TimeoutExpired):
            pass
        if active.poll() is None:
            os.killpg(active.pid, signal.SIGKILL)
            active.wait()
    if registry.exists():
        for pid in set(registry.read_text().split()):
            if pid.isdigit() and int(pid) > 1:
                try:
                    os.killpg(int(pid), signal.SIGKILL)
                except ProcessLookupError:
                    pass
        registry.unlink()
    for path in copies:
        path.unlink(missing_ok=True)


def interrupted(sig, _frame):
    raise SystemExit(128 + sig)


for sig in (signal.SIGINT, signal.SIGTERM, signal.SIGHUP):
    signal.signal(sig, interrupted)


def disk(label):
    result = subprocess.run(['df', '-h', '/'], capture_output=True, text=True, check=True)
    with (args.report / 'disk.log').open('a') as log:
        log.write(f'{label}\n{result.stdout}')
    if shutil.disk_usage('/').free < 5 * 1024**3:
        raise RuntimeError('free disk space below 5 GiB; stopped')


def variant(label, source):
    # A sibling keeps the test's existing relative imports and ROOT calculation.
    path = ROOT / 'test' / f'.i3-{work.name}-{label}.mjs'
    path.write_text(source)
    copies.append(path)
    return path


def replace(source, before, after):
    if source.count(before) != 1:
        raise RuntimeError(f'mutation anchor must occur exactly once: {before!r}')
    return source.replace(before, after)


def run(label, script, env=None, only=None, red=None):
    global active
    disk(f'{label} BEFORE')
    # A separate temp subtree per run also lets the supervisor clean up after a hung test.
    case_tmp = work / label
    case_tmp.mkdir()
    case_env = {k: v for k, v in os.environ.items()
                if not k.startswith(('CMCP_', 'CLAUDE_CODE_', 'K1_', 'QUIT_'))
                and k not in ('CLAUDECODE', 'NODE_OPTIONS', 'STOP_E2E_ROOT', 'BRO_TEST_GROUPS')}
    case_env.update(TMPDIR=str(case_tmp), BRO_TEST_GROUPS=str(case_tmp / 'groups'))
    case_env.update(env or {})
    command = [node, '--no-warnings', str(script)] + (['--only', only] if only else [])
    log_path = args.report / f'{label}.log'
    print(f'RUN {label}: {shlex.join(command)} env={json.dumps(env or {})}', flush=True)
    try:
        with log_path.open('w') as log:
            active = subprocess.Popen(command, cwd=ROOT, env=case_env, stdout=log,
                                      stderr=subprocess.STDOUT, start_new_session=True)
            result = active.wait(timeout=2400 if args.full else 600)
        output = log_path.read_text()
        correct = result == (1 if red else 0) and (red is None or re.search(red, output))
        lines = [line for line in output.splitlines() if line.startswith(('OK ', 'DUMP', 'ALL OK', 'ALT BESTAAET'))]
        print(f'{label}: exit={result}, OK={sum(x.startswith("OK ") for x in lines)}, '
              f'DUMP={sum(x.startswith("DUMP ") for x in lines)}, expected={"red" if red else "green"}', flush=True)
        for line in lines:
            if line.startswith('DUMP '):
                print(line, flush=True)
        if not correct:
            raise RuntimeError(f'{label}: unexpected result; see {log_path}')
        return output
    finally:
        # Node normally removes its groups file itself. A timed-out/terminated run may not have.
        global registry
        registry = case_tmp / 'groups'
        saved = list(copies)
        copies.clear()  # variants are reused by the positive control after the mutant
        try:
            cleanup()
        finally:
            copies.extend(saved)
            shutil.rmtree(case_tmp, ignore_errors=True)
            disk(f'{label} AFTER')


try:
    if args.target == 'panel' or args.full:
        try:
            ps = subprocess.run(['/bin/ps', '-o', 'ppid=', '-p', str(os.getpid())], capture_output=True, text=True)
        except PermissionError as error:
            print(f'UMÅLT: /bin/ps is required; {error}', flush=True)
            raise SystemExit(77)
        if ps.returncode:
            print(f'UMÅLT: /bin/ps is required; exit={ps.returncode}, {ps.stderr.strip()}', flush=True)
            raise SystemExit(77)
    if args.target == 't13':
        script = ROOT / 'test/remote-postbud-zombie.mjs'
        source = script.read_text()
        for i in range(1, 4):
            run(f't13-green-{i}', script, {} if args.full else {'K1_ONLY': 'T13'})

        # M1: removing the completed-launch barrier closes while the stub is still
        # returning from its first beat. The live stop then misses its unchanged 5 s contract.
        env = {'K1_ONLY': 'T13', 'K1_T13_AFTER_BEAT_MS': '7000'}
        before = 'return observed.sid && observed.beat && observed.settled && observed.launched && observed.zombieRemembered;'
        mutated = replace(source, before, 'return observed.sid && observed.beat && observed.zombieRemembered;')
        run('t13-launch-delay-green', script, env)
        output = run('t13-no-launch-barrier-red', variant('no-launch-barrier', mutated), env,
                     red=r'DUMP T13 a-close-clears-live-postbude-before-the-dead-listing:.*new postbud stopped \d+ ms')
        if int(re.search(r'DUMP T13 .*new postbud stopped (\d+) ms', output)[1]) < 5000:
            raise RuntimeError('launch-barrier mutant failed for a reason other than the delayed live stop')
        run('t13-launch-delay-restored', script, env)

        # M2: delay only the gateway's final 300 ms shutdown flush by another 4 s.
        # This takes the valid synthetic shutdown over the old test's 15 s, still below 30 s.
        trace = work / 'flush-delay.jsonl'
        preload = work / 'flush-delay.cjs'
        preload.write_text('''if (process.argv.includes('serve')) {
  const original = globalThis.setTimeout;
  globalThis.setTimeout = function (fn, ms, ...rest) {
    if (ms === 300) {
      require('node:fs').appendFileSync(TRACE, JSON.stringify({ pid: process.pid, ms: 4300 }) + '\\n');
      ms = 4300;
    }
    return original(fn, ms, ...rest);
  };
}
'''.replace('TRACE', json.dumps(str(trace))))
        anchor = 'NODE_OPTIONS: `--require ${JSON.stringify(SHIM)}`'
        delayed = replace(source, anchor, anchor[:-1] + ' --require ' + str(preload) + '`')
        positive = variant('flush-delay', delayed)
        old_cap = replace(delayed, 'const GATEWAY_CLOSE_MS = 120_000;', 'const GATEWAY_CLOSE_MS = 15_000;')
        old_cap = replace(old_cap, 'closed.elapsedMs < 30_000', 'closed.elapsedMs < 15_000')
        run('t13-flush-delay-green', positive, {'K1_ONLY': 'T13'})
        if len(trace.read_text().splitlines()) != 1:
            raise RuntimeError('positive control did not delay exactly one final flush')
        run('t13-old-15s-red', variant('old-15s', old_cap), {'K1_ONLY': 'T13'},
            red=r'DUMP T13 .*signal SIGKILL after \d+ ms; shutdown reported true; guard expired true')
        count = len(trace.read_text().splitlines())
        # Under load the obsolete 15 s guard can kill even BEFORE the final flush.
        if count not in (1, 2):
            raise RuntimeError('mutant delayed more than one final flush')
        run('t13-flush-delay-restored', positive, {'K1_ONLY': 'T13'})
        if len(trace.read_text().splitlines()) != count + 1:
            raise RuntimeError('restored positive control did not delay exactly one final flush')
        shutil.copyfile(trace, args.report / 'flush-delay.jsonl')
    else:
        script = ROOT / 'test/remote-panel-quit.mjs'
        source = script.read_text()
        for i in range(1, 4):
            run(f'panel-green-{i}', script, only=None if args.full else 'S')

        # Delay only the harness's start action. The first reply is deliberately
        # childRunning:false/hasKey:false; later real gateway + panel signals are ready.
        swift = (ROOT / 'test/remote-stop-harness.swift').read_text()
        old = '''            panel.setRemote(true)
            // the panel sends its signed remoteEnabled 0.5 s after the key line; answer once that has happened
            DispatchQueue.main.asyncAfter(deadline: .now() + 1.0) { panel.refresh(); answer(panel, cmd) }'''
        new = '''            DispatchQueue.main.asyncAfter(deadline: .now() + 2.0) { panel.setRemote(true) }
            answer(panel, cmd)'''
        delayed_swift = work / 'delayed-start.swift'
        delayed_swift.write_text(replace(swift, old, new))
        delayed = replace(source, "join(ROOT, 'test/remote-stop-harness.swift')", json.dumps(str(delayed_swift)))
        before = 'const owned = !!st && state.childRunning && state.hasKey && state.gatewayPid === st.pid && parent.pid === h.p.pid;'
        old_ack = replace(delayed, before, 'const owned = !!st && started.childRunning && started.hasKey && parent.pid === h.p.pid;')
        positive = variant('panel-start-delay', delayed)
        run('panel-start-delay-green', positive, only='S')
        output = run('panel-stale-start-red', variant('panel-stale-start', old_ack), only='S',
                     red=r'DUMP S setup panel-owned gateway with a working login .*"owned":false')
        line = next(x for x in output.splitlines() if x.startswith('DUMP S setup panel-owned'))
        observed = json.loads(line[line.index('{'):])
        if not (observed['started']['childRunning'] is False and observed['state']['childRunning'] is True
                and observed['state']['hasKey'] is True and observed['token'] == 400):
            raise RuntimeError('panel mutant failed without the expected stale-vs-current ownership evidence')
        run('panel-start-delay-restored', positive, only='S')
    print('ALL I3 PROOFS OK', flush=True)
finally:
    cleanup()
    shutil.rmtree(work, ignore_errors=True)
