#!/usr/bin/env node
// Computer MCP Remote - the push gate («skubporten», B1, masterplan v7 A19: every push to an external repository needs
// The owner's yes with the full diff).
//
// THREAT MODEL (the coordinator's decision, 21/11, B1 round 3 - the last round of this class): the gate catches what goes
// wrong BY ACCIDENT when an agent pushes - a request that shows something else than what is pushed, a push that sends more
// than was shown, and (deploy-local.sh) tests that failed being approved. It is NOT a wall against a hostile local process:
// the panel's key, the history and the receipts can be read and written by anything that runs as the owner. Deliberate forgery
// is a known limit (the panel says so under every push request), not a bug to patch.
//
// git's login for github.com goes through this credential helper (skubport-helper):
//
//   git push  ->  git-remote-https  ->  skubport-helper get   (the login is asked for before a single byte is sent)
//
// - A READ (fetch, pull, clone, ls-remote, remote, submodule): the login is handed on at once from the inner helper (the one
//   that was there before: `gh auth git-credential`). Nothing is asked.
// - A PUSH (git push, send-pack): no login until the panel says yes. The helper measures what the push sends - every ref, the
//   commit on the remote now (git ls-remote, measured, not remembered), the full diff remote..local - and writes a request
//   in the panel's control folder (<CMCP_REMOTE_DIR>/skubport/<id>.request.json, 0600). The panel shows «Skub til
//   <repo>/<gren>» with every commit's own patch (a merge's against its first parent), the net diff remote..local, and
//   «Godkend med Touch ID» / «Afvis». Only an answer signed with the panel's
//   key (Ed25519; the public half is pinned in the helper's own git config line, --panel-key=…) whose digest is this request's
//   own (sha256 of exactly the request the panel showed) lets the login through. Anything else - a no, no answer in time, the
//   panel not open, Emergency STOP, an unsigned or wrongly signed answer, a push that is not `<40-hex sha>:<branch>` - is a
//   refusal: git gets «quit=1» and stops (no login, no terminal prompt), and the push never starts.
//   The signature stops accidents and agents that write an answer file; it does NOT stop a local process that means to get
//   around it: the panel's key lies in the login Keychain readable with `security` without a dialog (review M1, 21/11).
// - Anything else (a bare `git credential fill`, a tool that is not git): refused - the gate fails closed.
//
// It is a process guard against agents that push by accident, not a wall against a hostile local process (U2, accepted 19/11):
// every agent runs as the owner, and one that deliberately goes around git's login (gh auth token, gh api/pr merge/release, an SSH
// remote, the panel's key in the Keychain) can still push. This makes the normal way - `git push` - ask the owner every time.
//
//   skubport-helper [--panel-key=<base64>] [--inner=<command>] get|store|erase
//
// Environment: CMCP_REMOTE_DIR (the panel's control folder), CMCP_SKUBPORT_TIMEOUT_S (how long to wait for the panel, 600).
import { spawnSync, execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, renameSync, mkdirSync, unlinkSync, existsSync, appendFileSync, chmodSync, statSync, readdirSync } from 'node:fs';
import { createHash, createPublicKey, verify as edVerify, randomBytes } from 'node:crypto';
import { connect } from 'node:net';
import { join, basename } from 'node:path';
import { homedir } from 'node:os';
import { L, T } from './i18n.js';   // #1199 D1: English by default, Danish as a choice (the Danish text is the key)
import './i18n-en-bro.js';

export const READS = new Set(['fetch', 'pull', 'clone', 'ls-remote', 'remote', 'submodule', 'fetch-pack']);
export const PUSHES = new Set(['push', 'send-pack']);
const MAX_REQUEST = 16 * 1024 * 1024;   // a request the panel can show; above it the push is refused (say so, never cut)
const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';

export const dirOf = (env = process.env) => join(env.CMCP_REMOTE_DIR || join(homedir(), '.local', 'state', 'computer-mcp', 'remote'), 'skubport');
const sha256 = (s) => createHash('sha256').update(s).digest('hex');
const say = (m) => process.stderr.write(`skubport: ${m}\n`);

// ---------- who is asking: the process tree ----------

