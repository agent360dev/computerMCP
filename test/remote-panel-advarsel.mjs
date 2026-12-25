// D24c «ADVARSEL» (Panel24 SENERE-RET2): the alerts on the panel's «Nu» page and «Fejl og advarsler» - written to test/remote-panel-advarsel.mjs.
// Four groups of lines, each one a part of the milestone (the draft's names NU-STI, NU-ACK500, NU-ACKINSTANS, NU-SKABELON):
//   NU-STI         every run reads and writes alerts.json / alerts-ack.json ONLY in this test's own folder (Paths.file(...) under
//                  CMCP_REMOTE_DIR); the harness refuses before the first write if the path is anywhere else. Green on 51b8f753 already.
//   NU-ACK500      Alerts.swift stores at most 500 acknowledged ids: ALWAYS every acknowledged id that stands in alerts.json now (and
//                  the id just acknowledged), then the NEWEST of the others (their order in the old alerts-ack.json, oldest first,
//                  is the only age the file has), the oldest are dropped; same input twice (two processes) = byte-identical file.
//   NU-ACKINSTANS  «Kvittér» (acknowledgeAlert, the hook in IssuesLogic.swift) works on Alerts.shared and shows at once
//                  (Alerts.shared.items[...].acked) also after another Alerts() has been created - kept, released, or created first.
//   NU-SKABELON    alertSummaryText turns the monitor's three templates (monitor.js:106, 108, 118) into Danish with their variable parts
//                  kept, and in English gives the monitor's own text letter for letter (no key without English: panelMissingEnglish()).
//                  ST-3 (21/12, after D24c): the rights and the Terminal detail inside a template are said in Danish too («læse + udføre»,
//                  «til du slår den fra»); a detail in a form the monitor does not write («until 16.00») stays as written. Four expectations
//                  below changed with it; test/remote-panel-advarsel-former.mjs measures every form the monitor writes.
// Red on 51b8f753 for these reasons: `Array(all.suffix(500))` on a Set picks ids at random (ACK500: the newest ones are not the ones
// kept, and two runs differ); `init()` hands alertAcknowledger to every new instance (ACKINSTANS: the writer is the other instance, or
// nobody once it is gone); the three templates fall through to `return s` (SKABELON: English text in the Danish panel).
//
// WHAT THE BUILDER MUST CREATE (this file only measures; it does not need a new function the sources lack - everything it calls exists
// on 51b8f753 and must keep its name and signature: Alerts.shared, Alerts(), Alerts.refresh(), Alerts.acknowledgeAll(),
// Alerts.items [AlertItem with .id/.acked], acknowledgeAlert(_:) in IssuesLogic.swift, alertSummaryText(_:) in NowLogic.swift,
// panelMissingEnglish() and Paths.file(_:) with CMCP_REMOTE_DIR):
//   1. Alerts.swift  - the ack file is written from an ORDERED list (never a Set): old ids in their file order, the new id last, then
//                      cut to 500 as NU-ACK500 says. Register `alertAcknowledger` for Alerts.shared only (e.g. in the closure that
//                      builds `static let shared`), not in init().
//   2. NowLogic.swift - alertSummaryText: «New connection approved: <client> (<scopes>)» -> L("Ny forbindelse godkendt: \(client) (\(scopes))"),
//                      «Terminal access switched on (<detail>)» -> L("Terminal-adgang slået til (\(detail))"),
//                      «Risky terminal command: <name>» -> L("Risikabel terminalkommando: \(name)"). EXACTLY these Danish words (the test pins them).
//   3. I18n.swift    - three new pairs in panelEnglish (the English is the monitor's own text with {} where the value stands):
//                      "Ny forbindelse godkendt: {} ({})": "New connection approved: {} ({})"
//                      "Terminal-adgang slået til ({})": "Terminal access switched on ({})"
//                      "Risikabel terminalkommando: {}": "Risky terminal command: {}"
//   4. IssuesLogic.swift - only the comment above the hook (it is no longer Alerts.init() that hangs the writer there).
// Setup errors (swiftc missing, a source file missing, TMPDIR under /tmp) exit 2; a DUMP exits 1; all green exits 0.
// It makes ONE folder with fs.mkdtempSync(os.tmpdir()), puts swiftc's module cache in it, runs the harness as 12 short processes (one
// per scenario, each with its own CMCP_REMOTE_DIR and HOME inside the folder) and removes the folder at the end. It never reads or
// writes the real alerts.json / alerts-ack.json or ~/.local/state/computer-mcp.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = process.env.CMCP_PANEL_SOURCES || join(ROOT, 'remote-panel', 'Sources');   // a mutation run points this at a copy
const FILES = ['Control.swift', 'Alerts.swift', 'NowLogic.swift', 'QueueLogic.swift', 'IssuesLogic.swift', 'WhiteboardLogic.swift', 'TerminalLogic.swift',
  'PermissionLogic.swift', 'ProcessRun.swift', 'CodeIdentity.swift', 'I18n.swift'];
