#!/usr/bin/env python3
"""C1-C8: green -> named red assertion -> restored green, without git checkout.

  python3 .github/mutanter-bro.py --check       # unique anchors, no mutations
  python3 .github/mutanter-bro.py              # all 16 mutations (C8 = M1-M9)
  python3 .github/mutanter-bro.py C1 C8-M1 C8-M3 C8-M9

Like mutant-porte.py, but also restores/retests after EACH mutant, owns process
groups, handles SIGTERM/SIGHUP, and confines temporary files/logs to this tree.
A timeout, crash, wrong DUMP, blocked listener or red baseline is never proof.
"""
import argparse
import hashlib
import os
from pathlib import Path
import re
import shutil
import signal
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
REMOTE = 'mcp-server/remote/'
BRIDGE = 'test/remote-bridge-b11.mjs'
AGENTS = 'test/remote-agents-gateway.mjs'


def mutant(id, file, pairs, test, expected, env=None):
    return dict(id=id, file=file, pairs=pairs, test=test, expected=expected, env=env or {})


GATE = "        if (!SOCKET_CLOSED.includes(e?.cause?.code)) throw e;\n        retried = e.cause.code;\n"
RETRY = "        r = await whiteboard.raw('/api/display/agents', snap);\n      }\n"
MUTANTS = [
    # Exact B11 mutations RC2a, RC3a, RC4e, RC5a (T7, T4, T9b, T10).
    mutant('C1', REMOTE + 'tools.js', [("      if (unanswered) { n += b.markBlocked(d.id, unanswered); continue; }\n", '')],
           BRIDGE, 'C1 HTTP unanswered wake is blocked after 60 s'),
    mutant('C2', REMOTE + 'bridge.js', [("  markUnreachable(sessionId, reason) {\n    const r = clip(String(reason), 300);",
           "  markUnreachable(sessionId, reason) {\n    return 0;\n    const r = clip(String(reason), 300);")],
           BRIDGE, 'C2 HTTP three failed reopens give an unreachable receipt'),
    mutant('C3', REMOTE + 'bridge.js', [("  modActive(s, within = 90_000) { return !!(s && s.mod_at && now() - s.mod_at < within) && !this.wedgedHolds(s).length; }",
           "  modActive(s, within = 90_000) { return !!(s && s.mod_at && now() - s.mod_at < within); }")],
           BRIDGE, 'C3 HTTP a wedged mod cannot hide the next stuck delivery'),
    mutant('C4', REMOTE + 'bridge.js', [("    if (!re.test(l)) return false;                            // cheap first: most lines never name it\n",
           "    if (re.test(l)) return true;\n")], BRIDGE, 'C4 HTTP an enqueued prompt is never proof of entry'),
    # This guard belongs to the stand-in RECEIVER. The gateway sends signatures;
    # it does not receive its own webhook. Forged HTTP probes prove the receiver.
    mutant('C5', 'test/remote-doorbell-e2e.mjs', [("  if (!sigOk) { res.writeHead(401); return res.end(); }",
           "  if (false) { res.writeHead(401); return res.end(); }")],
           'test/remote-doorbell-e2e.mjs', 'C5 signature rejects missing'),
    mutant('C6', REMOTE + 'cli.js', [("      if (beating || young.length || (listed.length && !servesThis)) {",
           "      if (beating || listed.length) {")], 'test/remote-postbud-zombie.mjs',
           'T1a dead-postbud-listing-is-not-counted: exactly one start', {'K1_ONLY': 'T1a'}),
    mutant('C7', REMOTE + 'tunnel.js', [("  if (!isOrphanTunnel({ pid, comm, ppid })) return null;",
           "  // mutant: every recorded pid is killed, regardless of ownership")],
           'test/remote-robust.mjs', '...and leaves a tunnel whose parent is alive'),
]
AGENT_MUTANTS = [
    ('M1', [(GATE, '        throw e;\n')], 'R1 gateway retries UND_ERR_SOCKET once and delivers'),
    ('M2', [(GATE, "        retried = e?.cause?.code || e.name || 'any';\n")], 'R2 gateway never retries a refused port'),
    ('M3', [(RETRY, "        try { r = await whiteboard.raw('/api/display/agents', snap); } catch { r = await whiteboard.raw('/api/display/agents', snap); }\n      }\n")],
     'R3 gateway stops after exactly two closed sockets'),
    ('M4', [(RETRY, RETRY + "      if (r.status !== 200) r = await whiteboard.raw('/api/display/agents', snap);\n")], 'R4 gateway never retries HTTP 400'),
    ('M5', [("${e.message}${e?.cause?.code ? ` (${e.cause.code})` : ''}", '${e.message}')], 'R5 gateway logs the socket cause code'),
    ('M6', [("        if (retried) status.activity(", "        if (false) status.activity(")], 'R6 gateway logs successful retry UND_ERR_SOCKET'),
    ('M7', [("['ECONNRESET', 'UND_ERR_SOCKET', 'EPIPE']", "['UND_ERR_SOCKET', 'EPIPE']")], 'R1 gateway retries ECONNRESET once and delivers'),
    ('M8', [("['ECONNRESET', 'UND_ERR_SOCKET', 'EPIPE']", "['ECONNRESET', 'EPIPE']")], 'R1 gateway retries UND_ERR_SOCKET once and delivers'),
    ('M9', [("['ECONNRESET', 'UND_ERR_SOCKET', 'EPIPE']", "['ECONNRESET', 'UND_ERR_SOCKET']")], 'R1 gateway retries EPIPE once and delivers'),
]
MUTANTS += [mutant('C8-' + id, REMOTE + 'overview.js', pairs, AGENTS, expected, {'AGENTS_RETRY_ONLY': '1'})
            for id, pairs, expected in AGENT_MUTANTS]