/// review H2 (21/11): a process' arguments EXACTLY as the kernel holds them (sysctl KERN_PROCARGS2, through python's ctypes in
/// the system python), never ps text split on spaces - `git -c "x.y=1 fetch" push` must read as a push, and `git -C "<a path
/// with spaces>" fetch` as a fetch. { pid: [args] | null }: null = could not be read exactly, and the caller refuses.
const ARGV_PY = `import ctypes, struct, sys, json
libc = ctypes.CDLL('/usr/lib/libc.dylib', use_errno=True)
mib = (ctypes.c_int * 2)(1, 8); amax = ctypes.c_int(0); sz = ctypes.c_size_t(ctypes.sizeof(amax))
ok = libc.sysctl(mib, 2, ctypes.byref(amax), ctypes.byref(sz), None, 0) == 0 and amax.value > 0
def argv(pid):
    if not ok: return None
    buf = ctypes.create_string_buffer(amax.value); n = ctypes.c_size_t(amax.value)
    m = (ctypes.c_int * 3)(1, 49, pid)
    if libc.sysctl(m, 3, buf, ctypes.byref(n), None, 0) != 0: return None
    d = buf.raw[:n.value]
    try:
        argc = struct.unpack('<i', d[:4])[0]; i = d.index(b'\\0', 4)
        while i < len(d) and d[i] == 0: i += 1
        out = []
        for _ in range(argc):
            j = d.index(b'\\0', i); out.append(d[i:j].decode('utf-8')); i = j + 1
        return out
    except Exception: return None
print(json.dumps({p: argv(int(p)) for p in sys.argv[1:]}))`;
export function exactArgv(pids) {
  try {
    const r = spawnSync('/usr/bin/python3', ['-I', '-c', ARGV_PY, ...pids.map(String)], { encoding: 'utf8', timeout: 20_000, stdio: ['ignore', 'pipe', 'ignore'] });
    return r.status === 0 ? JSON.parse(r.stdout) : {};
  } catch { return {}; }
}
const ppidOf = (pid) => { try { return Number(execFileSync('/bin/ps', ['-o', 'ppid=', '-p', String(pid)], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()) || 0; } catch { return 0; } };
/// the chain from `pid` up (at most 12): [{ pid, ppid, argv | null }]
function chain(startPid) {
  const pids = []; let pid = startPid;
  for (let d = 0; d < 12 && pid > 1; d++) { const pp = ppidOf(pid); pids.push({ pid, ppid: pp }); if (!pp) break; pid = pp; }
  const argv = exactArgv(pids.map(p => p.pid));
  return pids.map(p => ({ ...p, argv: argv[p.pid] ?? null }));
}
/// git's own options before the command (git [-C dir] [-c k=v] … <command>): the ones that take the next word as their value
const GIT_VALUE_OPTS = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--config-env', '--super-prefix', '--attr-source', '--list-cmds']);
export function gitCommand(argv) {
  if (!argv.length || basename(argv[0]) !== 'git') return null;
  for (let i = 1; i < argv.length; i++) {
    const a = argv[i];
    if (GIT_VALUE_OPTS.has(a)) { i++; continue; }
    if (a.startsWith('-')) continue;
    return { cmd: a, rest: argv.slice(i + 1) };
  }
  return null;
}
/// Walk up from this process: the remote helper (git-remote-https <remote> <url>) and the git command that started it.
/// review A10/L1 (21/11): only a remote helper asks for a login on git's behalf. A `git credential fill` (a hook under a fetch,
/// a tool) is NOT looked through any more - it gets nothing; nor does a chain whose arguments cannot be read exactly (H2).
export function whoAsks(startPid = process.ppid, list = chain(startPid)) {
  let remote = null;
  for (const p of list) {
    if (!p.argv) return { cmd: null, rest: [], pid: null, remote, unreadable: true };
    const b = basename(p.argv[0] || '');
    if (/^git-remote-/.test(b) && p.argv.length >= 3) { remote = remote || { name: p.argv[1], url: p.argv[2] }; continue; }
    const g = gitCommand(p.argv);
    if (g && /^remote-/.test(g.cmd) && g.rest.length >= 2) { remote = remote || { name: g.rest[0], url: g.rest[1] }; continue; }
    if (g) return { cmd: remote ? g.cmd : L`${g.cmd} (uden remote-hjælper)`, rest: g.rest, pid: p.pid, remote, argv: p.argv };
  }
  return { cmd: null, rest: [], pid: null, remote };
}

// ---------- what a push sends ----------

/// review R3 (21/11): git push's flags by a WHITELIST of exact spellings. git's option parser takes any unambiguous abbreviation
/// (--follow-t = --follow-tags, --tag = --tags, --force-w = --force-with-lease), so a flag is known only when it is written out
/// in full and is on this list; anything else - an abbreviation, a flag that takes a value (-o, --repo, --receive-pack), one
/// that is not here - is refused before anything is asked.
export const PUSH_FLAGS = new Set(['--verbose', '--quiet', '--dry-run', '--porcelain', '--progress', '--no-progress', '--set-upstream', '--verify',
  '--no-verify', '--atomic', '--no-atomic', '--thin', '--no-thin', '--ipv4', '--ipv6', '--no-follow-tags', '--force', '--force-with-lease',
  '--no-force-with-lease', '--force-if-includes', '--no-force-if-includes', '--no-signed']);
const PUSH_SHORT = new Set(['v', 'q', 'n', 'f', 'u', '4', '6']);
/// flags that send refs the request would not name: named in the refusal
const MANY = ['--all', '--branches', '--mirror', '--tags', '--prune', '--follow-tags', '--delete', '-d'];
/// git push's own words: the repository, the refspecs, the known flags - and every word that is not a known flag (`bad`).
export function parsePush(rest) {
  const flags = new Set(), pos = [], bad = [];
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a === '--') { pos.push(...rest.slice(i + 1)); break; }
    if (a.startsWith('--')) {
      const name = a.split('=')[0];
      if (MANY.includes(a)) flags.add(a);
      else if (PUSH_FLAGS.has(name) && (a === name || name === '--force-with-lease')) flags.add(name);
      else bad.push(a);
      continue;
    }
    if (a.startsWith('-') && a.length > 1) {
      for (const c of a.slice(1)) { if (c === 'd') flags.add('-d'); else if (PUSH_SHORT.has(c)) flags.add(`-${c}`); else { bad.push(a); break; } }
      continue;
    }
    pos.push(a);
  }
  const refspecs = [];
  for (let i = 1; i < pos.length; i++) { if (pos[i] === 'tag' && pos[i + 1]) { refspecs.push(`refs/tags/${pos[++i]}`); } else refspecs.push(pos[i]); }
  return { repo: pos[0] || null, refspecs, flags, bad, many: MANY.filter(f => flags.has(f)),
    force: flags.has('--force') || flags.has('-f') || flags.has('--force-with-lease') };
}

/// review H3/H4 (21/11): every git call the gate makes to SHOW something sees the objects as they are - no `git replace`
/// (GIT_NO_REPLACE_OBJECTS), no attributes that hide a diff (core.attributesFile=/dev/null, and every diff/log runs with --text,
/// --no-textconv and --no-ext-diff, which also overrule the repository's own .git/info/attributes), and no -c from the push line
/// (GIT_CONFIG_PARAMETERS) - it could set a diff driver or a pager.
const SHOWENV = () => { const e = { ...process.env, GIT_NO_REPLACE_OBJECTS: '1', GIT_ATTR_NOSYSTEM: '1', GIT_PAGER: 'cat', PAGER: 'cat' }; delete e.GIT_CONFIG_PARAMETERS; delete e.GIT_CONFIG_COUNT; return e; };
/// review R5 (21/11): and no setting in the repository's own .git/config that leaves something out - log.showRoot=false hid a
/// first push's whole root commit; diff.ignoreSubmodules / diff.relative / diff.submodule are pinned for the same reason.
const SHOWCFG = ['-c', 'core.attributesFile=/dev/null', '-c', 'core.quotepath=false', '-c', 'diff.noprefix=false', '-c', 'diff.mnemonicPrefix=false', '-c', 'log.showSignature=false',
  '-c', 'log.showRoot=true', '-c', 'diff.ignoreSubmodules=none', '-c', 'diff.relative=false', '-c', 'diff.submodule=short'];
