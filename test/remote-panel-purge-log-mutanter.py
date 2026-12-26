#!/usr/bin/env python3
"""Mutation evidence for the deletion log; source copies only, offline by default.

TMPDIR="$PWD/.tmp" python3 test/remote-panel-purge-log-mutanter.py --logs <RAP>/mutanter
Add --full outside the sandbox to include the localhost chain (LC1-LC3).
"""
import argparse
import json
import os
from pathlib import Path
import re
import shutil
import signal
import subprocess
import time

ROOT = Path(__file__).resolve().parent.parent
parser = argparse.ArgumentParser()
parser.add_argument("--logs", type=Path, required=True)
parser.add_argument("--full", action="store_true")
parser.add_argument("--only", help="one mutation id")
args = parser.parse_args()
args.logs.mkdir(parents=True, exist_ok=True)
TMP = ROOT / ".tmp"
os.environ["TMPDIR"] = str(TMP)
active = None
stage = None


def disk(label, minimum=4):
    text = subprocess.check_output(["df", "-h", "/", str(TMP)], text=True)
    with (args.logs / "disk.txt").open("a") as f:
        f.write(label + "\n" + text)
    if (shutil.disk_usage("/").free < float(os.environ.get("CMCP_TEST_ROOT_MIN_GIB", minimum)) * 1024**3
            or shutil.disk_usage(TMP).free < 5 * 1024**3):
        raise RuntimeError(f"STOP: under {minimum} GiB free")


def stop_child():
    if active is not None and active.poll() is None:
        os.killpg(active.pid, signal.SIGTERM)
        try:
            active.wait(timeout=8)
        except subprocess.TimeoutExpired:
            os.killpg(active.pid, signal.SIGKILL)
            active.wait()


def interrupted(signum, _frame):
    raise SystemExit(128 + signum)


for sig in (signal.SIGTERM, signal.SIGHUP, signal.SIGINT):
    signal.signal(sig, interrupted)


def run(label, src):
    global active
    disk(label + " before")
    env = {**os.environ, "CMCP_PANEL_SOURCES": str(src), "CMCP_PURGE_SWIFT_CACHE": str(stage / "swift-cache")}
    if args.full:
        env.pop("CMCP_PURGE_LOGIC_ONLY", None)
    else:
        env["CMCP_PURGE_LOGIC_ONLY"] = "1"
    path = args.logs / (label + ".log")
    try:
        with path.open("w") as f:
            active = subprocess.Popen(["node", "test/remote-panel-purge.mjs"], cwd=ROOT, env=env,
                                      stdout=f, stderr=subprocess.STDOUT, start_new_session=True)
            deadline = time.monotonic() + 900
            while active.poll() is None:
                if shutil.disk_usage("/").free < 4 * 1024**3 or shutil.disk_usage(TMP).free < 5 * 1024**3:
                    raise RuntimeError("STOP: under 4 GiB free during test")
                if time.monotonic() > deadline:
                    raise RuntimeError("test timeout")
                time.sleep(0.2)
            status = active.returncode
    finally:
        stop_child()
        disk(label + " after")
    output = path.read_text()
    # Fixture keys are disposable, but the evidence only needs the result, never their values.
    output = re.sub(r"[0-9a-f]{64}", "<fixture-key>", output)
    path.write_text(output)
    print(label, "exit", status, output.strip().splitlines()[-1], flush=True)
    return status, output