const J = JSON.stringify;
const fails = []; let checks = 0;
const check = (l, c, d = '') => { checks++; console.log(`${c ? 'OK  ' : 'DUMP'} ${l}${d ? ' - ' + String(d).slice(0, 400) : ''}`); if (!c) fails.push(l); };
const setupError = (m) => { throw Object.assign(new Error(m), { setup: true }); };

// The harness: one scenario per process. Arguments: <scenario> <the folder every file must be in> [<value>].
const HARNESS = String.raw`import Foundation
import SwiftUI

func emit(_ o: [String: Any]) {
    guard let d = try? JSONSerialization.data(withJSONObject: o, options: [.sortedKeys]), let s = String(data: d, encoding: .utf8) else { print("{}"); exit(3) }
    print(s)
}

@main
struct AdvarselHarness {
    static func main() {
        let a = CommandLine.arguments
        if a.count < 3 { print("{}"); exit(3) }
        let scenario = a[1], root = a[2]
        var out: [String: Any] = ["scenario": scenario]
        // NU-STI: the files this run may touch are in the test's own folder - otherwise nothing is written
        let ackPath = Paths.file("alerts-ack.json").path
        let alertsPath = Paths.file("alerts.json").path
        out["ackPath"] = ackPath
        out["alertsPath"] = alertsPath
        if !(ackPath.hasPrefix(root + "/") && alertsPath.hasPrefix(root + "/")) {
            out["stiOk"] = false
            emit(out)
            return
        }
        out["stiOk"] = true
        func sharedItem(_ id: String) -> AlertItem? { return Alerts.shared.items.first(where: { $0.id == id }) }
        switch scenario {
        case "sti":
            break
        case "ack-one":
            // «Kvittér» on one alert on «Nu»: ChatsQueue.swift calls acknowledgeAlert(a.id)
            Alerts.shared.refresh()
            acknowledgeAlert(a[3])
        case "ack-all":
            // «Kvittér alle» on «Fejl og advarsler»: IssuesView.swift calls alerts.acknowledgeAll()
            Alerts.shared.refresh()
            Alerts.shared.acknowledgeAll()
        case "inst-live":
            Alerts.shared.refresh()
            let other = Alerts()
            other.refresh()
            acknowledgeAlert(a[3])
            out["sharedFound"] = sharedItem(a[3]) != nil
            out["sharedAcked"] = sharedItem(a[3])?.acked ?? false
            withExtendedLifetime(other) {}
        case "inst-released":
            Alerts.shared.refresh()
            do {
                let temp = Alerts()
                temp.refresh()
            }
            acknowledgeAlert(a[3])
            out["sharedFound"] = sharedItem(a[3]) != nil
            out["sharedAcked"] = sharedItem(a[3])?.acked ?? false
        case "inst-first":
            let early = Alerts()
            early.refresh()
            Alerts.shared.refresh()
            acknowledgeAlert(a[3])
            out["sharedFound"] = sharedItem(a[3]) != nil
            out["sharedAcked"] = sharedItem(a[3])?.acked ?? false
            withExtendedLifetime(early) {}
        case "skabelon":
            guard let data = try? Data(contentsOf: URL(fileURLWithPath: a[3])),
                  let ins = (try? JSONSerialization.jsonObject(with: data)) as? [String] else { out["error"] = "bad input"; emit(out); return }
            out["texts"] = ins.map { alertSummaryText($0) }
            out["missing"] = panelMissingEnglish()
        default:
            out["error"] = "unknown scenario"
        }
        emit(out)
    }
}
`;

