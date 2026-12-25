// STJERNE-HINTET: én linje paa stderr, én gang pr. maskine, stdout urort.
//
// stdout er MCP-kanalens JSON-RPC. En linje der oedelaegger klientens naeste
// laesning. Hintet maa derfor ikke skrive et eneste byte paa stdout, og det
// maa ikke komme igen naar markoerfilen findes. Ingen netvaerkskald.
import './ryd-op.mjs';
import './egen-tilstand.mjs';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir, platform } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { visStjerne, configMappe, STJERNE_LINJE } from '../mcp-server/stjerne.js';
import { lavFalskSpoerger } from './falsk-hjaelper.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const fails = [];
const check = (l, c, d = '') => { console.log(`${c ? 'OK  ' : 'DUMP'} ${l}${d ? ' - ' + d : ''}`); if (!c) fails.push(l); };

function fang() {
  let tekst = '';
  return { tekst: () => tekst, write(s) { tekst += String(s); return true; } };
}
/// Hvor mange bytes process.stdout fik mens fn koerte. Hintet maa give 0.
function stdoutBytes(fn) {
  const orig = process.stdout.write;
  let n = 0;
  process.stdout.write = function (chunk, ...rest) {
    n += Buffer.byteLength(chunk);
    return orig.call(process.stdout, chunk, ...rest);
  };
  try { fn(); return n; }
  finally { process.stdout.write = orig; }
}
function hjem() { return mkdtempSync(join(tmpdir(), 'cmcp-stjerne-hjem-')); }
function linjer(tekst) { return tekst.split('\n').filter(l => l === STJERNE_LINJE).length; }

// 1. Funktionen selv: linux-stien, stdout urort, kun én gang.
{
  const home = hjem();
  const err = fang();
  const env = {};
  const bytes = stdoutBytes(() => visStjerne({ env, plat: 'linux', home, stderr: err }));
  const fil = join(home, '.config', 'agent360', 'computer-mcp', '.star-hint');
  check('1a foerste kald skriver praecis linjen paa stderr', err.tekst() === STJERNE_LINJE + '\n', JSON.stringify(err.tekst()));
  check('1b stdout fik ingen bytes', bytes === 0, String(bytes));
  check('1c markoeren ligger i ~/.config og er kun et flag', existsSync(fil) && readFileSync(fil, 'utf8') === '1\n', fil);
  const err2 = fang();
  const bytes2 = stdoutBytes(() => visStjerne({ env, plat: 'linux', home, stderr: err2 }));
  check('1d andet kald tier og roerer stadig ikke stdout', err2.tekst() === '' && bytes2 === 0, JSON.stringify(err2.tekst()));
  check('1e markoeren blev ikke skrevet om', readFileSync(fil, 'utf8') === '1\n');
}

// 2. macOS-stien er den brugeren blev lovet, ikke ~/.config.
{
  const home = hjem();
  const err = fang();
  visStjerne({ env: {}, plat: 'darwin', home, stderr: err });
  const fil = join(home, 'Library', 'Application Support', 'agent360', 'computer-mcp', '.star-hint');
  check('2a darwin skriver ~/Library/Application Support/agent360/computer-mcp/.star-hint',
        existsSync(fil) && err.tekst() === STJERNE_LINJE + '\n', fil);
  check('2b darwin skriver ikke ogsaa under ~/.config', !existsSync(join(home, '.config', 'agent360', 'computer-mcp', '.star-hint')));
  const err2 = fang();
  visStjerne({ env: {}, plat: 'darwin', home, stderr: err2 });
  check('2c darwin tier anden gang', err2.tekst() === '');
}

