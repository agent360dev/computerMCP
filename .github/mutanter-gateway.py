#!/usr/bin/env python3
"""Gatewayens adgangsregler: grøn -> én tekstmutation -> den rette DUMP -> grøn.

Kør fra arbejdskopien: TMPDIR="$PWD/.tmp" python3 .github/mutanter-gateway.py
Som mutant-porte.py gendannes fra egne bytes, aldrig git. Timeout, signal,
kompileringsfejl, spring og en anden DUMP tæller ikke som mutationsbevis.
Fuld udskrift og en maskinlæsbar oversigt gemmes i .tmp/gateway-bevis-*.
"""
import argparse
import fcntl
import hashlib
import json
import os
from pathlib import Path
import shutil
import signal
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parent.parent


class Interrupted(Exception):
    def __init__(self, sig):
        self.sig = sig


def interrupted(sig, _frame):
    raise Interrupted(sig)


def kill_group(child):
    # TERM lets the test clean up its own detached Jobs/Swift groups first.
    # PermissionError: on macOS, killpg of a group that holds only zombies is EPERM, not ESRCH (measured 7/12-2026 02.05, and
    # again 10.27, when it stopped the whole run after PROBE4). The group is the test's own new session, so EPERM means nothing
    # alive is left in it - the same as gone.
    try:
        os.killpg(child.pid, signal.SIGTERM)
    except (ProcessLookupError, PermissionError):
        pass
    try:
        child.wait(timeout=5)
    except subprocess.TimeoutExpired:
        pass
    try:
        os.killpg(child.pid, signal.SIGKILL)
    except (ProcessLookupError, PermissionError):
        pass
    child.wait()


def labels(m):
    return [m['forventet'], *m.get('ogsaa', [])]


def has_line(output, prefix, label):
    return any(line == prefix + label or line.startswith(prefix + label + ' - ')
               for line in output.splitlines())


def green(result, expected):
    return (result['rc'] == 0 and not result['timeout']
            and not any(line.startswith(('DUMP', 'SPRUNGET OVER', 'UMÅLT', 'UMAALT'))
                        for line in result['output'].splitlines())
            and all(has_line(result['output'], 'OK   ', label) for label in expected))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--only', nargs='+', help='Kør kun disse mutantnavne (fx G1 G6).')
    parser.add_argument('--timeout', type=float, default=600, help='Sekunder pr. prøve, standard 600.')
    args = parser.parse_args()
    if args.timeout <= 0:
        parser.error('--timeout skal være positiv')
    mutants = json.loads((ROOT / '.github/mutanter-gateway.json').read_text())
    if args.only:
        unknown = set(args.only) - {m['navn'] for m in mutants}
        if unknown:
            parser.error('ukendte mutanter: ' + ', '.join(sorted(unknown)))
        mutants = [m for m in mutants if m['navn'] in args.only]
    tmp = Path(os.environ.get('TMPDIR', str(ROOT / '.tmp'))).resolve()
    if not tmp.is_relative_to(ROOT) or tmp == ROOT:
        parser.error('TMPDIR skal ligge under arbejdskopien, fx "$PWD/.tmp"')
    tmp.mkdir(parents=True, exist_ok=True)
    # Two runners must never mistake each other's mutation for the original.
    with (tmp / 'mutanter-gateway.lock').open('w') as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            print('FEJL: en gateway-mutantløber kører allerede', flush=True)
            return 1
        return exercise(mutants, tmp, args.timeout)


