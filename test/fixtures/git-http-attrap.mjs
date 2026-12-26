// A stand-in for github.com's git over HTTPS, on 127.0.0.1 only (B1, the push gate's tests): git's own http-backend (CGI)
// behind Basic auth. Every request without the right user/password gets 401 with a WWW-Authenticate challenge - exactly
// what makes git ask its credential helpers - so a push or a fetch only gets through with the login the helper hands out.
// It records every request (method, path, service, whether the login was right) so a test can tell a refused push from
// one that never asked. Pushing needs the login (REMOTE_USER is set only then); reading needs it too (a private repo).
import { createServer } from 'node:http';
import { spawn, execFileSync } from 'node:child_process';
import { join } from 'node:path';

export async function startGitHttp({ root, user, pass }) {
  const backend = join(execFileSync('git', ['--exec-path'], { encoding: 'utf8' }).trim(), 'git-http-backend');
  const want = 'Basic ' + Buffer.from(`${user}:${pass}`).toString('base64');
  const log = [];
  const server = createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    const authed = req.headers.authorization === want;
    log.push({ at: Date.now(), method: req.method, path: u.pathname, service: u.searchParams.get('service') || (u.pathname.endsWith('/git-receive-pack') ? 'git-receive-pack' : u.pathname.endsWith('/git-upload-pack') ? 'git-upload-pack' : null), authed, hadAuth: !!req.headers.authorization });
    if (!authed) {
      req.resume();
      res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="attrap"', 'Content-Type': 'text/plain' });
      return res.end('login required\n');
    }
    const env = { PATH: process.env.PATH, GIT_PROJECT_ROOT: root, GIT_HTTP_EXPORT_ALL: '1', REQUEST_METHOD: req.method, PATH_INFO: u.pathname,
      QUERY_STRING: u.search.slice(1), CONTENT_TYPE: req.headers['content-type'] || '', REMOTE_USER: user, REMOTE_ADDR: '127.0.0.1',
      GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', HOME: root };
    if (req.headers['content-encoding']) env.HTTP_CONTENT_ENCODING = req.headers['content-encoding'];
    if (req.headers['git-protocol']) env.GIT_PROTOCOL = req.headers['git-protocol'];
    if (req.headers['content-length']) env.CONTENT_LENGTH = req.headers['content-length'];
    const cgi = spawn(backend, [], { env, stdio: ['pipe', 'pipe', 'pipe'] });
    req.pipe(cgi.stdin);
    let head = Buffer.alloc(0), headerDone = false;
    cgi.stdout.on('data', (d) => {
      if (headerDone) return res.write(d);
      head = Buffer.concat([head, d]);
      let i = head.indexOf('\r\n\r\n'), sep = 4;
      if (i < 0) { i = head.indexOf('\n\n'); sep = 2; }
      if (i < 0) return;
      headerDone = true;
      let status = 200; const headers = {};
      for (const line of head.slice(0, i).toString('latin1').split(/\r?\n/)) {
        const m = line.match(/^([^:]+):\s*(.*)$/); if (!m) continue;
        if (m[1].toLowerCase() === 'status') status = Number(m[2].split(' ')[0]) || 200; else headers[m[1]] = m[2];
      }
      res.writeHead(status, headers);
      res.write(head.slice(i + sep));
    });
    cgi.stdout.on('end', () => res.end());
    cgi.stderr.on('data', () => {});
    cgi.on('error', () => { if (!res.headersSent) res.writeHead(500); res.end(); });
  });
  await new Promise((r, j) => { server.once('error', j); server.listen(0, '127.0.0.1', r); });
  const port = server.address().port;
  return { port, base: `http://127.0.0.1:${port}`, log, close: () => new Promise(r => server.close(r)) };
}