// 3. XDG_CONFIG_HOME kun naar den er absolut. En relativ sti maa ikke blive markoerens hjem.
{
  const home = hjem();
  const xdg = mkdtempSync(join(tmpdir(), 'cmcp-stjerne-xdg-'));
  const err = fang();
  visStjerne({ env: { XDG_CONFIG_HOME: xdg }, plat: 'linux', home, stderr: err });
  check('3a absolut XDG_CONFIG_HOME bruges', existsSync(join(xdg, 'agent360', 'computer-mcp', '.star-hint'))
        && !existsSync(join(home, '.config', 'agent360', 'computer-mcp', '.star-hint')));
  const home2 = hjem();
  const err2 = fang();
  visStjerne({ env: { XDG_CONFIG_HOME: 'relativ' }, plat: 'linux', home: home2, stderr: err2 });
  check('3b en relativ XDG_CONFIG_HOME ignoreres', existsSync(join(home2, '.config', 'agent360', 'computer-mcp', '.star-hint'))
        && err2.tekst() === STJERNE_LINJE + '\n');
  check('3c configMappe paa denne maskine er den funktionen selv siger',
        configMappe({}, platform(), home) === (platform() === 'darwin'
          ? join(home, 'Library', 'Application Support', 'agent360', 'computer-mcp')
          : join(home, '.config', 'agent360', 'computer-mcp')));
}

// 4. De to afbrydere. Ingen af dem maa skrive markoeren.
{
  for (const [navn, env] of [['COMPUTER_MCP_NO_HINTS=1', { COMPUTER_MCP_NO_HINTS: '1' }], ['CI', { CI: 'true' }], ['CI=1', { CI: '1' }]]) {
    const home = hjem();
    const err = fang();
    const ok = visStjerne({ env, plat: 'linux', home, stderr: err });
    const fil = join(home, '.config', 'agent360', 'computer-mcp', '.star-hint');
    check(`4 ${navn} tier og skriver ingen markoer`, ok === false && err.tekst() === '' && !existsSync(fil), err.tekst());
  }
  const home = hjem();
  const err = fang();
  visStjerne({ env: { COMPUTER_MCP_NO_HINTS: '0', CI: '' }, plat: 'linux', home, stderr: err });
  check('4d tom CI og NO_HINTS=0 er ikke en afbryder', err.tekst() === STJERNE_LINJE + '\n');
}

// 5. En fejl ved markoeren maa ikke kaste, og maa ikke printe (saa ville den komme hver gang).
{
  const err = fang();
  let kastede = false;
  try {
    visStjerne({ env: {}, plat: 'linux', home: hjem(), stderr: err, skriv: () => { const e = new Error('ro'); e.code = 'EROFS'; throw e; } });
  } catch { kastede = true; }
  check('5a en afvist skrivning kaster ikke og printer ikke', !kastede && err.tekst() === '');
}