class Interrupted(Exception):
    pass


def interrupted(signum, _frame):
    raise Interrupted(f'interrupted by {signal.Signals(signum).name}')


def disk(label):
    print(f'DISK {label}\n' + subprocess.check_output(['df', '-h', '/'], text=True).strip(), flush=True)
    if shutil.disk_usage('/').free < 5 * 1024**3:
        raise RuntimeError('under 5 GiB free: stopped; own temporary test directories are removed')


def apply(original, m):
    source = original.decode('utf-8')
    for old, new in m['pairs']:
        count = source.count(old)
        if count != 1:
            raise ValueError(f"{m['id']}: anchor occurs {count} times in {m['file']}")
        source = source.replace(old, new, 1)
    return source.encode('utf-8')


def run_test(m, label, args):
    disk('before ' + label)
    child = None
    try:
        with tempfile.TemporaryDirectory(prefix='bro-test-', dir=ROOT / '.tmp') as tmp:
            groups_file = Path(tmp) / 'groups'
            env = {**os.environ, **m['env'], 'TMPDIR': tmp, 'BRO_TEST_GROUPS': str(groups_file),
                   'CMCP_STATUS_IKON': '0', 'CMCP_BEHOLD_PROEVEMAPPER': '0'}
            try:
                child = subprocess.Popen(['node', '--no-warnings', m['test']], cwd=ROOT, env=env,
                                         stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, start_new_session=True)
                try:
                    output, _ = child.communicate(timeout=args.timeout)
                    rc = child.returncode
                except subprocess.TimeoutExpired:
                    os.killpg(child.pid, signal.SIGTERM)
                    try:
                        output, _ = child.communicate(timeout=8)
                    except subprocess.TimeoutExpired:
                        os.killpg(child.pid, signal.SIGKILL)
                        output, _ = child.communicate()
                    rc = 'timeout'
            finally:
                if child:
                    # Let the test's signal handler stop its detached children first.
                    if child.poll() is None:
                        os.killpg(child.pid, signal.SIGTERM)
                        try:
                            child.communicate(timeout=8)
                        except subprocess.TimeoutExpired:
                            os.killpg(child.pid, signal.SIGKILL)
                            child.communicate()
                    try:
                        os.killpg(child.pid, signal.SIGKILL)
                    except ProcessLookupError:
                        pass
                # Detached groups recorded by bro-runtime and the postbud fixture.
                # This is needed even after a forced timeout/crash of the test.
                if groups_file.exists():
                    for value in set(groups_file.read_text().splitlines()):
                        if value.isdigit() and int(value) > 1:
                            try:
                                os.killpg(int(value), signal.SIGKILL)
                            except ProcessLookupError:
                                pass
        log = ROOT / '.tmp/mutanter-bro-logs' / (label + '.log')
        log.parent.mkdir(exist_ok=True)
        log.write_text(output, encoding='utf-8')
        ok = sum(line.startswith('OK  ') for line in output.splitlines())
        bad = sum(line.startswith('DUMP ') for line in output.splitlines())
        print(f"RUN {label}: rc={rc}, {ok} OK, {bad} DUMP; {log.relative_to(ROOT)}", flush=True)
        return rc, output
    finally:
        disk('after ' + label)