let BASE = null, code = 0;
try {
  // ---------- set-up: own folder, compile, a helper that runs one scenario ----------
  const TMP = realpathSync(tmpdir());
  if (/^\/(private\/)?tmp(\/|$)/.test(TMP) || TMP.startsWith('/Volumes/Arbejde')) setupError(`TMPDIR points at ${TMP}: set TMPDIR to a folder of your own`);
  for (const f of FILES) if (!existsSync(join(SRC, f))) setupError(`missing source file ${join(SRC, f)}`);
  BASE = realpathSync(mkdtempSync(join(TMP, 'advarsel-')));
  mkdirSync(join(BASE, 'home'), { recursive: true });
  const HSRC = join(BASE, 'harness.swift'), HBIN = join(BASE, 'advarsel-harness');
  writeFileSync(HSRC, HARNESS);
  try {
    execFileSync('/usr/bin/xcrun', ['swiftc', '-swift-version', '5', '-parse-as-library', '-target', `${process.arch === 'arm64' ? 'arm64' : 'x86_64'}-apple-macos14.0`,
      '-module-cache-path', join(BASE, 'swift-cache'), '-o', HBIN, ...FILES.map(f => join(SRC, f)), HSRC], { stdio: ['ignore', 'ignore', 'inherit'], timeout: 600_000 });
  } catch (e) { setupError(`the harness does not compile: ${String(e.message).slice(0, 300)}`); }

  let n = 0;
  const runs = [];   // every scenario run, for NU-STI
  /** One scenario in its own folder `dir` (CMCP_REMOTE_DIR); `files` = what to put there first. */
  const scenario = (name, files, args = [], lang = 'da') => {
    const dir = join(BASE, `${name}-${++n}`); mkdirSync(dir, { recursive: true });
    for (const [f, o] of Object.entries(files)) writeFileSync(join(dir, f), typeof o === 'string' ? o : J(o));
    let r;
    try {
      r = JSON.parse(execFileSync(HBIN, [name, BASE, ...args], { encoding: 'utf8', timeout: 60_000, stdio: ['ignore', 'pipe', 'inherit'],
        env: { ...process.env, CMCP_REMOTE_DIR: dir, CMCP_LANGUAGE: lang, HOME: join(BASE, 'home') } }).trim().split('\n').pop());
    } catch (e) { setupError(`scenario ${name} failed to run: ${String(e.message).slice(0, 300)}`); }
    const run = { ...r, dir, alertsBefore: files['alerts.json'] === undefined ? null : (typeof files['alerts.json'] === 'string' ? files['alerts.json'] : J(files['alerts.json'])) };
    runs.push(run);
    return run;
  };
  const ackFile = (d) => { try { return readFileSync(join(d, 'alerts-ack.json'), 'utf8'); } catch { return null; } };
  const ackIds = (d) => { try { const x = JSON.parse(ackFile(d)).ids; return Array.isArray(x) ? x : []; } catch { return []; } };

  // ---------- the data ----------
  const T0 = 1_766_000_000_000;
  const alertsJson = (ids, high = []) => ({ updatedAt: T0, alerts: ids.map((id, i) => ({ id, severity: high.includes(id) ? 'HIGH' : 'INFO', rule: 'test', summary: 'Remote access switched on',
    at: T0 - i * 1000, lastAt: T0 - i * 1000, count: 1, evidence: [], source: 'gateway', acknowledged: false })) });
  const CUR = Array.from({ length: 30 }, (_, i) => `al_${String(i + 1).padStart(2, '0')}`);       // alerts.json now (the monitor keeps at most 50)
  const CUR_ACKED = CUR.slice(0, 10);                                                               // acknowledged already - and the OLDEST ids in the file
  const OLD = Array.from({ length: 590 }, (_, i) => `old_${String(i).padStart(4, '0')}`);          // acknowledged long ago, gone from alerts.json
  const OLD_FILE = { ids: [...CUR_ACKED, ...OLD] };                                                 // 600 ids, oldest first
  const BIG = { 'alerts.json': alertsJson(CUR), 'alerts-ack.json': OLD_FILE };

  // ---------- NU-ACK500 ----------
  const one = scenario('ack-one', BIG, [CUR[10]]);               // «Kvittér» on al_11
  const idsOne = ackIds(one.dir);
  const oldOne = idsOne.filter(x => x.startsWith('old_'));
  check('NU-ACK500 «Kvittér» with 600 acknowledged ids on file: at most 500 ids are stored', idsOne.length > 0 && idsOne.length <= 500, `${idsOne.length} ids`);
  check('NU-ACK500 ...all 10 acknowledged ids that stand in alerts.json now are kept, and the id just acknowledged (al_11)',
    [...CUR_ACKED, CUR[10]].every(x => idsOne.includes(x)), `missing: ${J([...CUR_ACKED, CUR[10]].filter(x => !idsOne.includes(x)))}`);
  check('NU-ACK500 ...the other 489 slots hold the NEWEST of the old ids (old_0101..old_0589) in the old file\'s order; the oldest are dropped',
    J(oldOne) === J(OLD.slice(101)), `${oldOne.length} old ids, first ${oldOne[0]}, last ${oldOne[oldOne.length - 1]}`);
  const rawOne = ackFile(one.dir);
  check('NU-ACK500 ...the file is {"ids":[strings]} with no id twice and rights 0600',
    (() => { try { const o = JSON.parse(rawOne); return Array.isArray(o.ids) && o.ids.every(x => typeof x === 'string') && new Set(o.ids).size === o.ids.length && (statSync(join(one.dir, 'alerts-ack.json')).mode & 0o777) === 0o600; } catch { return false; } })(),
    rawOne === null ? 'no file written' : `mode ${statSync(join(one.dir, 'alerts-ack.json')).mode.toString(8)}`);
  const oneAgain = scenario('ack-one', BIG, [CUR[10]]);
  check('NU-ACK500 ...the same input in another process gives a byte-identical alerts-ack.json', rawOne !== null && rawOne === ackFile(oneAgain.dir), `${rawOne?.length} vs ${ackFile(oneAgain.dir)?.length} bytes`);

  const all = scenario('ack-all', BIG);                           // «Kvittér alle»: the 30 alerts in alerts.json
  const idsAll = ackIds(all.dir), oldAll = idsAll.filter(x => x.startsWith('old_'));
  check('NU-ACK500 «Kvittér alle» with 600 ids on file: at most 500 stored, all 30 ids from alerts.json among them',
    idsAll.length > 0 && idsAll.length <= 500 && CUR.every(x => idsAll.includes(x)), `${idsAll.length} ids, missing: ${J(CUR.filter(x => !idsAll.includes(x)))}`);
  check('NU-ACK500 ...the other 470 slots hold the newest old ids (old_0120..old_0589) in the old file\'s order', J(oldAll) === J(OLD.slice(120)), `${oldAll.length} old ids, first ${oldAll[0]}`);
  const allAgain = scenario('ack-all', BIG);
  check('NU-ACK500 ...the same input in another process gives a byte-identical alerts-ack.json', ackFile(all.dir) !== null && ackFile(all.dir) === ackFile(allAgain.dir));

  const small = scenario('ack-one', { 'alerts.json': alertsJson(CUR), 'alerts-ack.json': { ids: ['x1', 'x2'] } }, [CUR[0]]);
  const fresh = scenario('ack-one', { 'alerts.json': alertsJson(CUR) }, [CUR[1]]);
  check('NU-ACK500 under the limit nothing is lost: 2 old ids + the new one are all stored; with no file yet only the new one',
    J([...ackIds(small.dir)].sort()) === J(['al_01', 'x1', 'x2']) && J(ackIds(fresh.dir)) === J(['al_02']), `${J(ackIds(small.dir))} / ${J(ackIds(fresh.dir))}`);

  // ---------- NU-ACKINSTANS ----------
  const THREE = { 'alerts.json': alertsJson(['al_01', 'al_02', 'al_03'], ['al_01']) };
  const live = scenario('inst-live', THREE, ['al_01']);
  check('NU-ACKINSTANS after another Alerts() has been created (and is still alive), «Kvittér» marks the alert acknowledged on Alerts.shared at once - and writes alerts-ack.json',
    live.sharedFound === true && live.sharedAcked === true && ackIds(live.dir).includes('al_01'), `shared item acked: ${live.sharedAcked}, in file: ${ackIds(live.dir).includes('al_01')}`);
  const gone = scenario('inst-released', THREE, ['al_01']);
  check('NU-ACKINSTANS ...also when that other Alerts() is gone again (the hook must not die with it)',
    gone.sharedFound === true && gone.sharedAcked === true && ackIds(gone.dir).includes('al_01'), `shared item acked: ${gone.sharedAcked}, in file: ${ackIds(gone.dir).includes('al_01')}`);
  const first = scenario('inst-first', THREE, ['al_02']);
  check('NU-ACKINSTANS ...also when the other Alerts() was created BEFORE Alerts.shared was first used (the app\'s own window uses Alerts.shared)',
    first.sharedFound === true && first.sharedAcked === true && ackIds(first.dir).includes('al_02'), `shared item acked: ${first.sharedAcked}, in file: ${ackIds(first.dir).includes('al_02')}`);

  // ---------- NU-SKABELON ----------
  const TEMPLATES = [
    ['New connection approved: ChatGPT (read + execute)', 'Ny forbindelse godkendt: ChatGPT (læse + udføre)'],
    ['New connection approved: client (read)', 'Ny forbindelse godkendt: client (læse)'],
    ['New connection approved: Claude (work) (read + execute)', 'Ny forbindelse godkendt: Claude (work) (læse + udføre)'],
    ['Terminal access switched on (on for ChatGPT (a1b2c3d4) until 16.00)', 'Terminal-adgang slået til (on for ChatGPT (a1b2c3d4) until 16.00)'],
    ['Terminal access switched on (on until switched off)', 'Terminal-adgang slået til (til du slår den fra)'],
    ['Risky terminal command: sudo', 'Risikabel terminalkommando: sudo'],
    ['Risky terminal command: rm -rf on / or the home folder', 'Risikabel terminalkommando: rm -rf on / or the home folder'],
  ];
  const KNOWN = [   // what the panel already knew, and what it must still leave alone
    ['Remote access switched on', 'Fjernadgang slået til'],
    ['Two Claude Code processes share session ab12cd34 (api, web) - one is not the visible chat', 'To Claude Code-processer deler session ab12cd34 (api, web) - den ene er ikke den synlige chat'],
    ['Something the monitor says tomorrow', 'Something the monitor says tomorrow'],
    ['Note: Risky terminal command: sudo', 'Note: Risky terminal command: sudo'],
  ];
  const INPUTS = [...TEMPLATES, ...KNOWN].map(p => p[0]);
  const IN = join(BASE, 'skabelon-in.json'); writeFileSync(IN, J(INPUTS));
  const da = scenario('skabelon', {}, [IN], 'da'), en = scenario('skabelon', {}, [IN], 'en');
  const wrong = (r, want) => INPUTS.map((s, i) => [s, r.texts?.[i], want[i]]).filter(([, got, w]) => got !== w);
  const daWant = [...TEMPLATES, ...KNOWN].map(p => p[1]);
  const w1 = wrong(da, daWant).slice(0, TEMPLATES.length);
  check('NU-SKABELON in Danish the three templates from monitor.js (new connection approved, Terminal access switched on, risky terminal command) are translated, the variable parts kept',
    TEMPLATES.every((p, i) => da.texts?.[i] === p[1]), J(w1.map(([s, got, w]) => ({ s, got, want: w })).slice(0, 2)));
  check('NU-SKABELON ...what the panel knew before is unchanged (Remote access switched on, the two-processes text), an unknown text and a text that only CONTAINS a template stay as written',
    KNOWN.every((p, i) => da.texts?.[TEMPLATES.length + i] === p[1]), J(wrong(da, daWant).filter(([s]) => KNOWN.some(p => p[0] === s)).slice(0, 2)));
  check('NU-SKABELON in English the panel shows the monitor\'s own text letter for letter, for every text above',
    INPUTS.every((s, i) => en.texts?.[i] === s), J(wrong(en, INPUTS).slice(0, 2)));
  check('NU-SKABELON ...and no text asked for lacks English (panelMissingEnglish() is empty)', Array.isArray(en.missing) && en.missing.length === 0, J(en.missing));

  // ---------- NU-STI (last: it needs every run) ----------
  const sti = scenario('sti', {});
  check('NU-STI every run read and wrote alerts.json / alerts-ack.json only in this test\'s own folder, and no run touched alerts.json',
    runs.every(r => r.stiOk === true && r.ackPath === join(r.dir, 'alerts-ack.json') && r.alertsPath === join(r.dir, 'alerts.json')
      && (r.alertsBefore === null || readFileSync(join(r.dir, 'alerts.json'), 'utf8') === r.alertsBefore)),
    J(runs.filter(r => r.stiOk !== true || r.ackPath !== join(r.dir, 'alerts-ack.json')).map(r => ({ s: r.scenario, ack: r.ackPath }))));
  void sti;
  code = fails.length ? 1 : 0;
  console.log(`${code ? 'RED' : 'GREEN'}: ${checks} checks, ${fails.length} DUMP`);
} catch (e) {
  console.error(`SETUP ERROR (exit 2): ${e?.message || e}`);
  code = 2;
} finally {
  if (BASE) rmSync(BASE, { recursive: true, force: true });
}
process.exit(code);
