// Computer MCP Remote - read access to the person's projects, and nothing else.
//
// A project is a git repository that is either one of the configured roots or a
// direct child of one (default root: the home folder, so ~/forbrugeragent and
// ~/computer-mcp are projects, ~/Library and ~/.ssh are not). Every path is
// resolved through symlinks and must stay inside its project. Files that hold
// credentials are refused by name, wherever they are.

import { readdirSync, statSync, realpathSync, openSync, readSync, closeSync, existsSync } from 'node:fs';
import { join, resolve, relative, sep, basename } from 'node:path';
import { execFile } from 'node:child_process';
import { DIR as REMOTE_DIR } from './state.js';

export class RefusedError extends Error {}

const SENSITIVE_DIRS = new Set(['.ssh', '.aws', '.gnupg', '.gpg', '.docker', '.kube', '.azure', '.gcloud', 'Keychains', '.password-store', '.1password']);
const SENSITIVE_FILE = [
  /^\.env(?!\.(example|sample|template)$)(\..+)?$/i, /\.(pem|key|p12|pfx|keystore|jks|kdbx|mobileprovision|ovpn|ppk|asc|gpg)$/i,
  /^id_(rsa|ed25519|ecdsa|dsa)(\.pub)?$/i, /^\.netrc$/i, /^\.npmrc$/i, /^\.pypirc$/i,
  /^\.git-credentials$/i, /service[-_]?account.*\.json$/i, /^\.claude\.json$/i, /^auth\.json$/i,
  // A data file named after a secret (credentials.json, secrets.yaml, token.txt) - but not
  // source code that merely mentions one (useToken.ts, secret_manager.py).
  (n) => /token|secret|credential|passw/i.test(n) && /(\.(json|ya?ml|txt|ini|toml|conf|cfg|plist|xml|properties|csv)|^[^.]+)$/i.test(n),
];
const SKIP_DIRS = new Set(['node_modules', '.git', '.next', 'dist', 'build', '.build', '.venv', 'venv', '__pycache__', '.expo', 'Pods', 'DerivedData', '.turbo', '.cache']);

export function isSensitive(absPath) {
  const parts = absPath.split(sep);
  if (parts.some(p => SENSITIVE_DIRS.has(p))) return true;
  if (parts.includes('.git')) return true;                      // .git/config can carry a token in a remote URL
  if (absPath === REMOTE_DIR || absPath.startsWith(REMOTE_DIR + sep)) return true;
  const name = basename(absPath);
  return SENSITIVE_FILE.some(t => typeof t === 'function' ? t(name) : t.test(name));
}

export class Projects {
  constructor(roots) { this.roots = roots; this.cache = null; this.cacheAt = 0; }

  list() {
    if (this.cache && Date.now() - this.cacheAt < 30_000) return this.cache;
    const out = new Map();
    const add = (path) => {
      let real; try { real = realpathSync(path); } catch { return; }
      if (!existsSync(join(real, '.git'))) return;
      let name = basename(real);
      if (out.has(name) && out.get(name).path !== real) name = `${basename(resolve(real, '..'))}/${name}`;
      out.set(name, { name, path: real });
    };
    for (const root of this.roots) {
      add(root);
      let entries = [];
      try { entries = readdirSync(root, { withFileTypes: true }); } catch { continue; }
      for (const e of entries) if (e.isDirectory() && !e.name.startsWith('.')) add(join(root, e.name));
    }
    this.cache = [...out.values()].sort((a, b) => a.name.localeCompare(b.name));
    this.cacheAt = Date.now();
    return this.cache;
  }

  get(name) {
    const p = this.list().find(x => x.name === String(name || '').trim());
    if (!p) throw new RefusedError(`No project called "${name}". Call projects_list for the names.`);
    return p;
  }

  /// A path inside a project, resolved through symlinks, never outside it.
  resolve(project, rel = '.') {
    const p = this.get(project);
    const want = resolve(p.path, String(rel || '.'));
    let real;
    try { real = realpathSync(want); } catch { throw new RefusedError(`Not found: ${rel}`); }
    if (real !== p.path && !real.startsWith(p.path + sep)) throw new RefusedError(`"${rel}" is outside the project`);
    if (isSensitive(real)) throw new RefusedError(`"${rel}" may hold credentials, so it is not shared remotely`);
    return { project: p, abs: real, rel: relative(p.path, real) || '.' };
  }