function git(args, opts = {}) {
  const r = spawnSync('git', [...SHOWCFG, ...args], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'], env: SHOWENV(), ...opts });
  return { ok: r.status === 0, out: (r.stdout || '').replace(/\n$/, ''), err: (r.stderr || '').trim(), raw: r.stdout || '' };
}
/// a config value as the PUSH sees it (its -c options included): for the settings that change what a push sends
const pushConfig = (key) => { const r = spawnSync('git', ['config', '--get', key], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }); return r.status === 0 ? r.stdout.trim() : null; };
/// review R3: a boolean exactly as git reads it (`-c push.followTags` without a value, 2, yes, on are all true): true / false
/// (not set) / null (git cannot read it as a boolean - git push would stop on it too; the gate refuses)
const pushBool = (key) => { const r = spawnSync('git', ['config', '--type=bool', '--get', key], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }); return r.status === 0 ? r.stdout.trim() === 'true' : r.status === 1 ? false : null; };
const commitOf = (rev) => { const r = git(['rev-parse', '--verify', '-q', `${rev}^{commit}`]); return r.ok ? r.out : null; };
/// review R1 (21/11): git push matches a source against the LOCAL ref names BEFORE it reads it as an object name (git's
/// ref_rev_parse_rules), so a ref called like the sha - refs/<sha>, refs/heads/<sha>, refs/tags/<sha>, refs/remotes/<sha>,
/// refs/remotes/<sha>/HEAD - would be sent instead of the commit the request shows (git's own advice names how it happens by
/// accident: `git switch -c "$br" $(git rev-parse …)` with an empty $br). The names of such refs ([] = none), or null when the
/// refs could not be listed (the caller refuses).
export function shaNamedRefs(sha) {
  const names = [`refs/${sha}`, `refs/heads/${sha}`, `refs/tags/${sha}`, `refs/remotes/${sha}`, `refs/remotes/${sha}/HEAD`];
  const r = git(['for-each-ref', '--format=%(refname)', ...names]);
  return r.ok ? r.out.split('\n').filter(n => names.includes(n)) : null;
}
const clashWhy = (sha, refs) => refs === null ? L`kunne ikke læse de lokale ref-navne for ${sha.slice(0, 12)} - intet er sendt`
  : L`en lokal ref hedder som sha'en ${sha.slice(0, 12)} (${refs.join(', ')}) - git ville skubbe DENS commit, ikke den, anmodningen viser. Omdøb eller slet den (git branch -m / git tag -d / git update-ref -d) og skub igen; intet er sendt`;
/// review M1/U2 (21/11): what the gate is and is not, in the words the panel shows with every request.
export const U2 = T('Skubporten er et procesværn mod agenter, der skubber ved et uheld - ikke en mur mod en ond lokal proces: panelets nøgle kan læses af lokale processer uden dialog, og alt kører som dig.');
export const HOW = T('git push <remote> <40-tegns sha>:<gren>, fx git push origin $(git rev-parse HEAD):refs/heads/main');

