#!/usr/bin/env python3
"""Prove the three updated remote-bridge outcome assertions in an isolated copy.
Only the four existing window checks may remain unmeasured when ps is denied.
TMPDIR="$PWD/.tmp" python3 -B test/remote-bridge-k3-mutanter.py --logs <report>/bridge-mutants
"""
import argparse
import importlib.util
import os
from pathlib import Path
import shutil
import tempfile

spec = importlib.util.spec_from_file_location('http_mutations', Path(__file__).with_name('remote-koe-http-mutanter.py'))
runner = importlib.util.module_from_spec(spec)
spec.loader.exec_module(runner)
runner.TEST_FILE = 'test/remote-bridge.mjs'
parser = argparse.ArgumentParser()
parser.add_argument('--logs', type=Path, required=True)
args = parser.parse_args()
args.logs.mkdir(parents=True, exist_ok=True)
expected = ['#127 answered: the Stop proves a reply, not completion',
            'K3 answered: a background answer keeps its dependent gate closed',
            '#127 answered: an earlier delivery blocker does not hide its reply']
windows = ['start (Claude Code): window opened (a terminal of its own), session id, prompt received, working, registered, one process - all confirmed',
           'start: it is registered for the bridge, waiting 0 (the mod delivers)',
           'start (Codex): window, its own session id (from its rollout), prompt, working, registered as codex, one process - all confirmed',
           'start: every request is kept in the queue file (survives a restart): its session id and status']
runner.disk(args.logs, 'before copy')
try:
    with tempfile.TemporaryDirectory(prefix='q-bridge-mut-', dir=os.environ['TMPDIR']) as tmp:
        tree = Path(tmp)
        shutil.copytree(runner.ROOT / 'mcp-server', tree / 'mcp-server', ignore=shutil.ignore_patterns('node_modules', 'vendor', '.git', '.DS_Store'))
        (tree / 'mcp-server/node_modules').symlink_to(runner.ROOT / 'mcp-server/node_modules', target_is_directory=True)
        (tree / 'test').mkdir()
        shutil.copy2(runner.ROOT / runner.TEST_FILE, tree / runner.TEST_FILE)
        path = tree / 'mcp-server/remote/bridge.js'
        original = path.read_text()
        old, new = "d.answered_at ? 'answered' :", "d.answered_at ? 'started' :"
        assert original.count(old) == 1
        print(f"bridge-answered: mcp-server/remote/bridge.js:{original[:original.index(old)].count(chr(10)) + 1}", flush=True)
        for label, source, red in [('bridge-answered', original.replace(old, new), True), ('bridge-answered-restored', original, False)]:
            path.write_text(source)
            code, output = runner.run(tree, args.logs, label)
            lines = output.splitlines()
            failures = [line for line in lines if line.startswith('DUMP ')]
            wanted = expected if red else []
            assert all(any(line.startswith('DUMP ' + item) for line in failures) for item in wanted), 'missing intended red assertion'
            assert all(any(line.startswith('DUMP ' + item) for item in wanted + windows) for line in failures), 'unexpected failure'
            assert code == (1 if failures else 0), 'unexpected exit'
            assert all(any(line.startswith(('DUMP ' if red else 'OK   ') + item) for line in lines) for item in expected)
            for item in expected:
                print(('CAUGHT ' if red else 'RESTORED ') + next(line for line in lines if line.startswith(('DUMP ' if red else 'OK   ') + item)), flush=True)
            if any(any(line.startswith('DUMP ' + item) for item in windows) for line in failures):
                print('UMÅLT: window checks need ps/TTY outside the sandbox; lifecycle checks above are measured.', flush=True)
        print('PASS: all three outcome checks red for the intended mutation, restored green', flush=True)
finally:
    runner.disk(args.logs, 'after cleanup')
