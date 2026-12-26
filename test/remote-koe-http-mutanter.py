#!/usr/bin/env python3
"""B11 mutations through HTTP. Never edits the worktree's production files.

TMPDIR="$PWD/.tmp" python3 test/remote-koe-http-mutanter.py --logs <report-folder>/mutanter
--check builds each mutant and checks its syntax without starting a listener.
Exit 0: all measured; 1: regression/survivor/wrong failure; 2: HTTP unmeasured.
"""
import argparse
import os
from pathlib import Path
import re
import shutil
import signal
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[1]
REMOTE = "mcp-server/remote/"
TEST_FILE = "test/remote-koe-http.mjs"
SELECT_ENV = "KOE_HTTP_ONLY"
# Changes from OVERBLIK/mutanter-b11.py (RC2a, RC3a, RC4a, RC5a, RC3s).
# RC3a uses the method signature as anchor: the current body uses clip(), not slice().
# V1 additionally removes the voice preamble required by remote-panel-koe.mjs.
# RC3r restores the incorrect lifecycle precedence found through HTTP in round 2.
MUTANTS = [
    ("RC2a", "T7", REMOTE + "tools.js",
     "      if (unanswered) { n += b.markBlocked(d.id, unanswered); continue; }\n", "",
     "DUMP T7 HTTP parked-wake-is-a-failed-wake:"),
    ("RC3a", "T4", REMOTE + "bridge.js",
     "  markUnreachable(sessionId, reason) {\n",
     "  markUnreachable(sessionId, reason) {\n    return 0;\n",
     "DUMP T4 HTTP bridge_delivery:"),
    ("RC4a", "T9a", REMOTE + "bridge-hook.js",
     "    if (holding) {\n      const back = b.releaseWedged(s, pid)",
     "    if (false) {\n      const back = b.releaseWedged(s, pid)",
     "DUMP T9a HTTP recovered deliveries are confirmed, oldest first"),
    ("RC5a", "T10", REMOTE + "bridge.js",
     "    if (!re.test(l)) return false;                            // cheap first: most lines never name it\n",
     "    if (re.test(l)) return true;\n",
     "DUMP T10 HTTP queued-prompt-is-not-proof-of-entry:"),
    ("RC3s", "RC3", REMOTE + "bridge.js",
     "      if (d.blocked_kind === 'stale' || this.isStale(d)) { this.markStale(d, s); continue; }\n", "",
     "DUMP RC3 HTTP old instruction is blocked as stale,"),
    ("V1", "V1", REMOTE + "tools.js", "`${sp.sentence}\\n\\n${JSON.stringify", "`${JSON.stringify",
     "DUMP V1 HTTP voice sentence comes before JSON,"),
    ("RC3r", "RC3", REMOTE + "bridge.js",
     "    const state = d.status === 'superseded' ? 'withdrawn' : d.completed_at ? 'completed' : ['answer', 'recovery'].includes(d.blocked_kind) || d.status === 'failed' ? 'blocked' : d.started_at ? 'started'\n"
     "      : ['delivery', 'unreachable', 'stale'].includes(d.blocked_kind) ? 'blocked' : ['handed_over', 'confirmed', 'delivered'].includes(d.status) ? 'delivered' : 'queued';\n",
     "    const state = d.completed_at ? 'completed' : ['answer', 'recovery'].includes(d.blocked_kind) || d.status === 'failed' ? 'blocked' : d.started_at ? 'started'\n"
     "      : ['delivery', 'unreachable', 'stale'].includes(d.blocked_kind) ? 'blocked' : ['handed_over', 'confirmed', 'delivered'].includes(d.status) ? 'delivered' : d.status === 'superseded' ? 'withdrawn' : 'queued';\n",
     "DUMP RC3 HTTP explicit replacement withdraws the old copy and delivers the new one"),
]


def terminate(signum, _frame):
    # The Node harness handles the signal and removes its separately grouped gateway/hooks.
    raise SystemExit(128 + signum)


for sig in (signal.SIGTERM, signal.SIGHUP, signal.SIGINT):
    signal.signal(sig, terminate)


def disk(logs, label):
    text = subprocess.check_output(["df", "-h", "/", os.environ["TMPDIR"]], text=True)
    with (logs / "disk.txt").open("a") as f:
        f.write(f"{label}\n{text}")
    if (shutil.disk_usage("/").free < float(os.environ.get("CMCP_TEST_ROOT_MIN_GIB", "5")) * 1024**3
            or shutil.disk_usage(os.environ["TMPDIR"]).free < 5 * 1024**3):
        raise RuntimeError("STOP: below the root/TMPDIR disk limit; removing this run's temporary copy")