  files(project, rel = '.', depth = 2, limit = 400) {
    const { abs, project: p } = this.resolve(project, rel);
    const lines = [];
    const walk = (dir, d, prefix) => {
      if (lines.length >= limit) return;
      let entries = [];
      try { entries = readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name)); } catch { return; }
      for (const e of entries) {
        if (lines.length >= limit) { lines.push('… (more - narrow the path)'); return; }
        const full = join(dir, e.name);
        if (isSensitive(full)) continue;
        if (e.isDirectory()) {
          if (SKIP_DIRS.has(e.name)) { lines.push(`${prefix}${e.name}/ (skipped)`); continue; }
          lines.push(`${prefix}${e.name}/`);
          if (d > 1) walk(full, d - 1, prefix + '  ');
        } else if (e.isFile()) {
          let size = ''; try { size = ` (${fmtSize(statSync(full).size)})`; } catch { /* gone */ }
          lines.push(`${prefix}${e.name}${size}`);
        }
      }
    };
    walk(abs, Math.min(Math.max(1, Number(depth) || 2), 4), '');
    return { project: p.name, path: relative(p.path, abs) || '.', entries: lines };
  }

  read(project, rel, offset = 1, limit = 400) {
    const { abs, project: p } = this.resolve(project, rel);
    const st = statSync(abs);
    if (!st.isFile()) throw new RefusedError(`"${rel}" is not a file`);
    const MAX = 512 * 1024;
    const fd = openSync(abs, 'r');
    const buf = Buffer.alloc(Math.min(st.size, MAX));
    try { readSync(fd, buf, 0, buf.length, 0); } finally { closeSync(fd); }
    if (buf.subarray(0, 8192).includes(0)) throw new RefusedError(`"${rel}" is a binary file`);
    const all = buf.toString('utf8').split('\n');
    const start = Math.max(1, Number(offset) || 1);
    const n = Math.min(Math.max(1, Number(limit) || 400), 2000);
    const slice = all.slice(start - 1, start - 1 + n);
    return { project: p.name, path: relative(p.path, abs), totalLines: all.length, truncatedAtBytes: st.size > MAX ? MAX : null,
             from: start, to: start + slice.length - 1, text: slice.map((l, i) => `${String(start + i).padStart(5)}  ${l}`).join('\n') };
  }

  search(project, query, glob, limit = 80) {
    const { project: p } = this.resolve(project, '.');
    const q = String(query || '');
    if (q.length < 2) throw new RefusedError('Search for at least 2 characters');
    // Fixed string, text files only, a few hits per file: no regex alternation over
    // binaries, which once took a whole Mac down (git grep with \| over a repo).
    const args = ['-C', p.path, 'grep', '-n', '-I', '-F', '--max-count=5', '-e', q];
    if (glob) args.push('--', String(glob));
    return run('git', args, 15_000).then(({ out }) => {
      const hits = out.split('\n').filter(Boolean).filter(l => !isSensitive(join(p.path, l.split(':')[0])));
      return { project: p.name, query: q, hits: hits.slice(0, limit), more: Math.max(0, hits.length - limit) };
    });
  }

  async git(project) {
    const { project: p } = this.resolve(project, '.');
    const [st, log] = await Promise.all([
      run('git', ['-C', p.path, 'status', '--short', '--branch'], 10_000),
      run('git', ['-C', p.path, 'log', '--oneline', '--decorate=short', '-10'], 10_000),
    ]);
    return { project: p.name, path: p.path, status: st.out.trim().slice(0, 6000), recentCommits: log.out.trim() };
  }
}

function run(cmd, args, timeout) {
  return new Promise((res) => {
    execFile(cmd, args, { timeout, maxBuffer: 2 * 1024 * 1024, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0' } },
      (err, stdout, stderr) => res({ out: String(stdout || ''), err: String(stderr || ''), code: err?.code ?? 0 }));
  });
}

function fmtSize(n) { return n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`; }