def exercise(mutants, tmp, timeout):
    logs = Path(tempfile.mkdtemp(prefix='gateway-bevis-', dir=tmp))
    summary = {'baselines': [], 'mutants': [], 'disk': []}
    print(f'Beviser: {logs.relative_to(ROOT)}', flush=True)

    def disk(when):
        measurement = subprocess.check_output(['df', '-h', '/'], text=True).strip()
        summary['disk'].append({'when': when, 'df': measurement})
        print(f'{when}\n{measurement}', flush=True)
        if shutil.disk_usage('/').free < 5 * 1024**3:
            raise RuntimeError('fri plads under 5 GiB; stoppet og egne prøvemapper ryddes')

    def run(m, phase):
        name = f"{m['navn']}-{phase}"
        disk(name + ' før')
        work = Path(tempfile.mkdtemp(prefix='gateway-run-', dir=tmp))
        command = ['node', m['proeve'], *m.get('args', [])]
        env = {**os.environ, 'TMPDIR': str(work), 'CMCP_STATE_DIR': str(work / 'state'),
               'CMCP_REMOTE_DIR': str(work / 'remote'), 'CMCP_WHITEBOARD_DIR': str(work / 'whiteboard'),
               'CMCP_STATUS_IKON': '0', 'CMCP_REMOTE_TEST': '1', 'CMCP_REMOTE_KEYCHAIN': '0'}
        env.pop('CMCP_PANEL_SOURCES', None)
        log = logs / f'{name}.log'
        timed_out = False
        try:
            with log.open('w') as output:
                child = subprocess.Popen(command, cwd=ROOT, env=env, start_new_session=True,
                                         stdout=output, stderr=subprocess.STDOUT)
                try:
                    child.wait(timeout=timeout)
                except subprocess.TimeoutExpired:
                    timed_out = True
                finally:
                    kill_group(child)
            result = {'command': command, 'rc': child.returncode, 'timeout': timed_out,
                      'log': str(log.relative_to(ROOT)), 'output': log.read_text(errors='replace')}
        finally:
            shutil.rmtree(work)
            disk(name + ' efter')
        return result

    caught = survivors = errors = 0
    try:
        baseline = {}
        for m in mutants:
            command = (m['proeve'], *m.get('args', []))
            if command in baseline:
                continue
            expected = [label for other in mutants if (other['proeve'], *other.get('args', [])) == command
                        for label in labels(other)]
            result = run(m, 'baseline')
            baseline[command] = green(result, expected)
            summary['baselines'].append({**result, 'green': baseline[command]})
            print(f"{'GRØN' if baseline[command] else 'FEJL'} grundlinje: {' '.join(result['command'])}", flush=True)
            if not baseline[command]:
                print(result['output'][-6000:], flush=True)
        for m in mutants:
            if not baseline[(m['proeve'], *m.get('args', []))]:
                errors += 1
                summary['mutants'].append({'name': m['navn'], 'result': 'baseline failed'})
                continue
            path = ROOT / m['fil']
            original = path.read_bytes()
            before, after = m['fra'].encode(), m['til'].encode()
            if original.count(before) != 1 or before == after:
                errors += 1
                print(f"FEJL {m['navn']}: anker findes {original.count(before)} gange", flush=True)
                summary['mutants'].append({'name': m['navn'], 'result': 'invalid anchor'})
                continue
            line = original[:original.index(before)].count(b'\n') + 1
            digest = hashlib.sha256(original).hexdigest()
            try:
                path.write_bytes(original.replace(before, after, 1))
                result = run(m, 'mutant')
            finally:
                path.write_bytes(original)
            if hashlib.sha256(path.read_bytes()).hexdigest() != digest:
                raise RuntimeError(f"{m['fil']} blev IKKE gendannet")
            red = result['rc'] == 1 and not result['timeout'] and all(
                has_line(result['output'], 'DUMP ', label) for label in labels(m))
            restored = run(m, 'restored')
            restored_green = green(restored, labels(m))
            if red and restored_green:
                verdict = 'caught'; caught += 1
            elif result['rc'] == 0 and not result['timeout'] and restored_green:
                verdict = 'survived'; survivors += 1
            else:
                verdict = 'error'; errors += 1
            evidence = [line for line in result['output'].splitlines()
                        if any(line == 'DUMP ' + label or line.startswith('DUMP ' + label + ' - ') for label in labels(m))]
            summary['mutants'].append({'name': m['navn'], 'file': m['fil'], 'line': line, 'result': verdict,
                                       'sha256': digest, 'evidence': evidence, 'mutated': result, 'restored': restored})
            print(f"{m['navn']} {verdict}: {'; '.join(evidence) or result['log']} · gendannet {'GRØN' if restored_green else 'RØD'}", flush=True)
        print(f'{caught}/{len(mutants)} fanget; {survivors} overlevede; {errors} fejl', flush=True)
        return int(bool(survivors or errors))
    finally:
        (logs / 'resultater.json').write_text(json.dumps(summary, ensure_ascii=False, indent=2) + '\n')


if __name__ == '__main__':
    for sig in (signal.SIGINT, signal.SIGTERM, signal.SIGHUP):
        signal.signal(sig, interrupted)
    try:
        sys.exit(main())
    except Interrupted as exc:
        print(f'AFBRUDT af signal {exc.sig}; kilden gendannet og prøven stoppet', flush=True)
        sys.exit(128 + exc.sig)
    except Exception as exc:
        print(f'FEJL: {exc}', file=sys.stderr, flush=True)
        sys.exit(1)
