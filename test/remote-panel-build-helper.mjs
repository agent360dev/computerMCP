// 25/11-2026: the panel's build takes its Computer MCP helper from THIS checkout, every time. Before, remote-panel/build.sh
// took a helper that was already built (helper/.build/release/cmcp-helper, or mcp-server/vendor/cmcp-helper) as it stood and
// built one only «when there is no build yet». The live folder keeps its built helper between deploys, so a deploy that
// changed helper/ put the OLD helper inside the new panel, and nothing said so (MEASURED 25/11: the live folder's helper was
// built on 7 November; the 0.5.0 line changes 12 files in helper/; neither deploy-local.sh nor update.sh builds it).
//
// The REAL remote-panel/build.sh runs here in a throw-away folder laid out like the repository. Stand-ins on PATH take the
// place of the compilers and of codesign, so nothing is compiled, nothing is signed and no real panel is built:
//   swiftc   writes the file named after -o
//   swift    plays `swift build -c release --product cmcp-helper` in helper/ as SWIFT_MODE says: «build» writes a helper that
//            carries SWIFT_MARK, «fail» prints a compiler line and exits 1, «nothing» says it built and writes nothing
//   codesign records its arguments and says yes
//   H1 a helper built EARLIER lies in helper/.build/release: the panel gets the helper built NOW, and swift build ran once,
//      in helper/, for the helper alone
//   H2 a helper in mcp-server/vendor (a release build of some other commit) is not taken either
//   H3 the helper's build fails: no panel is built, the compiler's own line is shown, and the panel that was there (and the
//      one before it) is as it was - the older helper that still lies in the folder is NOT put into a new panel
//   H4 swift says it built, and there is no helper: no panel
//   H5 nothing built before (a fresh clone): the helper is built and goes inside, as before
//   H6 the helper is signed before the app around it, and it can be run (mode 755)
// The signing identity (25/11, release review R3 + R4): build.sh had a fixed name as its default, which is in nobody's keychain,
// so an update without CMCP_SIGN_IDENTITY stopped at the build and was rolled back. Stand-ins: `codesign -dvv <panel>` says who
// signed the panel in a throw-away Applications folder (CMCP_APPS_DIR), `security find-identity` lists a throw-away keychain.
//   I1 no identity named, a panel installed: the new panel is signed with the certificate that signed the installed one
//   I2 ...and that certificate is not in the keychain: no panel, and the line says which one is missing
//   I3 no identity named, the installed panel is signed ad hoc: no panel - ad hoc only when asked for in so many words
//   I4 no identity named, no panel installed (a first install): no panel, and the line says how to name one
//   I5 an identity named: that one, whatever signed the installed panel - and the installed panel is not asked
//   I6 (re-read R5 2-B) the installed panel's certificate is gone and another holds its name INSIDE its own: no panel - and a
//      SHA-1 fingerprint still names an identity
//   I7 (re-read R5 2-C) the «signing as the installed panel» line is on stderr - deploy-local.sh throws build.sh's stdout away
// The welcome film (22/12, review L11): docs/hero-10.mp4 is tracked, so a checkout without it is broken - build.sh must stop
// instead of installing a panel whose welcome sheet has no film. F1-F3. The stand-in repository has no docs/, so every other
// check here says CMCP_PANEL_UDEN_FILM=1 (building without the film on purpose).
// CMCP_PANEL_BUILD names another build.sh to run (a mutant in a copy).
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, chmodSync, rmSync, realpathSync, readdirSync, copyFileSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const UNDER_TEST = process.env.CMCP_PANEL_BUILD || join(ROOT, 'remote-panel', 'build.sh');
const BASE = realpathSync(mkdtempSync(join(process.env.TMPDIR || '/tmp', 'panel-helper-')));
const REPO = join(BASE, 'repo'), BIN = join(BASE, 'bin'), OUT = join(BASE, 'out');
const CALLS = join(BASE, 'swift-calls.txt'), SIGNS = join(BASE, 'codesign-calls.txt');
const APPS = join(BASE, 'Applications'), SIGNED_AS = join(BASE, 'signed-as.txt'), KEYCHAIN = join(BASE, 'keychain.txt');
const APP = join(OUT, 'Computer MCP Remote.app');
const BUILT = join(REPO, 'helper', '.build', 'release', 'cmcp-helper'), VENDOR = join(REPO, 'mcp-server', 'vendor', 'cmcp-helper');