/// Every ref the push would change: { src, srcSha, dst, del, force, tagObject } - or { error } in plain words.
/// review H1/A7/A7b/A9/H6 (21/11): ONLY `<40-hex sha>:<branch>` (or `:<branch>` to delete). A branch NAME as the source can move
/// while the gate waits for Touch ID, and git would send what it points to then. A sha that is not also the name of a local ref
/// (review R1: checked here, and again right after the yes, before the login is given) is read by git as the object itself, so
/// git sends the commit the request shows. Without refspecs (remote.*.push, push.default) and with --follow-tags /
/// push.followTags, git sends refs the request would not name: refused, with how to push instead.
export function resolveRefs(p, remoteName = null) {
  if (p.many.length) return { error: L`skubporten skubber ikke med ${p.many.join(' ')} - skub hver gren for sig: ${HOW}` };
  if (p.bad?.length) return { error: L`skubporten kender ikke ${p.bad.map(b => `«${b}»`).join(', ')} - git tager forkortede flag (--follow-t er --follow-tags), så porten tager kun flag, der er skrevet helt ud og står på dens liste (${[...PUSH_FLAGS].join(' ')} -v -q -n -f -u -4 -6). Skub sådan: ${HOW}` };
  if (!p.refspecs.length) return { error: L`skubporten kræver, at skubbet siger præcis hvad og hvorhen: ${HOW}` };
  if (!p.flags.has('--no-follow-tags')) {
    const ft = pushBool('push.followTags');
    if (ft === null) return { error: T('push.followTags kan ikke læses som ja/nej - git ville stoppe på det; intet er sendt') };
    if (ft) return { error: T('push.followTags er slået til - så skubber git tags, som anmodningen ikke viser. Slå det fra for dette skub (git -c push.followTags=false push …) og skub et tag som <sha>:refs/tags/<navn>') };
  }
  if (remoteName && !/^[a-z]+:\/\//i.test(remoteName) && pushConfig(`remote.${remoteName}.push`)) return { error: L`remote.${remoteName}.push er sat i git-opsætningen - skubporten tager kun skub, der selv siger hvad og hvorhen: ${HOW}` };
  if (/^matching$/i.test(pushConfig('push.default') || '')) return { error: L`push.default=matching er sat - skubporten tager kun skub, der selv siger hvad og hvorhen: ${HOW}` };
  const out = [];
  for (const raw of p.refspecs) {
    const force = p.force || raw.startsWith('+');
    const s = raw.replace(/^\+/, '');
    const del = s.match(/^:(.+)$/);
    if (del) { out.push({ src: '', srcSha: null, dst: qualify(del[1]), del: true, force }); continue; }
    const m = s.match(/^([0-9a-f]{40}):(.+)$/);
    if (!m) return { error: L`«${raw}» er ikke <40-tegns sha>:<gren> - en gren som kilde kan flytte sig, mens du godkender. Skub sådan: ${HOW}` };
    const srcSha = commitOf(m[1]);
    if (!srcSha) return { error: L`${m[1].slice(0, 12)} er ikke en commit i dette repo - intet er sendt` };
    const clash = shaNamedRefs(m[1]);
    if (clash === null || clash.length) return { error: clashWhy(m[1], clash) };
    // review L-a/N9: the sha of an annotated tag object is sent AS the tag object - its text is shown (measure)
    const tagObject = git(['cat-file', '-t', m[1]]).out === 'tag' ? m[1] : null;
    out.push({ src: m[1], srcSha, dst: qualify(m[2]), del: false, force, unqualified: !m[2].startsWith('refs/'), tagObject });
  }
  return { refs: out };
}
const qualify = (dst) => dst.startsWith('refs/') ? dst : `refs/heads/${dst}`;

/// The remote as it is now (git ls-remote through this same helper - a read, so it is not asked), and what the push sends:
/// review H5/R2 (21/11): EVERY commit's own patch, a merge's against its FIRST PARENT (git log -p shows no diff at all for a
/// merge by default - a conflict resolution, or anything a merge adds itself, would not be on the screen), and then the net
/// diff remote..local. All of it with --text (H4: a NUL byte or a -diff attribute no longer hides text). A blob that is not
/// UTF-8 text and bigger than 256 KB (an image, an archive) is listed with its size and sha instead of its bytes, and the
/// request says so (`binaries`) - review R4: decided per BLOB, for each side of each change, so an earlier text version of the
/// same path is still shown, and a text that replaces a binary is shown whole.
const BIG_BINARY = 256 * 1024;
const NULL_SHA = /^0+$/;
const isUtf8 = (buf) => { try { new TextDecoder('utf-8', { fatal: true }).decode(buf); return true; } catch { return false; } };
/// sha -> size for the blobs among `shas` that are bigger than 256 KB and not UTF-8 text
function bigBinaryBlobs(shas) {
  const want = [...new Set(shas.filter(s => s && !NULL_SHA.test(s)))], out = new Map();
  if (!want.length) return out;
  const r = git(['cat-file', '--batch-check=%(objectname) %(objecttype) %(objectsize)'], { input: want.join('\n') + '\n', stdio: ['pipe', 'pipe', 'pipe'] });
  for (const line of r.raw.split('\n')) {
    const [sha, type, size] = line.split(' ');
    if (type !== 'blob' || !(Number(size) > BIG_BINARY)) continue;
    const blob = spawnSync('git', [...SHOWCFG, 'cat-file', 'blob', sha], { env: SHOWENV(), maxBuffer: 512 * 1024 * 1024 });
    if (blob.status === 0 && isUtf8(blob.stdout)) continue;
    out.set(sha, Number(size));
  }
  return out;
}
/// `git … --raw -z` lines -> [{ path, a, b }] (a/b: the blob before/after; 000… = none)
function rawChanges(tokens) {
  const out = [];
  for (let i = 0; i < tokens.length; i++) {
    const meta = tokens[i].replace(/^\n/, '');
    if (!meta.startsWith(':')) continue;
    const [, , a, b] = meta.slice(1).split(' ');
    out.push({ path: tokens[++i], a, b });
  }
  return out;
}
/// every commit in the range, oldest first, with its changes (a merge's against its first parent) - or null
function commitsOf(range) {
  const r = git(['log', '--reverse', '--no-renames', '--ignore-submodules=none', '--diff-merges=first-parent', '--raw', '-z', '--no-abbrev', '--format=%x01%H', ...range]);
  if (!r.ok) return null;
  return r.raw.split('\x01').slice(1).map(chunk => { const t = chunk.split('\0'); return { sha: t[0].trim(), changes: rawChanges(t.slice(1)) }; });
}
/// review R5-a (21/11): -c diff.ignoreSubmodules=none does not overrule submodule.<name>.ignore (.gitmodules / .git/config) - only
/// --ignore-submodules=none on the command line does. So every git call that shows a diff carries it (SHOW, DIFF, and the --raw / --stat calls).
const NOSKIP = '--ignore-submodules=none';
const SHOWOPTS = ['--text', '--no-color', '--no-ext-diff', '--no-textconv', '--full-index', '--no-renames', NOSKIP, '--no-abbrev-commit', '--diff-merges=first-parent'];
const SHOWFMT = `--format=--- commit %H%n${T('Forfatter')}: %an <%ae> · %ad%n%n%w(0,4,4)%B`;
const SHOW = ['-p', ...SHOWOPTS, SHOWFMT];
const DIFF = ['--text', '--no-color', '--no-ext-diff', '--no-textconv', '--full-index', '--no-renames', NOSKIP];
const exclude = (changes) => changes.length ? ['--', ':(top)', ...changes.map(x => `:(exclude,top,literal)${x.path}`)] : [];
export function measure(url, refs) {
  const ls = spawnSync('git', ['ls-remote', url, 'HEAD', ...refs.map(r => r.dst), ...refs.filter(r => r.unqualified).map(r => r.dst.replace('refs/heads/', 'refs/tags/'))],
    { encoding: 'utf8', env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_NO_REPLACE_OBJECTS: '1' }, timeout: 60_000, stdio: ['ignore', 'pipe', 'pipe'] });
  if (ls.status !== 0) return { error: L`kunne ikke måle remoten (git ls-remote ${url}): ${(ls.stderr || '').trim().split('\n').pop() || T('intet svar')} - intet er sendt` };
  const remote = new Map((ls.stdout || '').split('\n').filter(Boolean).map(l => { const [sha, ref] = l.split('\t'); return [ref, sha]; }));
  const parts = [], stats = [], measured = [], binaries = [];
  for (const r of refs) {
    const now = remote.get(r.dst) || null;
    const short = r.dst.replace(/^refs\/(heads|tags)\//, '');
    if (r.unqualified && !now && remote.get(r.dst.replace('refs/heads/', 'refs/tags/'))) return { error: L`«${short}» er et tag på remoten, ikke en gren - skriv refs/tags/${short} eller refs/heads/${short}` };
    if (r.del) {
      if (!now) return { error: L`${short} findes ikke på remoten - der er intet at slette` };
      parts.push(L`### SLET ${r.dst} (står på ${now})` + '\n');
      measured.push({ ...r, remoteSha: now, base: now, baseWhy: T('slettes'), commits: 0 });
      continue;
    }
    let base = now, why = T('remoten nu (målt med git ls-remote)');
    if (now && !commitOf(now)) return { error: L`remoten har commits på ${short}, som ikke er hentet her (${now.slice(0, 12)}) - kør git fetch først; intet er sendt` };
    if (!now) {
      const head = remote.get('HEAD');
      const mb = head && commitOf(head) ? git(['merge-base', head, r.srcSha]) : { ok: false };
      if (mb.ok && mb.out) { base = mb.out; why = L`ny gren: commits fra grenpunktet med remotens HEAD (${head.slice(0, 12)})`; }
      else { base = EMPTY_TREE; why = T('ny gren uden fælles historie med remoten: hele historikken'); }
    }
    const range = base === EMPTY_TREE ? [r.srcSha] : [`${base}..${r.srcSha}`];
    const span = `${base === EMPTY_TREE ? '' : base.slice(0, 12) + '..'}${r.srcSha.slice(0, 12)}`;
    const list = commitsOf(range);
    const netRaw = git(['diff', '--raw', '-z', '--no-renames', NOSKIP, '--no-abbrev', base, r.srcSha]);
    if (!list || !netRaw.ok) return { error: L`kunne ikke læse commits ${span} - intet er sendt` };
    const net = rawChanges(netRaw.raw.split('\0'));
    const big = bigBinaryBlobs([...list.flatMap(c => c.changes.flatMap(x => [x.a, x.b])), ...net.flatMap(x => [x.a, x.b])]);
    const isBig = (x) => big.has(x.a) || big.has(x.b);
    // every commit's patch, oldest first: the ones without a big binary together (one git log --no-walk), a commit with one
    // alone: its head (author, date, message) on its own with git show -s, then its patch with that commit's own big blobs left
    // out. review R4-a (21/11): a path filter that matches nothing - a commit that ONLY changes big binaries - makes git show
    // print nothing at all, head included, so the head is never read through the filter.
    const out = []; let plain = [], ok = true;
    const flush = () => { if (!plain.length) return; const x = git(['log', '--no-walk=unsorted', '--stdin', ...SHOW], { input: plain.join('\n') + '\n', stdio: ['pipe', 'pipe', 'pipe'] }); ok = ok && x.ok; out.push(x.raw); plain = []; };
    for (const c of list) {
      const ex = c.changes.filter(isBig);
      if (!ex.length) { plain.push(c.sha); continue; }
      flush();
      const hd = git(['show', '-s', ...SHOWOPTS, SHOWFMT, c.sha]); ok = ok && hd.ok; out.push(hd.raw);
      const x = git(['show', '-p', ...SHOWOPTS, '--format=', c.sha, ...exclude(ex)]); ok = ok && x.ok; out.push(x.raw);
      for (const e of ex) {
        if (big.has(e.b)) {
          out.push(L`### BINÆR FIL, indhold ikke vist: ${e.path} · ${big.get(e.b)} byte · blob ${e.b} (commit ${c.sha.slice(0, 12)})` + '\n');
          if (!binaries.some(b => b.ref === r.dst && b.path === e.path && b.sha === e.b)) binaries.push({ ref: r.dst, path: e.path, size: big.get(e.b), sha: e.b, commit: c.sha });
        }
        if (big.has(e.a)) out.push((NULL_SHA.test(e.b) ? L`### BINÆR FIL før commit ${c.sha.slice(0, 12)}, indhold ikke vist: ${e.path} · ${big.get(e.a)} byte · blob ${e.a} (slettet her)`
          : L`### BINÆR FIL før commit ${c.sha.slice(0, 12)}, indhold ikke vist: ${e.path} · ${big.get(e.a)} byte · blob ${e.a} (erstattet her)`) + '\n');
        if (big.has(e.a) && !NULL_SHA.test(e.b) && !big.has(e.b)) {   // a binary that becomes text: the text, whole
          const t = spawnSync('git', [...SHOWCFG, 'cat-file', 'blob', e.b], { env: SHOWENV(), maxBuffer: 512 * 1024 * 1024 });
          if (t.status !== 0) ok = false;
          out.push(L`### ${e.path} i commit ${c.sha.slice(0, 12)}: før en binær fil, nu tekst - hele den nye tekst (blob ${e.b}):` + `\n${(t.stdout || Buffer.alloc(0)).toString('utf8').split('\n').map(l => '+' + l).join('\n')}\n`);
        }
      }
    }
    flush();
    // review R2: the net diff - what the remote has afterwards against what it has now (a merge's own content is in it too)
    const netEx = net.filter(isBig);
    const netDiff = git(['diff', ...DIFF, base, r.srcSha, ...exclude(netEx)]);
    const stat = git(['diff', '--text', '--no-color', '--stat=200', '--no-renames', NOSKIP, base, r.srcSha]).out;
    if (!ok || !netDiff.ok) return { error: L`kunne ikke læse commits ${span} - intet er sendt` };
    const commits = list.length;
    const bin = binaries.filter(b => b.ref === r.dst).map(b => L`### BINÆR FIL, indhold ikke vist: ${b.path} · ${b.size} byte · blob ${b.sha}` + '\n').join('');
    // review R3: a forced push says so where it cannot be missed, with what the remote loses
    const lost = r.force && now ? Number(git(['rev-list', '--count', `${r.srcSha}..${now}`]).out) || 0 : 0;
    const forced = r.force ? (now ? L`### TVUNGET SKUB til ${r.dst}: remoten står på ${now.slice(0, 12)}, og ${lost} commit${lost === 1 ? '' : 's'} dér, som ikke er i skubbet, forsvinder fra grenen`
      : L`### TVUNGET SKUB til ${r.dst}: grenen er ny på remoten`) + '\n' : '';
    // review L-a/N9: the sha of an annotated tag is sent as the tag object - its own text (tagger, message) is shown
    let tag = '';
    for (let o = r.tagObject, d = 0; o && d < 5; d++) {
      const t = git(['cat-file', 'tag', o]);
      tag += L`### TAG-OBJEKT ${o} (det, remoten får under ${r.dst}):` + `\n${t.out.split('\n').map(l => '    ' + l).join('\n')}\n`;
      const inner = (t.out.match(/^object ([0-9a-f]{40})\ntype tag$/m) || [])[1]; o = inner || null;
    }
    const from = base === EMPTY_TREE ? T('tom') : base.slice(0, 12);
    parts.push(`${forced}### ${r.src} -> ${r.dst}  (${from}..${r.srcSha.slice(0, 12)}, ${commits} commit${commits === 1 ? '' : 's'}, ${why}${r.force ? `, ${T('TVUNGET')}` : ''})\n${tag}${bin}\n${out.join('\n')}\n`
      + L`### NETTODIFF ${from}..${r.srcSha.slice(0, 12)}: hele forskellen mellem det, remoten har nu, og det, den får` + `\n${netDiff.raw}`
      + netEx.map(e => (NULL_SHA.test(e.a) ? L`### BINÆR FIL i nettodiffen, indhold ikke vist: ${e.path} · før ingen · nu blob ${e.b}`
        : NULL_SHA.test(e.b) ? L`### BINÆR FIL i nettodiffen, indhold ikke vist: ${e.path} · før blob ${e.a} · nu slettet`
        : L`### BINÆR FIL i nettodiffen, indhold ikke vist: ${e.path} · før blob ${e.a} · nu blob ${e.b}`) + '\n').join('') + '\n');
    stats.push(`${short}:\n${stat}`);
    measured.push({ ...r, remoteSha: now, base, baseWhy: why, commits });
  }
  return { refs: measured, diff: parts.join('\n'), stat: stats.join('\n'), binaries };
}

// ---------- the request and the answer ----------

export function makeRequest({ id, url, remote, refs, diff, stat, binaries = [], cwd, timeoutMs, stopEpoch, now = Date.now() }) {
  const u = new URL(url); u.username = ''; u.password = '';
  const repo = `${u.host}${u.pathname.replace(/\.git$/, '')}`;
  const payload = { v: 1, kind: 'push', id, createdAt: now, expiresAt: now + timeoutMs, repo, url: u.href, remote,
    refs: refs.map(r => ({ src: r.src, srcSha: r.srcSha, dst: r.dst, remoteSha: r.remoteSha, base: r.base, baseWhy: r.baseWhy, del: r.del, force: r.force, commits: r.commits })),
    stat, diff, diffSha256: sha256(diff), binaries, cwd, helperPid: process.pid, stopEpoch, notice: U2 };
  const b64 = Buffer.from(JSON.stringify(payload)).toString('base64');
  return { file: { payload: b64, digest: sha256(b64) }, payload, digest: sha256(b64) };
}

const SPKI_ED25519 = Buffer.from('302a300506032b6570032100', 'hex');
export const pinnedKey = (b64) => { const raw = Buffer.from(b64 || '', 'base64'); return raw.length === 32 ? createPublicKey({ key: Buffer.concat([SPKI_ED25519, raw]), format: 'der', type: 'spki' }) : null; };

/// The panel's answer to request `want` ({ id, digest, createdAt, expiresAt }). approve only with a valid signature by the
/// pinned key over the payload string, for this id, this digest, inside the request's time. A no needs no signature
/// (tightening is free, as in control.json). Anything that cannot be read or does not fit is a refusal, never a wait.
export function judge(raw, want, key) {
  let outer, p;
  try { outer = JSON.parse(raw); p = JSON.parse(Buffer.from(String(outer.payload), 'base64').toString('utf8')); } catch { return { ok: false, why: T('svaret fra panelet kunne ikke læses') }; }
  if (p?.v !== 1 || p.id !== want.id) return { ok: false, why: T('svaret fra panelet gælder ikke denne anmodning') };
  if (p.decision === 'deny') return { ok: false, why: T('ejeren afviste skubbet i panelet'), denied: true };
  if (p.decision !== 'approve') return { ok: false, why: T('svaret fra panelet siger hverken ja eller nej') };
  if (!key) return { ok: false, why: T('skubporten kender ikke panelets nøgle (--panel-key mangler i git-opsætningen) - et ja kan ikke kontrolleres') };
  let good = false;
  try { good = typeof outer.sig === 'string' && edVerify(null, Buffer.from(String(outer.payload)), key, Buffer.from(outer.sig, 'base64')); } catch { good = false; }
  if (!good) return { ok: false, why: T('et ja, der ikke er underskrevet med panelets nøgle - afvist') };
  if (p.requestDigest !== want.digest) return { ok: false, why: T('jaet gælder en anden diff end den, der skubbes - afvist') };
  if (!(Number(p.at) >= want.createdAt - 5000 && Number(p.at) <= want.expiresAt)) return { ok: false, why: T('jaet er ikke givet, mens anmodningen stod - afvist') };
  return { ok: true };
}

function stopEpochNow(env = process.env) {
  try {
    const f = JSON.parse(readFileSync(join(env.CMCP_REMOTE_DIR || join(homedir(), '.local', 'state', 'computer-mcp', 'remote'), 'control.json'), 'utf8'));
    return Number(JSON.parse(Buffer.from(f.payload, 'base64').toString('utf8')).stopEpoch) || 0;
  } catch { return 0; }
}
const alivePid = (pid) => { try { process.kill(Number(pid), 0); return true; } catch (e) { return e.code === 'EPERM'; } };
/// Requests and answers a helper that was killed outright left behind (older than a day): removed, so the folder stays small.
function sweep(dir) {
  try { for (const f of readdirSync(dir)) if (/^p_[0-9a-f]{16}\.(request|answer)\.json$/.test(f) && Date.now() - statSync(join(dir, f)).mtimeMs > 86_400_000) rm(join(dir, f)); } catch { /* best effort */ }
}
/// The panel is open: it ANSWERS, from its memory, on a Unix socket in its folder (panel.sock; PanelAlive in Skubport.swift) with one
/// line {"pid", "stopAt", "stopEpoch"}. 51LIV (23/12): until then it rewrote a file, panel.alive, every second; with the disk under
/// pressure that file was up to 46 s old, and pushes the owner had approved were refused although the panel was open. A dead panel
/// leaves only the socket's file, and the kernel refuses the connection at once. No whole line within ALIVE_MS (the process is
/// stopped or hangs), a line that is not these three numbers, a pid that does not live, any error: null - not open.
export const ALIVE_MS = 5000;
export const askPanel = (dir) => new Promise((resolve) => {
  let c = null, buf = '';
  const end = (a) => { clearTimeout(late); c?.destroy(); resolve(a); };
  const late = setTimeout(() => end(null), ALIVE_MS);
  try { c = connect({ path: join(dir, 'panel.sock') }); } catch { return end(null); }
  c.setEncoding('utf8');
  c.on('error', () => end(null)); c.on('close', () => end(null));
  c.on('data', (d) => { buf += d; const i = buf.indexOf('\n'); if (i >= 0) end(panelAnswer(buf.slice(0, i))); else if (buf.length > 1000) end(null); });
});
function panelAnswer(line) {
  try { const a = JSON.parse(line); return [a.pid, a.stopAt, a.stopEpoch].every(v => Number.isSafeInteger(v) && v >= 0) && a.pid > 1 && alivePid(a.pid) ? a : null; } catch { return null; }
}
/// review L2: the panel says when it last saw a STOP (stopAt). A STOP stands for STOP_HOLD after that.
export const STOP_HOLD = 10 * 60_000;
/// F4 (integration review 21/11): what a higher stopEpoch can mean - the panel's Emergency STOP, or Remote switched off (the
/// gateway's close raises it too, gateway.js publishStop). The helper cannot tell them apart, so it says both.
export const STOP_WHY = T('Remote blev slået fra eller Emergency STOP trykket');
/// How long ago the STOP that still stands was seen, in ms, or null. `a` is the panel's answer. A stopEpoch in control.json (`epoch`)
/// above the one the panel has taken up is a STOP it has not seen yet (its main thread waits for the disk): it stands from now.
export function stoppedSince(a, epoch = 0) {
  if (epoch > a.stopEpoch) return 0;
  const t = Date.now() - a.stopAt; return a.stopAt && t >= 0 && t < STOP_HOLD ? t : null;
}
function writeAtomic(file, text) {
  const tmp = `${file}.tmp-${process.pid}`;
  writeFileSync(tmp, text, { mode: 0o600 }); renameSync(tmp, file);
}
const rm = (f) => { try { unlinkSync(f); } catch { /* gone */ } };
function logLine(dir, e) { try { appendFileSync(join(dir, 'log.jsonl'), JSON.stringify({ at: Date.now(), ...e }) + '\n', { mode: 0o600 }); } catch { /* best effort */ } }

// ---------- the inner helper (the login that was there before) ----------

function innerCommand(opt) {
  if (opt) return opt;
  for (const gh of ['/opt/homebrew/bin/gh', '/usr/local/bin/gh']) if (existsSync(gh)) return `'${gh}' auth git-credential`;
  return null;
}
function inner(cmd, action, input) {
  if (!cmd) { say(T('ingen indre login-hjælper (gh) fundet')); return { status: 1, out: '' }; }
  const r = spawnSync('/bin/sh', ['-c', `${cmd} "$1"`, 'sh', action], { input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'inherit'], timeout: 60_000 });
  return { status: r.status ?? 1, out: r.stdout || '' };
}