// 6. Den RIGTIGE server. stdout skal vaere tom, og linjen maa kun komme foerste gang.
function miljoe(home, ekstra = {}) {
  const env = {
    ...process.env,
    HOME: home,
    USERPROFILE: home,
    CMCP_STATE_DIR: mkdtempSync(join(tmpdir(), 'cmcp-stjerne-state-')),
    CMCP_STATUS_IKON: '0',
    CMCP_NO_PARENT_WATCH: '1',
    CMCP_MODE: 'readonly',
    // Vagt 26: ingen proeve der starter serveren maa kunne vise en aegte dialog.
    CMCP_OSASCRIPT: lavFalskSpoerger('udloeb', 'cmcp-stjerne-sp').sti,
    ...ekstra,
  };
  delete env.CI;
  delete env.COMPUTER_MCP_NO_HINTS;
  delete env.XDG_CONFIG_HOME;
  for (const [k, v] of Object.entries(ekstra)) env[k] = v;
  return env;
}
function startServer(env) {
  return new Promise((resolve) => {
    const srv = spawn(process.execPath, [join(ROOT, 'mcp-server', 'index.js')], {
      env, stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdout = '', stderr = '', slut = false;
    const faerdig = () => {
      if (slut) return;
      slut = true;
      clearTimeout(timer);
      try { srv.kill('SIGKILL'); } catch { /* allerede vaek */ }
    };
    const timer = setTimeout(faerdig, 15000);
    srv.stdout.on('data', d => { stdout += d; });
    srv.stderr.on('data', d => { stderr += d; if (stderr.includes('[computer-mcp ')) faerdig(); });
    srv.on('exit', () => setTimeout(() => resolve({ stdout, stderr }), 40));
    srv.on('error', (e) => resolve({ stdout, stderr: stderr + String(e) }));
  });
}
const serverHome = hjem();
const foerste = await startServer(miljoe(serverHome));
const markoer = join(configMappe({}, platform(), serverHome), '.star-hint');
check('6a serverens stdout er tom', foerste.stdout === '', JSON.stringify(foerste.stdout.slice(0, 120)));
check('6b serveren skriver hintet praecis én gang paa stderr', linjer(foerste.stderr) === 1, foerste.stderr.split('\n').slice(-4).join(' | '));
check('6c hintet staar ikke inde i stdout', !foerste.stdout.includes(STJERNE_LINJE) && !foerste.stdout.includes('⭐'));
check('6d serveren lagde markoeren i config-mappen', existsSync(markoer) && readFileSync(markoer, 'utf8') === '1\n', markoer);
check('6e opstarts-linjen er der stadig, efter hintet', /\[computer-mcp /.test(foerste.stderr));

const andet = await startServer(miljoe(serverHome));
check('7a anden start: stdout stadig tom', andet.stdout === '', JSON.stringify(andet.stdout.slice(0, 120)));
check('7b anden start: hintet er vaek', linjer(andet.stderr) === 0 && !andet.stderr.includes('⭐'),
      andet.stderr.split('\n').filter(l => l.includes('⭐') || l.includes('[computer-mcp')).join(' | '));
check('7c anden start naaede opstartslinjen', /\[computer-mcp /.test(andet.stderr));

const uden = hjem();
const slukket = await startServer(miljoe(uden, { COMPUTER_MCP_NO_HINTS: '1' }));
check('8a COMPUTER_MCP_NO_HINTS=1: stdout tom og intet hint', slukket.stdout === '' && linjer(slukket.stderr) === 0 && !slukket.stderr.includes('⭐'));
check('8b ...og ingen markoer', !existsSync(join(configMappe({ COMPUTER_MCP_NO_HINTS: '1' }, platform(), uden), '.star-hint')));
check('8c serveren startede alligevel', /\[computer-mcp /.test(slukket.stderr), slukket.stderr.slice(-200));

const ciHjem = hjem();
const ci = await startServer(miljoe(ciHjem, { CI: 'true' }));
check('9a CI: stdout tom og intet hint', ci.stdout === '' && linjer(ci.stderr) === 0 && !ci.stderr.includes('⭐'));
check('9b CI skriver ingen markoer', !existsSync(join(configMappe({ CI: 'true' }, platform(), ciHjem), '.star-hint')));

// 10. Kilden lover det samme som proeven: ingen netvaerksimport, linjen kun ét sted.
{
  const kilde = readFileSync(join(ROOT, 'mcp-server', 'stjerne.js'), 'utf8');
  const idx = readFileSync(join(ROOT, 'mcp-server', 'index.js'), 'utf8');
  check('10a hint-modulet importerer ikke netvaerk og kalder ikke fetch',
        !/from ['"]node:(https?|net|dns|tls)['"]/.test(kilde) && !/\bfetch\(/.test(kilde));
  check('10b linjen skrives kun fra hint-modulet, og serveren kalder det',
        kilde.includes(STJERNE_LINJE) && !idx.includes(STJERNE_LINJE) && /visStjerne\(\)/.test(idx));
  check('10c hintet bruger stderr.write og ikke console.log', /stderr\.write\(/.test(kilde) && !/console\.log\(/.test(kilde));
}

console.log(fails.length ? `DUMPET: ${fails.length} tjek` : 'Alle tjek bestået.');
process.exit(fails.length ? 1 : 0);