def run(tree, logs, name, only=None):
    env = dict(os.environ)
    env.pop(SELECT_ENV, None)
    if only:
        env[SELECT_ENV] = only
    cmd = [shutil.which("node"), "--no-warnings", TEST_FILE]
    disk(logs, f"before {name}")
    with (logs / f"{name}.log").open("w") as out:
        p = subprocess.Popen(cmd, cwd=tree, env=env, stdout=out, stderr=subprocess.STDOUT, start_new_session=True)
        try:
            code = p.wait(timeout=600)
        finally:
            if p.poll() is None:
                os.killpg(p.pid, signal.SIGTERM)
                try:
                    p.wait(timeout=10)
                except subprocess.TimeoutExpired:
                    os.killpg(p.pid, signal.SIGKILL)
                    p.wait()
            disk(logs, f"after {name}")
    (logs / f"{name}.exit").write_text(f"{code}\n")
    return code, (logs / f"{name}.log").read_text()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true")
    parser.add_argument("--logs", type=Path, default=ROOT / ".tmp/koe-http-mutations-logs")
    args = parser.parse_args()
    tmp = Path(os.environ["TMPDIR"]).resolve()
    logs = args.logs.resolve()
    logs.mkdir(parents=True, exist_ok=True)
    disk(logs, "before copy")
    try:
        with tempfile.TemporaryDirectory(prefix="koe-http-mut-", dir=tmp) as directory:
            tree = Path(directory)
            # Only code; neither vendor binaries nor unrelated repositories/builds are copied.
            shutil.copytree(ROOT / "mcp-server", tree / "mcp-server", ignore=shutil.ignore_patterns("node_modules", "vendor", ".git", ".DS_Store"))
            (tree / "mcp-server/node_modules").symlink_to(ROOT / "mcp-server/node_modules", target_is_directory=True)
            for file in (TEST_FILE, "test/fixtures/remote-koe-http.mjs", "test/remote-stop-isolation.cjs"):
                target = tree / file
                target.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(ROOT / file, target)
            # Refuse stale mutation anchors before any expensive runs.
            for mid, only, file, before, after, expected in MUTANTS:
                source = (tree / file).read_text()
                if source.count(before) != 1:
                    raise RuntimeError(f"{mid}: expected exactly one anchor in {file}, found {source.count(before)}")
                line = source[:source.index(before)].count("\n") + 1
                print(f"{mid}: {file}:{line}; expects {expected}", flush=True)
            if not args.check:
                code, output = run(tree, logs, "baseline")
                if code == 2 and "UMÅLT: HTTP listener" in output:
                    print("UMÅLT: baseline cannot listen; no mutant counted as caught")
                    return 2
                if code != 0 or "ALT BESTAAET:" not in output:
                    raise RuntimeError("Baseline is not green; see baseline.log")
            for mid, only, file, before, after, expected in MUTANTS:
                path = tree / file
                source = path.read_text()
                try:
                    path.write_text(source.replace(before, after))
                    subprocess.run([shutil.which("node"), "--check", str(path)], check=True, capture_output=True)
                    if args.check:
                        print(f"OK {mid}: unique anchor, mutant parses (HTTP UNMEASURED)", flush=True)
                        continue
                    code, output = run(tree, logs, mid, only)
                    reason = next((line for line in output.splitlines() if line.startswith(expected)), None)
                    if code != 1 or not reason or "OK   HTTP setup:" not in output or re.search(r"^DUMP .*harness", output, re.M):
                        raise RuntimeError(f"{mid}: survived or failed for another reason; see {mid}.log")
                    print(f"CAUGHT {mid}: {reason}", flush=True)
                finally:
                    path.write_text(source)
                code, output = run(tree, logs, f"{mid}-restored", only)
                if code != 0 or "ALT BESTAAET:" not in output:
                    raise RuntimeError(f"{mid}: restored source did not pass")
                print(f"OK {mid}: restored source green", flush=True)
            print(f"{len(MUTANTS)} mutation anchors/syntax checked; HTTP UNMEASURED" if args.check else f"{len(MUTANTS)} mutants caught through HTTP, each restored green")
            return 0
    finally:
        disk(logs, "after cleanup")


if __name__ == "__main__":
    raise SystemExit(main())
