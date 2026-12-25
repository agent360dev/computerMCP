// 7/12-2026 · update.sh's scan for the panel (panel_pids) on a busy Mac. Measured 00.40: the list of every process
// (`ps -axww -o pid=,args=`) was 2,044,017 bytes, its longest lines 75-78 KB (chats with long command lines), and bash's read takes
// a pipe one byte per system call - one scan took 14.5 s at nice 0 (0.3 s user, 0.8 s sys), each update.sh call in
// test/i18n-bash.mjs over 80 s under the job port at load ~50, and the staging run of the release candidate timed out on that test
// (2705 s against 116 s a few hours before).
// update.sh now lets awk (one pass in C) pick the lines whose args begin with the panel's executable before the loop; the loop's
// case decides, exactly as before.
//
//   node test/remote-update-ps-scan.mjs
//
// Sandbox only: nothing is started, stopped or signalled, and no real process list is read. The functions panel_pids uses (jf to
// panel_pids, as they stand in update.sh - CMCP_UPDATE_SCRIPT points the test at a copy: the mutants) run under the system bash
// (3.2, update.sh's own #!) with a stand-in for /bin/ps. update.sh calls ps by its full path, so a stand-in first on PATH would
// never be asked; a bash function named /bin/ps is (bash looks up functions before it runs a path). It answers
// `-axww -o pid=,args=` with a listing from a file and an exit code, notes its arguments and LC_ALL, and hands anything else to the
// real /bin/ps (nothing else is asked here: no status.json, so no gateway and no pso).
//   P0 the listing is the size measured on the Mac: 2.3 MB, 29 lines of 75-78 KB among ~900 short ones
//   P1 the scan finds exactly the panels of the app in «Applications» (a folder with a space and an ø): the exact path, with
//      arguments, after a tab, with blanks at the end, after several blanks, one pid listed twice counted once - under bash's
//      UTF-8 and under LC_ALL=C
//   P2 the near misses stay out: a longer path that begins with the executable (…ComputerMCPRemote2, ….old), the path inside
//      another process's argument (also in a 77 KB line), the app copy in another folder, `open -a` of the app, a stray x before it
//   P3 ps is asked once per scan, with -axww -o pid=,args= and LC_ALL=en_US.UTF-8 - as before the change
//   P4 the scan is fast: the CPU time the scanning shell itself spends (bash's `times`, its own line) is under CPU_BOUND_S in the
//      better of the two scans of P1. That is where read's one-byte system calls land; the wall time is printed but not bounded,
//      because the load decides it: the same new scan took 0.59 s at nice 0 and 2.9-11.9 s at nice 10 (load 40-60).
//      Calibrated 7/12 01.2x with this listing, under the job port (nice 10, load 40-60): the scan before the change spent
//      0.94-1.04 s here (15.5-19.3 s wall), the scan now 0.009-0.010 s (11.8-11.9 s wall); at nice 0 (load ~55) 0.98 s (10.8 s
//      wall) against 0.013 s (0.59 s wall). The bound sits 4 times under the one and 25 times over the other.
//   P5 an empty listing from a failed ps (exit 1, nothing out) finds no panel; a ps that fails after some lines finds the panel in
//      them - as before
import { mkdtempSync, writeFileSync, readFileSync, realpathSync, rmSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT = process.env.CMCP_UPDATE_SCRIPT || join(ROOT, 'mcp-server', 'remote', 'update.sh');
const BASE = realpathSync(mkdtempSync(join(process.env.TMPDIR || '/tmp', 'ps-scan-')));
const live0 = [join(homedir(), 'computer-mcp-remote'), join(homedir(), '.local', 'state'), join(homedir(), '.local', 'share', 'warroom'), '/Applications'];
if (BASE.length < 24 || live0.some(l => BASE === l || BASE.startsWith(l + '/') || l.startsWith(BASE + '/'))) { console.error('pre-flight: not isolated - aborting'); process.exit(2); }
const CPU_BOUND_S = 0.25;   // P4: the scan before the change spends about 1 s here, the scan now about 0.01 s (see above)

const fails = []; let checks = 0;
const check = (l, c, d = '') => { checks++; console.log(`${c ? 'OK  ' : 'DUMP'} ${l}${d ? ' - ' + String(d).slice(0, 600) : ''}`); if (!c) fails.push(l); };

// ---------- update.sh's own functions, from jf to the end of panel_pids ----------
const src = readFileSync(SCRIPT, 'utf8').split('\n');
const from = src.findIndex(l => l.startsWith('  jf() {')), head = src.findIndex(l => l.startsWith('  panel_pids() {'));
const to = head < 0 ? -1 : src.findIndex((l, i) => i > head && l === '  }');
if (from < 0 || head < from || to < 0) { console.error(`update.sh: jf() … panel_pids() not found (${from}, ${head}, ${to}) - the test must be updated`); process.exit(2); }
const FUNCS = src.slice(from, to + 1).join('\n');

const HARNESS = join(BASE, 'scan.sh'), PS_LOG = join(BASE, 'ps.log');
writeFileSync(HARNESS, `# test/remote-update-ps-scan.mjs: update.sh's panel_pids with a stand-in for /bin/ps. Nothing is signalled.
/bin/ps() {
  if [ "$*" = "-axww -o pid=,args=" ]; then
    printf '%s|%s\\n' "\${LC_ALL-(unset)}" "$*" >> "$PS_LOG"
    cat "$PS_LISTING"; return "$PS_RC"
  fi
  command /bin/ps "$@"
}
set -uo pipefail
EXE="$1"; STATUS="$2"
${FUNCS}
panel_pids
times
`);

// ---------- the listing: 2.1 MB, 27 lines of 75-78 KB, the panels and the near misses among ~900 short lines ----------
const APP = join(BASE, 'Apps ø', 'Computer MCP Remote.app'), EXE = join(APP, 'Contents', 'MacOS', 'ComputerMCPRemote');
const row = (pid, args) => `${String(pid).padStart(5)} ${args}`;
const words = 'Du er en hjælper. Read the file, then answer in one line; never print a token. ';
const long = (n) => words.repeat(Math.ceil(n / Buffer.byteLength(words))).slice(0, n);
const PANELS = [row(4242, EXE), row(4243, `${EXE} --start-remote`), `4244\t\t${EXE} -psn_0_1234`, row(4242, EXE), row(4245, `${EXE}   `),
  `  4246    ${EXE} --args with  two  blanks`];
const NEAR = [row(5001, `${EXE}2 --start-remote`), row(5002, `${EXE}.old`), row(5003, `/bin/zsh -c grep -F '${EXE}' /dev/null`),
  row(5004, `/Users/someone/.local/bin/claude --append-system-prompt ${long(38_000)} ${EXE} ${long(38_000)}`),
  row(5005, '/Users/someone/Downloads/Computer MCP Remote.app/Contents/MacOS/ComputerMCPRemote'), row(5006, `/usr/bin/open -g -a ${APP} --args --start-remote`),
  row(5007, `x${EXE}`)];
const lines = [PANELS[0]];
for (let i = 0; i < 900; i++) {
  lines.push(row(10_000 + i, `/usr/libexec/some-daemon-${i} --flag ${'v'.repeat(i % 120)}`));
  if (i % 33 === 5) lines.push(row(20_000 + i, `/Users/someone/.local/bin/claude --resume ${i} --append-system-prompt ${long(75_000 + (i * 97) % 3_000)}`));
  if (i === 300) lines.push(PANELS[1], NEAR[0], NEAR[1]);
  if (i === 450) lines.push(NEAR[2], PANELS[2], NEAR[3]);
  if (i === 600) lines.push(PANELS[3], NEAR[4], NEAR[5], PANELS[4], NEAR[6]);
}
lines.push(PANELS[5]);
const LISTING = join(BASE, 'listing.txt'); writeFileSync(LISTING, lines.join('\n') + '\n');
const size = Buffer.byteLength(lines.join('\n') + '\n'), longest = Math.max(...lines.map(l => Buffer.byteLength(l))), nLong = lines.filter(l => Buffer.byteLength(l) >= 75_000).length;
const SMALL = join(BASE, 'small.txt'); writeFileSync(SMALL, [row(1, '/sbin/launchd'), row(4247, EXE), row(4248, '/usr/sbin/cfprefsd agent')].join('\n') + '\n');
const EMPTY = join(BASE, 'empty.txt'); writeFileSync(EMPTY, '');

// one scan: a fresh bash 3.2, as update.sh runs; the pids it prints, how long it took, what ps was asked
const scan = (listing, rc, extra = {}) => {
  writeFileSync(PS_LOG, '');
  const env = { PATH: '/usr/bin:/bin', HOME: BASE, LANG: 'en_US.UTF-8', PS_LOG, PS_LISTING: listing, PS_RC: String(rc), ...extra };
  const t0 = process.hrtime.bigint();
  const r = spawnSync('/bin/bash', [HARNESS, EXE, join(BASE, 'no-status.json')], { encoding: 'utf8', env, timeout: 300_000 });
  const s = Number(process.hrtime.bigint() - t0) / 1e9;
  // stdout: the pids (an empty line when there are none), then `times`: the shell's own user and system time, then its children's
  const [pids = '', self = ''] = (r.stdout || '').split('\n');
  const cpu = [...self.matchAll(/(\d+)m([\d.]+)s/g)].reduce((a, m) => a + Number(m[1]) * 60 + Number(m[2]), 0);
  return { out: pids.trim(), cpu: /^\d+m[\d.]+s \d+m[\d.]+s$/.test(self) ? cpu : NaN, err: r.stderr || '', code: r.status, s, asked: readFileSync(PS_LOG, 'utf8').split('\n').filter(Boolean) };
};
const big = [scan(LISTING, 0), scan(LISTING, 0, { LC_ALL: 'C' })];
const WANT = '4242 4243 4244 4245 4246';
const near = /\b500[1-7]\b/;
const tell = big.map(r => `${JSON.stringify(r.out)} exit ${r.code} ${r.s.toFixed(2)} s wall, ${r.cpu.toFixed(3)} s CPU${r.err ? ` stderr ${JSON.stringify(r.err.slice(0, 200))}` : ''}`).join(' | ');

check(`P0 the listing is as on the Mac 7/12: at least 2,044,017 bytes, at least 27 lines of 75 KB or more, none over 80 KB`, size >= 2_044_017 && nLong >= 27 && longest >= 75_000 && longest <= 80_000,
  `${size} bytes, ${lines.length} lines, ${nLong} of 75 KB or more, the longest ${longest}`);
check('P1 the scan finds exactly the panels of the app in Applications: the exact path, with arguments, after a tab, with blanks at the end, after several blanks, one pid listed twice counted once, under UTF-8 and under LC_ALL=C',
  big.every(r => r.out === WANT && r.code === 0 && r.err === ''), `want ${JSON.stringify(WANT)}: ${tell}`);
check('P2 the near misses stay out: a longer path that begins with the executable, the path inside another process\'s argument (also in a 77 KB line), the app copy in another folder, open -a of the app',
  big.every(r => r.code === 0 && !near.test(r.out)), tell);
check('P3 ps is asked once per scan, with -axww -o pid=,args= and LC_ALL=en_US.UTF-8',
  big.every(r => r.asked.length === 1 && r.asked[0] === 'en_US.UTF-8|-axww -o pid=,args='), JSON.stringify(big.map(r => r.asked)));
const best = Math.min(...big.map(r => r.cpu));
check(`P4 the scan of the 2 MB listing is fast: the scanning shell's own CPU time is under ${CPU_BOUND_S} s`, best < CPU_BOUND_S,
  `the better of two ${best.toFixed(3)} s CPU; the two: ${big.map(r => `${r.cpu.toFixed(3)} s CPU, ${r.s.toFixed(2)} s wall`).join(' · ')}; ${(size / 1e6).toFixed(2)} MB`);
const none = scan(EMPTY, 1), some = scan(SMALL, 1);
check('P5 a ps that fails with nothing out finds no panel; a ps that fails after some lines finds the panel in them',
  none.out === '' && none.code === 0 && some.out === '4247' && some.code === 0, JSON.stringify([none.out, none.code, some.out, some.code, none.err.slice(0, 200), some.err.slice(0, 200)]));

console.log(`\n${checks - fails.length}/${checks} ${fails.length ? 'DUMP' : 'OK'} (sandbox ${BASE}; script ${SCRIPT})`);
if (!fails.length && existsSync(BASE)) rmSync(BASE, { recursive: true, force: true });
process.exit(fails.length ? 1 : 0);