P = "PurgeLogic.swift"
W = "Whiteboard.swift"
A = "App.swift"
mutations = [
    ("redirects", P, 'completionHandler(nil)', 'completionHandler(request)', "R0"),
    ("redirect-delegate", W, ', delegate: PurgeRedirectDelegate(), delegateQueue: nil', '', "M1"),
    ("key", P, 'guard isPurgeKey(key), let u = localURL(port, "/api/purge/log")',
     'guard let u = localURL(port, "/api/purge/log")', "L1"),
    ("bearer", P, 'func purgeLogRequest(port: Int, key: String) -> URLRequest? {',
     'func purgeLogRequest(port: Int, key: String) -> URLRequest? { let key = String(repeating: "0", count: 64)', "L1"),
    ("local", P, 'let u = localURL(port, "/api/purge/log")',
     'let u = URL(string: "http://192.0.2.1:\\(port)/api/purge/log")', "L2"),
    ("port", P, 'let u = localURL(port, "/api/purge/log")',
     'let u = localURL(47322, "/api/purge/log")', "L2"),
    ("get", P, 'r.httpMethod = "GET"\n    r.setValue("Bearer \\(key)", forHTTPHeaderField: "Authorization")\n    return r\n}\n\n/// Optional',
     'r.httpMethod = "DELETE"\n    r.setValue("Bearer \\(key)", forHTTPHeaderField: "Authorization")\n    return r\n}\n\n/// Optional', "L3"),
    ("milliseconds", P, 'decoder.dateDecodingStrategy = .millisecondsSince1970',
     'decoder.dateDecodingStrategy = .secondsSince1970', "L4"),
    ("optional-revision", P, 'let revision: Int?', 'let revision: Int', "L5"),
    ("optional-created", P, 'case .answer(200, let data):\n        struct Response',
     'case .answer(200, let data):\n        if let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any], let rows = root["purged"] as? [[String: Any]], rows.contains(where: { $0["created_at"] == nil || $0["created_at"] is NSNull }) { return .failed("created_at required") }\n        struct Response', "L5"),
    ("limit", P, '.prefix(20)', '.prefix(21)', "L6"),
    ("order", P, '$0.purgedAt > $1.purgedAt', '$0.purgedAt < $1.purgedAt', "L6"),
    ("empty", P, 'if response.purged.isEmpty { return .empty }', 'if response.purged.isEmpty { return .entries([]) }', "L7"),
    ("malformed", P, 'return .failed("Tavle-tjenesten sendte et ugyldigt svar.")', 'return .empty', "L8"),
    ("404", P, 'case .answer(404, _): return .unsupported', 'case .answer(404, _): return .empty', "L9"),
    ("http-error", P, 'case .answer(let status, _): return .failed("Uventet svar fra tavle-tjenesten (HTTP \\(status)).")',
     'case .answer(_, _): return .empty', "L10"),
    ("transport-error", P, 'func readPurgeLog(_ r: NetResult) -> PurgeLogView {',
     'func readPurgeLog(_ r: NetResult) -> PurgeLogView { if r == .lost || r == .notReached { return .empty }', "L10"),
    ("confirmed-name", A, 'Text("Bekræftet navn: «\\(entry.confirmedBy)»")', 'Text("Bekræftet navn: «\\(entry.name)»")', "L11"),
    ("local-time", A, 'f.timeZone = .autoupdatingCurrent', 'f.timeZone = TimeZone(secondsFromGMT: 0)', "L11"),
    ("read-only", A, 'Text("Slettet for altid").font(.headline)', 'Button("Slettet for altid") {}', "L11"),
    # LISTE 12: the approver's line twice, as git's merge of App.swift left it in rel-051m (29/11)
    ("approver-twice", A, 'Text(approverLine(entry))   // punkt 46: who approved\n                                    .font(.caption).foregroundStyle(.secondary)\n',
     'Text(approverLine(entry))   // punkt 46: who approved\n                                    .font(.caption).foregroundStyle(.secondary)\n'
     '                                Text(approverLine(entry))   // punkt 46: who approved\n                                    .font(.caption).foregroundStyle(.secondary)\n', "L11b"),
    ("refresh", W, 'defer { reloadLog() }', '// log refresh removed', "L12"),
    ("stale", W, 'guard let self, self.logRead == read else { return }', 'guard let self else { return }', "L13"),
]
if args.full:
    mutations += [
        ("chain-open", W, 'defer { reloadLog() }', 'defer { if case .done = flow.step { reloadLog() } }', "LC1"),
        ("chain-success", W, 'defer { reloadLog() }', 'defer { if case .done = flow.step {} else { reloadLog() } }', "LC2"),
        ("chain-reopen", W, 'private func reloadLog() {', 'private func reloadLog() { if case .entries = purgeLog { return }', "LC3"),
    ]

try:
    disk("start", minimum=5)
    stage = Path(subprocess.check_output(["mktemp", "-d", "-p", str(TMP), "n-slettelog-XXXXXX"], text=True).strip())
    src = stage / "Sources"
    shutil.copytree(ROOT / "remote-panel" / "Sources", src)
    selected = [m for m in mutations if not args.only or m[0] == args.only]
    if not selected:
        raise RuntimeError("unknown --only mutation")
    baseline, _ = run("baseline", src)
    if baseline:
        raise RuntimeError("baseline is not green; no mutations run")
    results = []
    for ident, file, old, new, expected in selected:
        target = src / file
        original = target.read_text()
        if original.count(old) != 1:
            raise RuntimeError(f"{ident}: expected one replacement, found {original.count(old)}")
        changed = original.replace(old, new)
        if changed == original:
            raise RuntimeError(f"{ident}: mutation changed nothing")
        try:
            target.write_text(changed)
            red, output = run(ident + "-red", src)
        finally:
            target.write_text(original)
        green, restored = run(ident + "-restored", src)
        reason = next((line for line in output.splitlines() if line.startswith("DUMP " + expected + " ")), "")
        if red != 1 or not reason or "DUMP no exception" in output or "DUMP no exception" in restored or green:
            raise RuntimeError(f"{ident}: not red for {expected} then green: red={red}, restored={green}, reason={reason!r}")
        results.append({"mutant": ident, "file": "remote-panel/Sources/" + file,
                        "line": original[:original.index(old)].count("\n") + 1,
                        "change": new, "check": expected, "red": red, "restored": green, "reason": reason})
        (args.logs / "results.json").write_text(json.dumps(results, ensure_ascii=False, indent=2) + "\n")
    print(f"PASS {len(results)}/{len(selected)} mutants: red for the expected rule, restored green", flush=True)
finally:
    stop_child()
    if stage is not None:
        shutil.rmtree(stage, ignore_errors=True)
    disk("after cleanup")