const fails = []; let checks = 0;
const check = (l, c, d = '') => { checks++; console.log(`${c ? 'OK  ' : 'DUMP'} ${l}${d ? ' - ' + String(d).slice(0, 400) : ''}`); if (!c) fails.push(l); };
const exe = (p, s) => { mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, s); chmodSync(p, 0o755); };
const read = (p) => { try { return readFileSync(p, 'utf8'); } catch { return null; } };
const inside = (app = APP) => read(join(app, 'Contents', 'Resources', 'cmcp-helper'));
const lines = (p) => (read(p) || '').split('\n').filter(Boolean);

try {
  for (const d of [join(REPO, 'remote-panel', 'Sources'), join(REPO, 'mcp-server', 'remote'), join(REPO, 'helper', 'Sources', 'cmcp-helper'), BIN, OUT]) mkdirSync(d, { recursive: true });
  copyFileSync(UNDER_TEST, join(REPO, 'remote-panel', 'build.sh')); chmodSync(join(REPO, 'remote-panel', 'build.sh'), 0o755);
  writeFileSync(join(REPO, 'remote-panel', 'Sources', 'A.swift'), '// stand-in source\n');
  writeFileSync(join(REPO, 'mcp-server', 'remote', 'cli.js'), '// stand-in\n');
  writeFileSync(join(REPO, 'helper', 'Sources', 'cmcp-helper', 'main.swift'), '// stand-in source\n');
  exe(join(BIN, 'swiftc'), '#!/bin/sh\nout=""; while [ $# -gt 0 ]; do if [ "$1" = "-o" ]; then out="$2"; shift; fi; shift; done\n[ -n "$out" ] || { echo "stand-in swiftc: no -o" >&2; exit 9; }\nprintf "stand-in panel\\n" > "$out"; chmod 755 "$out"\n');
  exe(join(BIN, 'swift'), `#!/bin/sh
echo "$(pwd -P)|$*" >> "$CALLS"
case "\${SWIFT_MODE:-build}" in
  build) mkdir -p .build/release; printf '%s\\n' "\${SWIFT_MARK:-new}" > .build/release/cmcp-helper; chmod 755 .build/release/cmcp-helper; echo "Build complete!" ;;
  fail) echo "error: stand-in compile error in Skaerm.swift:12"; exit 1 ;;
  nothing) echo "Build complete!" ;;
esac
`);
  exe(join(BIN, 'codesign'), `#!/bin/sh
echo "$*" >> "$SIGNS"
case "$1" in
  -d) echo "designated => stand-in" ;;
  -dvv) if [ -s "$SIGNED_AS" ]; then echo "Executable=$2/Contents/MacOS/ComputerMCPRemote" >&2; echo "Authority=$(cat "$SIGNED_AS")" >&2; echo "Authority=Stand-in Root" >&2; else echo "Signature=adhoc" >&2; fi ;;
esac
exit 0
`);
  exe(join(BIN, 'security'), '#!/bin/sh\n[ "$1" = find-identity ] && cat "$KEYCHAIN" 2>/dev/null\nexit 0\n');
  // identity: '-' = ad hoc on purpose (the default of this test), a name, or null = CMCP_SIGN_IDENTITY is not set at all
  const build = (mode, mark, identity = '-', film = '1') => spawnSync('/bin/bash', [join(REPO, 'remote-panel', 'build.sh')], {
    encoding: 'utf8', timeout: 60_000,
    env: { PATH: `${BIN}:/usr/bin:/bin`, HOME: BASE, TMPDIR: BASE, CMCP_PANEL_OUT: OUT, CMCP_NODE: process.execPath, CALLS, SIGNS, SWIFT_MODE: mode, SWIFT_MARK: mark || '',
           CMCP_APPS_DIR: APPS, SIGNED_AS, KEYCHAIN, ...(identity === null ? {} : { CMCP_SIGN_IDENTITY: identity }),
           ...(film === null ? {} : { CMCP_PANEL_UDEN_FILM: film }) },
  });
  const said = (r) => `exit ${r.status} · ${(r.stderr || '').trim().split('\n').slice(-3).join(' / ')}`;
  const staging = () => readdirSync(OUT).filter(f => f.startsWith('.staging-'));

  // H1: the fault. An earlier build's helper lies where build.sh used to take it from.
  exe(BUILT, 'old\n');
  const r1 = build('build', 'new');
  check('H1 a helper built earlier lies in helper/.build/release: the panel gets the helper built now, not that one', r1.status === 0 && inside() === 'new\n', `${said(r1)} · inside: ${JSON.stringify(inside())}`);
  const c1 = lines(CALLS);
  check('H1 swift build ran once, in helper/, for the helper alone (`swift build -c release --product cmcp-helper`)', c1.length === 1 && c1[0] === `${join(REPO, 'helper')}|build -c release --product cmcp-helper`, c1.join(' ; '));

  // H2: a release build in mcp-server/vendor used to come first.
  exe(VENDOR, 'vendor\n');
  const r2 = build('build', 'new2');
  check('H2 a helper in mcp-server/vendor is not taken: the panel gets the one built now', r2.status === 0 && inside() === 'new2\n', `${said(r2)} · inside: ${JSON.stringify(inside())}`);
  check('H2 the panel that was there is kept as .previous, with its own helper', inside(`${APP}.previous`) === 'new\n', JSON.stringify(inside(`${APP}.previous`)));

  // H3: the helper does not build. The folder still has a helper (new2) and a vendor one - neither may go into a new panel.
  const before3 = statSync(APP).ino;
  const r3 = build('fail');
  check('H3 the helper does not build: build.sh fails and shows the compiler\'s own line', r3.status !== 0 && /stand-in compile error in Skaerm\.swift:12/.test(r3.stderr) && /could not be built/.test(r3.stderr), said(r3));
  check('H3 no new panel: the one that was there and the one before it are as they were', statSync(APP).ino === before3 && inside() === 'new2\n' && inside(`${APP}.previous`) === 'new\n', `inside: ${JSON.stringify(inside())} · previous: ${JSON.stringify(inside(`${APP}.previous`))}`);
  check('H3 nothing half-built is left behind', staging().length === 0, staging().join(' '));

  // H4: swift says yes and there is no helper.
  rmSync(join(REPO, 'helper', '.build'), { recursive: true, force: true }); rmSync(dirname(VENDOR), { recursive: true, force: true });
  const r4 = build('nothing');
  check('H4 swift says it built and there is no helper: no panel', r4.status !== 0 && /could not be built/.test(r4.stderr) && statSync(APP).ino === before3, said(r4));

  // H5: a fresh clone.
  const r5 = build('build', 'first');
  check('H5 nothing built before (a fresh clone): the helper is built and goes inside', r5.status === 0 && inside() === 'first\n', `${said(r5)} · inside: ${JSON.stringify(inside())}`);

  // H6: nested code first, and the helper can be run.
  const s = lines(SIGNS).slice(-4);   // the last build's four calls: sign helper, sign app, verify, describe
  check('H6 the helper is signed before the app around it', /Contents\/Resources\/cmcp-helper$/.test(s[0] || '') && /^-s - --force .*\.app$/.test(s[1] || '') && /^--verify --strict /.test(s[2] || ''), s.join(' ; '));
  check('H6 the helper inside the app can be run (mode 755)', (statSync(join(APP, 'Contents', 'Resources', 'cmcp-helper')).mode & 0o777) === 0o755);

  // ---------- the signing identity ----------
  const installed = join(APPS, 'Computer MCP Remote.app');
  const keychain = (...names) => writeFileSync(KEYCHAIN, names.map((n, i) => `  ${i + 1}) ${'A'.repeat(39)}${i} "${n}"`).join('\n') + `\n     ${names.length} valid identities found\n`);
  const since = (n) => lines(SIGNS).slice(n);
  const signedWith = (calls) => calls.filter(l => l.startsWith('-s ')).map(l => /^-s (.*) --force /.exec(l)?.[1]);
  mkdirSync(installed, { recursive: true }); writeFileSync(SIGNED_AS, 'Test Panel Cert'); keychain('Some Other Cert', 'Test Panel Cert');
  let n0 = lines(SIGNS).length, ino = statSync(APP).ino;
  const i1 = build('build', 'i1', null), c1i = since(n0);
  check('I1 no identity named, a panel installed: the new panel (and its helper) is signed with the certificate that signed the installed one, and the build says so',
    i1.status === 0 && c1i[0] === `-dvv ${installed}` && JSON.stringify(signedWith(c1i)) === JSON.stringify(['Test Panel Cert', 'Test Panel Cert']) && /signing as the panel in .* is signed \("Test Panel Cert"\)/.test(i1.stderr) && inside() === 'i1\n',
    `${said(i1)} · ${c1i.join(' ; ').slice(0, 300)}`);
  keychain('Some Other Cert'); n0 = lines(SIGNS).length; ino = statSync(APP).ino;
  const i2 = build('build', 'i2', null);
  check('I2 ...and that certificate is not in the keychain: no panel is built, nothing is signed, and the line names the missing identity',
    i2.status !== 0 && /the signing identity "Test Panel Cert" is not a valid identity in the keychain \(missing or expired\)/.test(i2.stderr) && statSync(APP).ino === ino && signedWith(since(n0)).length === 0 && inside() === 'i1\n', said(i2));
  writeFileSync(SIGNED_AS, ''); keychain('Some Other Cert', 'Test Panel Cert'); n0 = lines(SIGNS).length;
  const i3 = build('build', 'i3', null);
  check('I3 no identity named, the installed panel is signed ad hoc: no panel is built - ad hoc only when asked for in so many words (CMCP_SIGN_IDENTITY=-)',
    i3.status !== 0 && /no signing identity - not building/.test(i3.stderr) && /CMCP_SIGN_IDENTITY=- builds ad hoc on purpose/.test(i3.stderr) && statSync(APP).ino === ino && signedWith(since(n0)).length === 0, said(i3));
  rmSync(APPS, { recursive: true, force: true }); writeFileSync(SIGNED_AS, 'Test Panel Cert'); n0 = lines(SIGNS).length;
  const i4 = build('build', 'i4', null);
  check('I4 no identity named, no panel installed (a first install): no panel, and the line says how to name one - the installed panel is not asked, there is none',
    i4.status !== 0 && /Name yours in CMCP_SIGN_IDENTITY/.test(i4.stderr) && /security find-identity -v -p codesigning/.test(i4.stderr) && statSync(APP).ino === ino && since(n0).length === 0, said(i4));
  mkdirSync(installed, { recursive: true }); n0 = lines(SIGNS).length;
  const i5 = build('build', 'i5', 'Some Other Cert'), c5 = since(n0);
  check('I5 an identity named: the panel is signed with that one, whatever signed the installed panel - which is not asked',
    i5.status === 0 && JSON.stringify(signedWith(c5)) === JSON.stringify(['Some Other Cert', 'Some Other Cert']) && !c5.some(l => l.startsWith('-dvv')) && inside() === 'i5\n', `${said(i5)} · ${c5.join(' ; ').slice(0, 300)}`);
  // I6: the installed panel is signed by «Test Panel Cert», that certificate is gone, and the keychain has one whose name holds it
  keychain('My Test Panel Cert 2026'); writeFileSync(SIGNED_AS, 'Test Panel Cert'); n0 = lines(SIGNS).length; ino = statSync(APP).ino;
  const i6 = build('build', 'i6', null);
  check('I6 (re-read R5 2-B) the installed panel\'s certificate is gone and another identity holds its name inside its own («My Test Panel Cert 2026»): no panel, nothing signed - never the other certificate',
    i6.status !== 0 && /the signing identity "Test Panel Cert" is not a valid identity in the keychain/.test(i6.stderr) && statSync(APP).ino === ino && signedWith(since(n0)).length === 0 && inside() === 'i5\n', said(i6));
  keychain('Some Other Cert', 'Test Panel Cert'); n0 = lines(SIGNS).length;
  const fp = `${'A'.repeat(39)}1`, i6b = build('build', 'i6b', fp);
  check('I6 ...a SHA-1 fingerprint (40 hex) still names an identity: the panel is signed with it', i6b.status === 0 && JSON.stringify(signedWith(since(n0))) === JSON.stringify([fp, fp]) && inside() === 'i6b\n', said(i6b));
  n0 = lines(SIGNS).length;
  const i6c = build('build', 'i6c', fp.toLowerCase());
  check('I6 ...the same fingerprint in lower case (R6 6-B): found, and the panel is signed with it as the keychain lists it', i6c.status === 0 && JSON.stringify(signedWith(since(n0))) === JSON.stringify([fp, fp]) && inside() === 'i6c\n', said(i6c));
  check('I7 (re-read R5 2-C) the «signing as the installed panel» line is on stderr, which a deploy shows - not on stdout, which it throws away',
    /no CMCP_SIGN_IDENTITY: signing as the panel in /.test(i1.stderr) && !/signing as the panel in /.test(i1.stdout), `stdout: ${i1.stdout.slice(0, 120)} · stderr: ${i1.stderr.slice(0, 120)}`);

  // ---------- the welcome film ----------
  const filmInside = () => read(join(APP, 'Contents', 'Resources', 'welcome-film.mp4'));
  ino = statSync(APP).ino;
  const f1 = build('build', 'f1', '-', null);
  check('F1 no docs/hero-10.mp4 and CMCP_PANEL_UDEN_FILM not set: build.sh stops and names the film and the variable; the panel that was there stays, nothing half-built is left',
    f1.status !== 0 && /docs\/hero-10\.mp4/.test(f1.stderr) && /CMCP_PANEL_UDEN_FILM=1/.test(f1.stderr) && statSync(APP).ino === ino && inside() === 'i6c\n' && staging().length === 0, said(f1));
  const f1b = build('build', 'f1b', '-', '0');
  check('F1 ...only CMCP_PANEL_UDEN_FILM=1 allows it: with 0 the build stops as well', f1b.status !== 0 && statSync(APP).ino === ino, said(f1b));
  const f2 = build('build', 'f2', '-', '1');
  check('F2 CMCP_PANEL_UDEN_FILM=1: the panel is built without the film', f2.status === 0 && inside() === 'f2\n' && filmInside() === null, said(f2));
  mkdirSync(join(REPO, 'docs'), { recursive: true }); writeFileSync(join(REPO, 'docs', 'hero-10.mp4'), 'stand-in film\n');
  const f3 = build('build', 'f3', '-', null);
  check('F3 the film is there, no variable: the panel is built with the film inside', f3.status === 0 && inside() === 'f3\n' && filmInside() === 'stand-in film\n', said(f3));
} catch (e) { check('no exception', false, e.stack); }
finally { try { rmSync(BASE, { recursive: true, force: true }); } catch { /* */ } }
console.log(fails.length ? `\n${fails.length} of ${checks} FAILED - ${fails.join(' | ')}` : `\nall ${checks} checks passed`);
process.exit(fails.length ? 1 : 0);