def green(result):
    rc, output = result
    return rc == 0 and 'OK  ' in output and not re.search(r'^DUMP ', output, re.M)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('ids', nargs='*', help='C1..C7, C8 (all nine), or C8-M1..C8-M9')
    parser.add_argument('--check', action='store_true', help='validate unique anchors only')
    parser.add_argument('--timeout', type=float, default=180, help='seconds per test (default 180)')
    args = parser.parse_args()
    wanted = set(args.ids)
    unknown = wanted - {m['id'] for m in MUTANTS} - {'C8'}
    if unknown:
        parser.error('unknown mutants: ' + ', '.join(sorted(unknown)))
    selected = [m for m in MUTANTS if not wanted or m['id'] in wanted or 'C8' in wanted and m['id'].startswith('C8-')]
    for m in selected:
        original = (ROOT / m['file']).read_bytes()
        apply(original, m)
        line = original.decode('utf-8').split(m['pairs'][0][0], 1)[0].count('\n') + 1
        print(f"ANCHOR {m['id']} {m['file']}:{line} -> {m['test']} :: {m['expected']}", flush=True)
    if args.check:
        print(f'{len(selected)} anchors OK; no tests run')
        return 0
    (ROOT / '.tmp').mkdir(exist_ok=True)
    for sig in (signal.SIGINT, signal.SIGTERM, signal.SIGHUP):
        signal.signal(sig, interrupted)
    baselines, caught, survived, errors = {}, 0, 0, 0
    for m in selected:
        key = (m['test'], tuple(sorted(m['env'].items())))
        if key not in baselines:
            result = run_test(m, m['id'] + '-baseline', args)
            baselines[key] = green(result)
            if not baselines[key]:
                print('BASELINE NOT GREEN: ' + '\n'.join(result[1].splitlines()[-12:]), flush=True)
        if not baselines[key]:
            errors += 1
            print(f"UNMEASURED {m['id']}: baseline not green; no mutation applied", flush=True)
            continue
        path = ROOT / m['file']
        original = path.read_bytes()
        digest = hashlib.sha256(original).digest()
        changed = apply(original, m)
        try:
            path.write_bytes(changed)
            rc, output = run_test(m, m['id'] + '-red', args)
        finally:
            path.write_bytes(original)
            if hashlib.sha256(path.read_bytes()).digest() != digest:
                raise RuntimeError(f'{path} was NOT restored')
        restored = run_test(m, m['id'] + '-restored', args)
        if not green(restored):
            errors += 1
            baselines[key] = False
            print(f"UNMEASURED {m['id']}: restored test is not green", flush=True)
            continue
        expected = [line for line in output.splitlines() if line.startswith('DUMP ' + m['expected'])]
        instrument = re.search(r'^DUMP (no exception|instrument )|listen (?:EPERM|EACCES)|SyntaxError:', output, re.M)
        if rc == 1 and expected and not instrument:
            caught += 1
            print(f"CAUGHT {m['id']}: {expected[0]}", flush=True)
        elif rc == 0:
            survived += 1
            print(f"SURVIVED {m['id']}", flush=True)
        else:
            errors += 1
            print(f"UNMEASURED {m['id']}: rc={rc}, expected DUMP={len(expected)}, instrument={bool(instrument)}", flush=True)
    print(f'{caught} caught, {survived} survived, {errors} unmeasured/errors', flush=True)
    return int(bool(survived or errors))


if __name__ == '__main__':
    try:
        sys.exit(main())
    except (Interrupted, RuntimeError, ValueError) as exc:
        print(f'ABORT: {exc}', flush=True)
        sys.exit(2)