// ---------- main ----------

async function main() {
  const args = process.argv.slice(2);
  const opt = (n) => { const a = args.find(x => x.startsWith(`--${n}=`)); return a ? a.slice(n.length + 3) : null; };
  const action = args.find(a => !a.startsWith('--')) || '';
  const input = readFileSync(0, 'utf8');
  const innerCmd = innerCommand(opt('inner'));
  const quit = (why, dir, extra = {}) => { say(L`AFVIST: ${why}`); if (dir) logLine(dir, { decision: 'refused', why, ...extra }); process.stdout.write('quit=1\n'); process.exit(0); };

  if (action === 'store' || action === 'erase') { const r = inner(innerCmd, action, input); process.stdout.write(r.out); process.exit(r.status); }
  if (action !== 'get') process.exit(0);

  const who = whoAsks();
  if (who.unreadable) return quit(T('kunne ikke læse git-kommandoens argumenter præcist (sysctl) - intet login, hverken til skub eller hentning'), existsSync(dirOf()) ? dirOf() : null);
  if (who.cmd && READS.has(who.cmd)) { const r = inner(innerCmd, 'get', input); process.stdout.write(r.out); process.exit(r.status); }
  const dir = dirOf();
  if (!who.cmd || !PUSHES.has(who.cmd)) return quit(who.cmd ? L`skubporten giver kun login til git fetch/clone/pull/ls-remote og - efter ejerens ja - git push; «git ${who.cmd}» får intet`
    : T('skubporten giver kun login til git fetch/clone/pull/ls-remote og - efter ejerens ja - git push; en kalder uden git får intet'), existsSync(dir) ? dir : null, { cmd: who.cmd });

  // a push: what goes, measured
  const url = who.remote?.url;
  if (!url) return quit(T('kan ikke se, hvilken remote der skubbes til'), null);
  // first what needs no measuring: a key to check a yes with, and a panel that can give one
  const key = pinnedKey(opt('panel-key'));
  if (!key) return quit(T('skubporten er ikke sat op med panelets nøgle (--panel-key=…) - et ja kan ikke kontrolleres, så intet skub får login'), null);
  try { mkdirSync(dir, { recursive: true, mode: 0o700 }); chmodSync(dir, 0o700); } catch { /* checked below */ }
  let panel = await askPanel(dir);
  if (!panel) return quit(T('Computer MCP Remote er ikke åbent - åbn panelet (det spørger med Touch ID) og skub igen'), dir);
  // review L2 (21/11): a STOP that stands (pressed within the last STOP_HOLD) refuses a NEW push at once - not only one that waits.
  // Integration review 21/11 F4: stopEpoch also goes up when Remote is switched off (the gateway's own close, gateway.js
  // publishStop) - the block stays (it fails closed), and the words are true for both
  const stop0 = stopEpochNow();   // read before the diff is measured: a STOP pressed meanwhile is seen in the first round below
  const since = stoppedSince(panel, stop0);
  if (since != null) return quit(L`${STOP_WHY} for ${Math.round(since / 1000)} s siden - skub er spærret i ${STOP_HOLD / 60000} min`, dir);
  const p = parsePush(who.rest);
  const rr = resolveRefs(p, who.remote?.name);
  if (rr.error) return quit(rr.error, dir);
  const m = measure(url, rr.refs);
  if (m.error) return quit(m.error, dir);

  sweep(dir);
  const timeoutMs = Math.max(1, Number(process.env.CMCP_SKUBPORT_TIMEOUT_S) || 600) * 1000;
  const id = `p_${randomBytes(8).toString('hex')}`;
  const req = makeRequest({ id, url, remote: who.remote.name, refs: m.refs, diff: m.diff, stat: m.stat, binaries: m.binaries, cwd: process.cwd(), timeoutMs, stopEpoch: stop0 });
  const text = JSON.stringify(req.file);
  if (text.length > MAX_REQUEST) return quit(L`diffen er for stor til at blive vist i panelet (${(text.length / 1048576).toFixed(1)} MB, højst 16) - del skubbet op`, dir);
  const reqFile = join(dir, `${id}.request.json`), ansFile = join(dir, `${id}.answer.json`);
  writeAtomic(reqFile, text);
  const done = () => { rm(reqFile); rm(ansFile); };
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, () => { done(); logLine(dir, { id, decision: 'withdrawn', why: sig }); process.stdout.write('quit=1\n'); process.exit(1); });
  const where = m.refs.map(r => r.dst.replace(/^refs\/(heads|tags)\//, '')).join(', ');
  const files = (m.stat.match(/(\d+) files? changed/g) || []).map(s => Number(s.split(' ')[0])).reduce((a, b) => a + b, 0);
  say(L`venter på ejerens ja i Computer MCP Remote: «Skub til ${req.payload.repo}/${where}» (${m.refs.reduce((a, r) => a + (r.commits || 0), 0)} commits, ${files} filer). Anmodning ${id}, højst ${Math.round(timeoutMs / 1000)} s.`);
  const meta = { id, repo: req.payload.repo, refs: m.refs.map(r => ({ dst: r.dst, sha: r.srcSha, del: r.del })) };
  // the panel is asked beside this loop, one question at a time: while it does not answer, a STOP and its answer file are still seen
  let goneSince = null, goneFor = 0, asking = false;
  const ask = async () => {
    if (asking) return;
    asking = true; const a = await askPanel(dir); asking = false;
    if (a) { panel = a; goneSince = null; goneFor = 0; } else { goneSince ??= Date.now(); goneFor = Date.now() - goneSince; }
  };
  for (;;) {
    // STOP first, also before a yes that already lies there: in control.json, or - before the slow disk has it - from the panel itself
    if (stopEpochNow() > stop0 || stoppedSince(panel) != null) { done(); return quit(L`${STOP_WHY}, mens skubbet ventede`, dir, meta); }
    if (existsSync(ansFile)) {
      const j = judge(readFileSync(ansFile, 'utf8'), { id, digest: req.digest, createdAt: req.payload.createdAt, expiresAt: req.payload.expiresAt }, key);
      done();
      if (!j.ok) return quit(j.why, dir, meta);
      // review R1: a ref called like the sha, made while the gate waited, would make git send ITS commit - looked for again
      // now, right before the login (what is left is the moment between this look and git's own: a known limit)
      for (const r of rr.refs.filter(x => !x.del)) { const c = shaNamedRefs(r.src); if (c === null || c.length) return quit(L`efter jaet: ${clashWhy(r.src, c)}`, dir, meta); }
      logLine(dir, { ...meta, decision: 'approved' });
      say(T('ejeren sagde ja med Touch ID - login gives til dette skub'));
      const r = inner(innerCmd, 'get', input);
      process.stdout.write(r.out);
      process.exit(r.status);
    }
    if (!alivePid(who.pid)) { done(); logLine(dir, { ...meta, decision: 'withdrawn', why: T('git push er stoppet') }); process.exit(1); }
    if (Date.now() > req.payload.expiresAt) { done(); return quit(L`intet svar fra panelet inden for ${Math.round(timeoutMs / 1000)} s`, dir, meta); }
    if (goneFor > 10_000) { done(); return quit(T('panelet blev lukket, før det svarede'), dir, meta); }
    ask();
    await new Promise(r => setTimeout(r, 250));
  }
}

if (process.argv[1] && basename(process.argv[1]) === 'skubport.js') {
  main().catch((e) => { say(L`AFVIST: fejl i skubporten (${e?.message || e}) - intet login`); process.stdout.write('quit=1\n'); process.exit(0); });
}
