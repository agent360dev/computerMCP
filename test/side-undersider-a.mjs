#!/usr/bin/env node
// D42a (spor W, planens del E2 bundt a): det nye design paa tools, troubleshooting, security, privacy, 404 og compare-forsiden.
//
// Maaler KUN delens egen leverance, kun ved at laese docs/**/*.html (ingen git, intet net, intet vindue, ingen tmp-filer):
//   A  hver side er hel HTML (doctype, lang, ét <main>, ét <h1>, alt paa billeder)
//   B  designet kommer fra den fælles fil: præcis ét <link rel="stylesheet" href="/assets/site.css">, og den gamle
//      indlejrede designblok (farve-tokens, topbjælke, bund, html/body) er væk. Prøven kræver IKKE, at D41's filer findes.
//   C  samme topbjælke og samme bund i ren HTML paa alle seks sider (aria-current paa siden selv), og de faste links er der
//   D  <head> bevaret (title, description, canonical, og:/twitter:, ld+json med BreadcrumbList, 404: noindex og ingen canonical)
//   E  indholdet bevaret: security.html og privacy.html ORDRET (K20: én ændret sætning = rød); de andre sider beholder
//      overskrifter, værktøjsnavne, tal-markørerne fra sync-tal.py og deres interne links
//   F  forbudt: tankestreg, relative tider, «coming soon»/«not released yet», 0.5.0-funktioner, script (uden ld+json), tredjepart
//   G  hvert internt link virker uden JavaScript og er rod-absolut (404 serveres paa vilkaarlig dybde)
// Er D41's filer i træet, tjekkes ogsaa: nav.html's links findes i topbjælke/bund, og hver klasse fra den gamle design-blok,
// som brødteksten bruger, er defineret i site.css eller i sidens egen <style>. Fejl i de valgfrie tjek giver ADVARSEL, aldrig rød.
//
// Exit 0 = grøn, 1 = rød («RØD: …» siger præcis, hvad der mangler), 2 = opsætning.
import { readFileSync, existsSync, statSync } from 'node:fs';
import { dirname, resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DOCS = join(ROOT, 'docs');
if (!existsSync(DOCS) || !statSync(DOCS).isDirectory()) {
  console.error('SETUP: docs/ findes ikke under ' + ROOT + ' (prøven skal køres fra repoets rod: node test/side-undersider-a.mjs)');
  process.exit(2);
}

const SIDER = [
  { fil: 'tools.html', sti: '/tools.html', og: true, ld: ['BreadcrumbList'] },
  { fil: 'troubleshooting.html', sti: '/troubleshooting.html', og: true, ld: ['BreadcrumbList'] },
  { fil: 'security.html', sti: '/security.html', og: true, ld: ['BreadcrumbList'] },
  { fil: 'privacy.html', sti: '/privacy.html', og: false, ld: [] },
  { fil: '404.html', sti: null, og: false, ld: [] },
  { fil: 'compare/index.html', sti: '/compare/', og: true, ld: ['BreadcrumbList', 'FAQPage'] },
];

// <<EXTRACTOR
const NAVNE = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0', middot: '\u00b7', mdash: '\u2014', ndash: '\u2013',
  hellip: '\u2026', rarr: '\u2192', larr: '\u2190', copy: '\u00a9', times: '\u00d7', laquo: '\u00ab', raquo: '\u00bb',
  ldquo: '\u201c', rdquo: '\u201d', lsquo: '\u2018', rsquo: '\u2019', bull: '\u2022', check: '\u2713' };
function afkod(s) {
  return s.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z][a-zA-Z0-9]*);/g, (m, e) => {
    if (e[0] === '#') {
      const kode = (e[1] === 'x' || e[1] === 'X') ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(kode) && kode > 0 && kode < 0x110000 ? String.fromCodePoint(kode) : m;
    }
    return Object.prototype.hasOwnProperty.call(NAVNE, e) ? NAVNE[e] : m;
  });
}
const INLINE = new Set(['a', 'abbr', 'b', 'bdi', 'bdo', 'cite', 'code', 'data', 'del', 'dfn', 'em', 'i', 'ins', 'kbd', 'mark', 'q', 's',
  'samp', 'small', 'span', 'strong', 'sub', 'sup', 'time', 'u', 'var', 'wbr']);
// fjerner kommentarer og indholdet af script/style (aabningstagget bliver staaende)
function renset(html) {
  return html.replace(/<!--[\s\S]*?-->/g, '')
    .replace(/(<script\b[^>]*>)[\s\S]*?<\/script\s*>/gi, '$1')
    .replace(/(<style\b[^>]*>)[\s\S]*?<\/style\s*>/gi, '$1');
}
function attrs(raa) {
  const ud = {};
  const re = /([^\s"'<>\/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let m;
  while ((m = re.exec(raa)) !== null) {
    const navn = m[1].toLowerCase();
    if (!(navn in ud)) ud[navn] = afkod(m[2] !== undefined ? m[2] : m[3] !== undefined ? m[3] : m[4] !== undefined ? m[4] : '');
  }
  return ud;
}
function aabneTags(html) {
  const ud = [];
  const re = /<([a-zA-Z][a-zA-Z0-9:-]*)((?:"[^"]*"|'[^']*'|[^>"'])*)>/g;
  let m;
  while ((m = re.exec(html)) !== null) ud.push({ navn: m[1].toLowerCase(), a: attrs(m[2]) });
  return ud;
}
// brødtekst som liste af blokke: tekst mellem blok-tags, whitespace samlet, entiteter afkodet
function blokke(html) {
  const ud = [];
  let buf = '';
  const flush = () => { const t = afkod(buf).replace(/\s+/g, ' ').trim(); if (t) ud.push(t); buf = ''; };
  const re = /<!--[\s\S]*?-->|<(\/?)([a-zA-Z][a-zA-Z0-9:-]*)((?:"[^"]*"|'[^']*'|[^>"'])*)>|[^<]+|</g;
  let m;
  while ((m = re.exec(html)) !== null) {
    const s = m[0];
    if (s.startsWith('<!--')) continue;
    if (m[2] === undefined) { buf += s; continue; }
    const navn = m[2].toLowerCase();
    if (m[1] !== '/' && (navn === 'script' || navn === 'style' || navn === 'svg' || navn === 'template') && !/\/\s*$/.test(m[3])) {
      flush();
      const slut = new RegExp('</' + navn + '\\s*>', 'gi');
      slut.lastIndex = re.lastIndex;
      const sm = slut.exec(html);
      if (!sm) break;
      re.lastIndex = slut.lastIndex;
      continue;
    }
    if (!INLINE.has(navn)) flush();
  }
  flush();
  return ud;
}
function overskrifter(mainHtml) {
  const ud = [];
  const re = /<(h[12])\b[^>]*>([\s\S]*?)<\/\1\s*>/gi;
  let m;
  while ((m = re.exec(mainHtml)) !== null) ud.push(m[1].toLowerCase() + ': ' + afkod(m[2].replace(/<[^>]*>/g, '')).replace(/\s+/g, ' ').trim());
  return ud;
}
function vaerktoejer(mainHtml) {
  const ud = [];
  const re = /<h3\b[^>]*>\s*(computer_[a-z_]+)/g;
  let m;
  while ((m = re.exec(mainHtml)) !== null) ud.push(m[1]);
  return ud;
}
// href -> { type: 'skip'|'ekstern'|'frag'|'relativ'|'intern', sti, frag }
function href(h) {
  const x = (h || '').trim();
  if (!x || /^(mailto|tel|data|javascript):/i.test(x)) return { type: 'skip' };
  const eget = /^https?:\/\/(www\.)?computermcp\.dev(\/[^#?]*)?([?#].*)?$/i.exec(x);
  if (eget) return { type: 'intern', sti: eget[2] || '/', frag: (x.split('#')[1] || '') };
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(x) || x.startsWith('//')) return { type: 'ekstern' };
  if (x.startsWith('#')) return { type: 'frag', frag: x.slice(1) };
  if (!x.startsWith('/')) return { type: 'relativ' };
  const [foer, frag = ''] = x.split('#');
  return { type: 'intern', sti: foer.split('?')[0], frag };
}
function interneHrefs(html) {
  const s = new Set();
  for (const t of aabneTags(renset(html))) {
    if (t.navn !== 'a' || t.a.href === undefined) continue;
    const h = href(t.a.href);
    if (h.type === 'intern') s.add(h.sti + (h.frag ? '#' + h.frag : ''));
  }
  return [...s].sort();
}
function klasserIKode(css) {
  const s = new Set();
  const re = /\.([a-zA-Z_][\w-]*)/g;
  let m;
  const ren = css.replace(/\/\*[\s\S]*?\*\//g, '');
  while ((m = re.exec(ren)) !== null) s.add(m[1]);
  return s;
}
// EXTRACTOR>>

// <<BASE
const BASE = {
  "tools.html": {"hh": ["h1: Tool reference", "h2: Looking", "h2: Touching", "h2: What is not here", "h2: Several agents at once", "h2: A working order"], "ord": 3249, "vaerktoejer": ["computer_permissions", "computer_apps", "computer_windows", "computer_set_value", "computer_request_screen", "computer_ask_user", "computer_paste", "computer_launch", "computer_open", "computer_quit", "computer_pending", "computer_drag", "computer_space", "computer_window", "computer_menus", "computer_menu", "computer_displays", "computer_screenshot", "computer_record", "computer_wait_for", "computer_focused", "computer_inspect", "computer_find", "computer_audit", "computer_learning", "computer_press", "computer_click", "computer_move", "computer_scroll", "computer_type", "computer_key", "computer_activate"], "intern": []},
  "troubleshooting.html": {"hh": ["h1: Troubleshooting", "h2: Everything returns empty and nothing errors", "h2: One app returns almost nothing, but others work", "h2: Permission denied, but you granted permission", "h2: Zero secure fields found", "h2: The click landed somewhere else entirely", "h2: The keystrokes went somewhere else", "h2: The agent clicks the same thing over and over", "h2: The helper cannot be found", "h2: The write tools are not listed", "h2: A dialog appeared and nothing happened", "h2: Screenshots are slow", "h2: Still stuck"], "ord": 1205, "vaerktoejer": [], "intern": []},
  "404.html": {"hh": ["h1: 404", "h2: The pages that do exist"], "ord": 73, "vaerktoejer": [], "intern": ["/", "/blog/", "/docs/capability-matrix/", "/docs/install-claude-code/", "/docs/install-codex/", "/docs/install-cursor/", "/docs/uninstall/", "/docs/when-not-to-use/", "/learn/mcp-security/", "/security.html", "/tools.html", "/troubleshooting.html", "/use-cases/unattended-runs/", "/use-cases/without-taking-over-your-screen/"]},
  "compare/index.html": {"hh": ["h1: Ways to let an AI agent use your Mac, compared", "h2: The four approaches", "h2: Side by side", "h2: How to choose", "h2: FAQ", "h2: Related"], "ord": 1038, "vaerktoejer": [], "intern": ["/", "/docs/capability-matrix/", "/docs/when-not-to-use/", "/security.html", "/use-cases/with-browser-mcp/"]},
  "security.html": { blokke: [
    "Security model",
    "What this defends against, how each gate actually works, and - the part most pages skip - what it does not protect you from.",
    "screenshot, before it is written",
    "Sign in",
    "Emailyou@example.com",
    "Password••••••••••",
    "capture → find secure fields → paint them black → only then write the PNG",
    "The threat we built for",
    "An agent with a screenshot tool and a keyboard on a working developer's Mac. Not a hostile user: a useful agent, on a machine that happens to also hold an SSH key, a password manager, a customer database and a production terminal. The failure modes are mundane and they are why people don't run these tools where the work is:",
    "Failure",
    "What Computer MCP does",
    "A screenshot catches a password field mid-type, or a vault while unlocked.",
    "Secure fields and password-manager windows are painted out in memory, before the file is written.",
    "An injected instruction on a web page becomes a keystroke in a terminal.",
    "Terminals are on the always-ask list. Every attempt is logged whether it is allowed or refused.",
    "An agent does something irreversible while nobody is watching.",
    "Writes need consent. An unanswered dialog is a refusal, not a default yes.",
    "Nobody can say afterwards what the agent actually did.",
    "Append-only log of every call, its target, and the decision.",
    "Gate 1 - redaction happens before the file exists",
    "The order is the whole point:",
    "capture (in memory) → find secure rectangles via the Accessibility API → paint them opaque black on the bitmap → only then encode and write the PNG",
    "Had we written the file first and redacted after, there would be a window - short, but real - where an unredacted picture of your desktop sat on disk for any other process to read. A security property with a race in it is not a security property.",
    "Two things get painted:",
    "Secure text fields. Native fields expose the role AXSecureTextField. Fields in a web page expose the role AXTextField with the subrole AXSecureTextField. Checking only the role catches native fields and lets every browser password box through - which is the case that actually matters. We check both. A field in a web page is only visible once the browser shows its page to the accessibility layer: in Chrome this server switches that on (the switch a screen reader uses), and while a Chrome window's page is not readable yet - still being built, 3 to 15 seconds after it is first switched on, measured on Chrome 156, or empty - the whole window is painted over instead. Not covered: Safari, Firefox, Chromium browsers we do not name, Chrome app windows, and any browser when CMCP_INGEN_ELECTRON=1 is set. Known gaps, not measured: a field in a cross-site frame, or a login step that appears before Chrome has updated its tree. Password managers inside a browser are treated like native ones: a page whose address is the browser's own password page, a known web vault or one of eighteen known password-manager extensions in Chrome and Edge (also as a suggestion menu inside another page) is never returned by the reading tools (and the acting tools say when they skipped one and found nothing), its window is blacked out whole, typing there is refused, and a click there is refused - with or without an app named, also when the page could not be ruled out, and nobody is asked; so is a drag with an end there, and a drag's start point is judged exactly like a click. The address rule applies to a web page in any app, not only a browser; a page whose address, or a browser element whose role, cannot be read is kept out of the reading tools too, and a search then says it was incomplete. Not recognised: a self-hosted vault, an unlisted extension, Safari's and Firefox's extension pages. Not hidden: window and menu titles (as for native apps), screen recordings, and Chrome's own password bubbles and autofill rows, which are native panels rather than pages. It is a guard against accidents, not a fence: keys that are not text, developer tools and the clipboard are not covered.",
    // 23/12-2026 (J1, ejerens ja til ordlyden): KeePassXC, Enpass og Proton Pass fra 0.5.0.
    "Whole windows of listed apps. Keychain Access, 1Password, Bitwarden, LastPass, Dashlane, Apple Passwords, and from 0.5.0 KeePassXC, Enpass and the Proton Pass app. We do not walk into those windows to decide what to hide; descending into a vault to work out what is secret is the mistake we are avoiding.",
    "The rectangles are painted solid black, not blurred or pixelated. A good enough model can read through pixelation. It cannot read through black.",
    "How we know it works. test/redaction-unit.py builds a synthetic image with a marked block, redacts it, and checks four things: the block is black, the background is untouched, redacting somewhere else leaves the block intact, and a block in the top half is not mirrored to the bottom. That last one catches a flipped y-axis - the bug that would silently black out the wrong part of your screen while leaving the password visible. We verified the test by breaking the code on purpose: with the flip removed, it goes red and names the reason.",
    "Gate 2 - consent, and what it is not",
    "Three modes. allow is the default, so the agent can be left running; the rules below still ask.",
    "readonly",
    "Write tools are not listed at all. A model that can see a tool will eventually try it; in read-only mode the hands do not exist.",
    "ask",
    "The first write asks you, naming the specific action, in the menu bar icon; if the icon is not running, it is refused in background mode and asks in a macOS dialog in the foreground. Approving grants the rest of the session.",
    "allow",
    "Writes proceed, still logged.",
    "Two rules override all three:",
    "Password managers cannot be driven from the background - in background mode (the default) an action there is refused and can never be approved from the menu bar; in the foreground (while an agent has the screen, or with CMCP_BACKGROUND=0) it asks every time, including in allow mode and after the session was approved. This is not configurable. Terminals and editors, where a keystroke can be a command, ask once per app per session, in every mode. The difference between “I let the agent work” and “I let the agent into my vault” is worth one dialog.",
    "Silence is refusal. The dialog expires and the call is denied. This is the property most likely to fail quietly, so it has its own test, and that test has been mutation-checked: make the timeout resolve to yes, and the test catches a click that should never have happened.",
    "Consent is not containment. After you approve a session, the agent is driving your actual Mac - that is what you approved. Computer MCP makes the dangerous moments visible and deliberate. It does not make them impossible. If what you need is a boundary rather than a decision, run the agent in a VM, and treat that as the honest answer rather than a feature we are missing.",
    "Gate 3 - the audit log",
    "~/.local/state/computer-mcp/audit.jsonl, mode 0600, appended only. Each call writes its decision and its outcome, and both lines carry the same call id: the tool, the tier, the scrubbed arguments, the app it targeted, the mode, and whether it was allowed or refused with the reason. If the log cannot be written, write actions are refused until it can.",
    "Every line carries a fingerprint of itself and the line before it, so a removed or edited line breaks the chain and computer_audit says where. That is not a signature: whoever can write the file as you - including an agent that has a terminal - can rewrite all of it, fingerprints included. If you need proof against that, copy the log to a machine the agent cannot reach.",
    "Typed text is never stored in clear. It is recorded as a length and the first twelve hex characters of a salted SHA-256:",
    "{\"ts\":\"2026-09-18T03:01:37.485Z\",\"tool\":\"computer_type\",\"tier\":\"write\", \"args\":{\"text\":{\"length\":19,\"sha256_12\":\"9f2b41c0d7ae\",\"salted\":true}}, \"target\":\"com.apple.TextEdit\",\"mode\":\"ask\",\"decision\":\"allowed\"}",
    "That is enough to prove two actions typed the same thing, and never enough to read what it was. A log that captured every keystroke would be the first file worth stealing on the machine - and it would undo gate 1 in a different format.",
    "Ask your agent to call computer_audit and it will read the log back to you.",
    "What is deliberately not here",
    "There is no tool to run a shell command, open an arbitrary file, or fetch a URL. Those would each be one line of code and they are all absent on purpose: a computer-control server with a shell inside it is remote access with a friendlier name. If you want a shell, use a shell MCP server - then you have chosen it, and the choice is visible in your config.",
    "There is no model inside this server and no API key. The agent you already run does the seeing and deciding. Nothing is sent to us, because there is no service of ours in the path.",
    "This website is held to the same rule: no analytics, no cookies, no third-party requests. The only script tag on the site is structured data for search engines, which the browser does not run. Search-engine verification, where we use it, is a meta tag in the page head and a small file at the site root. Neither runs anything in your browser.",
    "The helper binary that receives Accessibility and Screen Recording permission has zero third-party dependencies. Every package in a binary that privileged is another vendor you are trusting without having chosen to.",
    "Known limits",
    "We redact what macOS marks. A password sitting in a plain text editor, a token in a terminal buffer, or an API key in a config file on screen are not marked secure and will not be hidden. When the screen holds something the system cannot know is sensitive, close it first - covering it with another window is not enough, because a capture can leave the covering window out, and readonly still takes screenshots.",
    "Screenshots capture the active Space only. Windows on other desktops are not in the image.",
    "Prompt injection remains possible. Content an agent reads can attempt to steer it. Consent dialogs and the log make that visible rather than silent; they do not prevent it.",
    "macOS permissions are granted to the host app - your terminal or editor - not to this package. Anything else running there has the same reach.",
    "Reporting something",
    "Security reports: hello@agent360.dk, or a private advisory on the GitHub repository. If you find a way past a gate described on this page, that is exactly the thing we want to hear about - please say so before it is public, and we will credit you when it is fixed.",
  ] },
  "privacy.html": { blokke: [
    "Computer MCP / Privacy",
    "Privacy",
    "This page is short because there is very little to say. Computer MCP has no account, no API key, no telemetry and no server of ours. It makes no network calls of its own, and neither does this website.",
    "On your Mac",
    "Network calls of its own0",
    "Account or API keynone",
    "Telemetry or analyticsnone",
    "Audit log~/.local/state/computer-mcp/audit.jsonl",
    "Who can read the logyour user (0600)",
    "The one-line version: we collect nothing, because there is nothing built into the software that could send us anything. That is not a policy we promise to keep. It is a property of the code, and you can check it in one command.",
    "What the software collects",
    "Nothing. The server runs on your machine, started by your MCP client, and speaks to that client over standard input and output. It has no HTTP client, no network socket (only a local Unix socket to the menu bar icon), no analytics, no crash reporter and no update check.",
    "git clone https://github.com/agent360dev/computerMCP cd computerMCP grep -rnE \"fetch\\(|https?://|net\\.|axios\" mcp-server/ helper/Sources/",
    "What comes back is bundle identifiers and documentation links, nothing that reaches the network - the only socket is the local one to the menu bar icon. If you ever find an actual outbound call in there, that is a bug report we would want immediately, and we would treat it as the most serious kind there is.",
    "What stays on your machine",
    "What",
    "Where, and who can read it",
    "The audit log",
    "~/.local/state/computer-mcp/audit.jsonl, mode 0600, so only your user account can read it. One line per call: the tool, the target app, the outcome, a session mark. Typed text is a scrambled fingerprint, with a random ingredient so it cannot be looked up, never the text itself.",
    "Screenshots",
    "Written to your system temp directory, handed to your MCP client, and that is the end of our involvement. Secure text fields and password-manager windows are blacked out on the bitmap in memory before the file is written, so the unredacted image never exists on disk.",
    "Everything else",
    "The same state folder, ~/.local/state/computer-mcp/, holds the small files the agents use to coordinate (per-app locks, session status for the icon and its process id, the queue of refusals waiting to be seen, the stop signal, the repeat counter, the anchor that ties the audit log's chain together, the icon's socket and its log of which clicks in the icon came from you) and the notes an agent saved with computer_learning. The menu bar icon keeps its three switches (sound, banner, box) in macOS's preferences under dk.agent360.computer-mcp.status. A recording you asked for is saved in ~/Movies/Computer MCP. If you set CMCP_STATE_DIR or CMCP_RECORD_DIR, those folders are used instead. No database, no login item, no launch agent.",
    "Where your screenshots actually go",
    "This is the honest part, and it is the part that matters more than anything we do. Screenshots go to the MCP client you configured, which sends them to whichever model provider you chose. That is the same route the rest of your conversation takes, and their privacy terms apply, not ours. We never see them, and we also cannot protect them once they leave.",
    "What we can do, and do, is make sure that what is in the picture has already had the password fields painted out. The limits of that are written down plainly: only what macOS itself marks as secure is covered.",
    "This website",
    "No analytics, no cookies, no third-party requests, no fonts loaded from anyone else. The only <script> element on any page is application/ld+json structured data, which browsers read and never execute. The site is static files served by GitHub Pages, who will see your IP address in their own server logs as they would for any website; we do not receive those logs and have never looked at them.",
    "Changes and contact",
    "If this ever stops being true, it will stop being true in a commit, in public, in a repository you can watch. There is no version of this page that quietly grows an analytics section. Questions, or something you think is wrong here: open an issue.",
  ] },
  klasser: ["answer", "bar", "box", "brand", "check", "chipgrid", "crumb", "d", "danger", "facts", "field", "human", "in", "k", "lede", "legend", "m", "marks", "meta", "n", "note", "o", "opt", "p", "post", "r", "read", "rel", "right", "scroll", "secret", "shot", "star", "steps", "subhero", "sym", "sym-cards", "term", "tier", "toc", "top", "viz", "w", "warn", "wrap", "write", "x"],
};
// BASE>>

// ---------- hjælpere ----------
const fejl = [];
const rod = (side, tekst) => { fejl.push(`RØD: ${side}: ${tekst}`); };
const kort = (s, n = 90) => (s.length > n ? s.slice(0, n) + '…' : s);
function gruppe(navn, fn) {
  const foer = fejl.length;
  fn();
  if (fejl.length === foer) console.log('OK  ' + navn);
}
function blod(navn, fn) {
  try { fn(); } catch (e) { console.log(`ADVARSEL: ${navn} kunne ikke køres (${e && e.message}); springes over`); }
}
function filFindes(sti) {
  let rel = sti;
  if (rel.includes('..')) return false;
  const kandidater = rel.endsWith('/') ? [rel + 'index.html'] : (/\.[a-zA-Z0-9]+$/.test(rel) ? [rel] : [rel + '.html', rel + '/index.html']);
  return kandidater.some((k) => { const f = join(DOCS, k.replace(/^\//, '')); return existsSync(f) && statSync(f).isFile(); });
}
function forskel(a, b) {
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  return `ved tegn ${i}: «${a.slice(Math.max(0, i - 30), i + 60)}» mod «${b.slice(Math.max(0, i - 30), i + 60)}»`;
}
function forbudteVaelgere(css) {
  const ren = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const fund = new Set();
  const re = /([^{}]+)\{/g;
  let m;
  while ((m = re.exec(ren)) !== null) {
    const pre = m[1].trim();
    if (pre.startsWith('@')) continue;
    for (const del of pre.split(',')) {
      const d = del.trim();
      if (/:root\b/.test(d) || /(^|[\s>+~])(html|body|header|footer)(?![\w-])/i.test(d) || /\.(top|brand)(?![\w-])/.test(d)) fund.add(d);
    }
  }
  return [...fund];
}
function typer(node, ud) {
  if (Array.isArray(node)) { for (const n of node) typer(n, ud); return; }
  if (node && typeof node === 'object') {
    const t = node['@type'];
    if (typeof t === 'string') ud.add(t); else if (Array.isArray(t)) for (const x of t) ud.add(x);
    for (const k of Object.keys(node)) if (typeof node[k] === 'object') typer(node[k], ud);
  }
}
const norm = (s) => s.replace(/\saria-current=("page"|'page'|page)/gi, '').replace(/\s+/g, ' ').replace(/>\s+</g, '><').trim();
function normNav(h) {
  const x = (h || '').trim();
  if (!x || x === '#' || /[{}$%<>]/.test(x) || /^(mailto|tel|javascript):/i.test(x)) return null;
  const eget = /^https?:\/\/(www\.)?computermcp\.dev(\/.*)?$/i.exec(x);
  if (eget) return eget[2] || '/';
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(x) || x.startsWith('//')) return x;
  if (x.startsWith('#')) return '/' + x;
  if (x.startsWith('/')) return x;
  return '/' + x.replace(/^\.\//, '');
}

// ---------- læs siderne ----------
const P = [];
for (const s of SIDER) {
  const f = join(DOCS, s.fil);
  if (!existsSync(f)) { rod(s.fil, `filen docs/${s.fil} findes ikke`); continue; }
  const html = readFileSync(f, 'utf8').replace(/^\uFEFF/, '');
  const uden = renset(html);
  // stjernetallet (scripts/stjerner.py) maa gerne afvige mellem sider; det regnes ikke med, naar topbjaelke og bund sammenlignes
  const udenStjerne = renset(html.replace(/<!-- STJERNER -->[\s\S]*?<!-- \/STJERNER -->/g, '').replace(/(aria-label="Star Computer MCP on GitHub)[^"]*"/g, '$1"'));
  const p = { ...s, html, uden, tags: aabneTags(uden), top: '', bund: '', mainHtml: '', mainOk: false };
  p.styles = [...html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi)].map((m) => m[1]);
  p.scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)].map((m) => ({ a: attrs(m[1]), tekst: m[2] }));
  const antalMain = (uden.match(/<main\b/gi) || []).length;
  const antalMainSlut = (uden.match(/<\/main\s*>/gi) || []).length;
  const bodyAaben = /<body\b[^>]*>/i.exec(udenStjerne);
  const mainAaben = /<main\b[^>]*>/i.exec(udenStjerne);
  const mainSlut = /<\/main\s*>/i.exec(udenStjerne);
  const bodySlut = /<\/body\s*>/i.exec(udenStjerne);
  const mr = /<main\b[^>]*>([\s\S]*?)<\/main\s*>/i.exec(html);
  p.mainOk = antalMain === 1 && antalMainSlut === 1 && !!bodyAaben && !!mainAaben && !!mainSlut && !!bodySlut && !!mr
    && bodyAaben.index < mainAaben.index && mainAaben.index < mainSlut.index && mainSlut.index < bodySlut.index;
  if (p.mainOk) {
    p.mainHtml = mr[1];
    p.top = udenStjerne.slice(bodyAaben.index + bodyAaben[0].length, mainAaben.index);
    p.bund = udenStjerne.slice(mainSlut.index + mainSlut[0].length, bodySlut.index);
  }
  P.push(p);
}
const GYLDIGE = P.filter((p) => p.mainOk);

// ---------- A: struktur ----------
gruppe('A hel HTML-side', () => {
  for (const p of P) {
    if (!/^\s*<!doctype html>/i.test(p.html)) rod(p.fil, 'mangler <!doctype html> øverst');
    if (!/<html\b[^>]*\blang=["']?en\b/i.test(p.uden)) rod(p.fil, 'mangler <html lang="en">');
    if (!p.mainOk) { rod(p.fil, 'skal have præcis ét <main>…</main> mellem <body> og </body> (resten af prøven kan ikke læse siden)'); continue; }
    const h1 = (p.mainHtml.match(/<h1\b/gi) || []).length;
    if (h1 !== 1) rod(p.fil, `skal have præcis ét <h1> i <main> (fandt ${h1})`);
    for (const t of p.tags) if (t.navn === 'img' && t.a.alt === undefined) rod(p.fil, `billedet ${t.a.src || '?'} mangler alt (tom alt="" er ok til pynt)`);
  }
});

// ---------- B: delt design ----------
gruppe('B designet kommer fra /assets/site.css', () => {
  for (const p of P) {
    const ss = p.tags.filter((t) => t.navn === 'link' && /(^|\s)stylesheet(\s|$)/i.test(t.a.rel || ''));
    const faelles = ss.filter((t) => /^\/assets\/site\.css(\?[^#]*)?$/.test(t.a.href || ''));
    if (faelles.length !== 1) rod(p.fil, `mangler <link rel="stylesheet" href="/assets/site.css"> i <head> (det fælles design fra E1/D41); fandt ${faelles.length}`);
    for (const t of ss) if (!faelles.includes(t)) rod(p.fil, `eget eller eksternt stylesheet ${t.a.href || '?'}: designet må kun komme fra /assets/site.css`);
    const css = p.styles.join('\n');
    if (/computermcp\.dev undersider v\d+/i.test(css)) rod(p.fil, 'den gamle indlejrede designblok («computermcp.dev undersider v12») står stadig i en <style>; fjern den og brug /assets/site.css');
    if (/--(desk|surface|surface-2|ink|muted|rule|rule-soft|blue|orange|green|red|sans|mono)\s*:/.test(css)) rod(p.fil, 'en <style> definerer farve-tokens (--desk, --ink …); de ligger i /assets/site.css');
    const forb = forbudteVaelgere(css);
    if (forb.length) rod(p.fil, `en <style> styler basis, topbjælke eller bund (${forb.slice(0, 5).map((x) => kort(x, 40)).join(' | ')}${forb.length > 5 ? ' …' : ''}); det ligger i /assets/site.css`);
  }
});

// ---------- C: topbjælke og bund ----------
gruppe('C samme topbjælke og bund i ren HTML', () => {
  for (const p of GYLDIGE) {
    p.topN = norm(p.top);
    p.bundN = norm(p.bund);
    const tAnk = aabneTags(p.top).filter((t) => t.navn === 'a' && t.a.href !== undefined);
    const bAnk = aabneTags(p.bund).filter((t) => t.navn === 'a' && t.a.href !== undefined);
    if (!/<nav\b/i.test(p.top) || tAnk.length < 4) rod(p.fil, `topbjælken (før <main>) mangler <nav> med links i ren HTML (fandt ${tAnk.length} links)`);
    if (bAnk.length < 5) rod(p.fil, `bunden (efter </main>) mangler sine links i ren HTML (fandt ${bAnk.length}; mindst 5)`);
    if (!tAnk.some((t) => normNav(t.a.href) === '/' )) rod(p.fil, 'topbjælken mangler linket til forsiden (/)');
    // aria-current maa kun staa paa linket til siden selv (maa gerne mangle: fælles nav.html har ikke nødvendigvis det)
    const eget = p.sti ? tAnk.filter((t) => { const n = normNav(t.a.href); return n === p.sti || n + '/' === p.sti || n === p.sti.replace(/\/$/, ''); }) : [];
    for (const t of tAnk) {
      const ac = t.a['aria-current'];
      if (ac !== undefined && !eget.includes(t)) rod(p.fil, `topbjælkens link ${t.a.href} har aria-current="${ac}", men er ikke siden selv`);
    }
  }
  for (const [navn, nogle] of [['topbjælken', 'topN'], ['bunden', 'bundN']]) {
    const grupper = new Map();
    for (const p of GYLDIGE) { if (!grupper.has(p[nogle])) grupper.set(p[nogle], []); grupper.get(p[nogle]).push(p); }
    if (grupper.size > 1) {
      const liste = [...grupper.entries()].sort((a, b) => b[1].length - a[1].length);
      const [normal, ens] = liste[0];
      for (const [tekst, sider] of liste.slice(1)) for (const p of sider) rod(p.fil, `${navn} er ikke den samme som på ${ens[0].fil}: ${forskel(normal, tekst)}`);
    }
  }
});

// ---------- D: head ----------
gruppe('D head bevaret', () => {
  for (const p of GYLDIGE) {
    const hm = /<head\b[^>]*>([\s\S]*?)<\/head\s*>/i.exec(p.uden);
    if (!hm) { rod(p.fil, 'mangler <head>'); continue; }
    const hoved = aabneTags(hm[1]);
    const metaNavn = (n) => hoved.filter((t) => t.navn === 'meta' && (t.a.name || '').toLowerCase() === n);
    const metaProp = (n) => hoved.filter((t) => t.navn === 'meta' && (t.a.property || '').toLowerCase() === n);
    const links = (rel) => hoved.filter((t) => t.navn === 'link' && (t.a.rel || '').toLowerCase().split(/\s+/).includes(rel));
    const titler = (hm[1].match(/<title\b[^>]*>([\s\S]*?)<\/title\s*>/gi) || []);
    if (titler.length !== 1 || afkod(titler[0].replace(/<[^>]*>/g, '')).trim().length < 8) rod(p.fil, `skal have præcis én <title> med tekst (fandt ${titler.length})`);
    const desc = metaNavn('description');
    if (desc.length !== 1 || (desc[0].a.content || '').trim().length < 10) rod(p.fil, `skal have præcis én <meta name="description"> med tekst (fandt ${desc.length})`);
    if (!metaNavn('viewport').length) rod(p.fil, 'mangler <meta name="viewport">');
    if (!metaNavn('theme-color').length) rod(p.fil, 'mangler <meta name="theme-color">');
    if (!links('icon').length || !links('apple-touch-icon').length) rod(p.fil, 'mangler ikon-links (<link rel="icon"> og <link rel="apple-touch-icon">)');
    if (p.sti) {
      const forventet = 'https://computermcp.dev' + p.sti;
      const can = links('canonical');
      if (can.length !== 1 || can[0].a.href !== forventet) rod(p.fil, `skal have <link rel="canonical" href="${forventet}"> (fandt ${can.length ? can.map((c) => c.a.href).join(', ') : 'ingen'})`);
    } else {
      if (links('canonical').length) rod(p.fil, '404-siden må ikke have canonical');
      if (!metaNavn('robots').some((t) => /noindex/i.test(t.a.content || ''))) rod(p.fil, '404-siden mangler <meta name="robots" content="noindex">');
    }
    if (p.og) {
      for (const n of ['og:title', 'og:description', 'og:url', 'og:image']) if (!metaProp(n).length) rod(p.fil, `mangler <meta property="${n}"> (B2's head skal bevares)`);
      if (!metaNavn('twitter:card').length) rod(p.fil, 'mangler <meta name="twitter:card"> (B2\'s head skal bevares)');
    }
    const ldTyper = new Set();
    let ldAntal = 0;
    for (const s of p.scripts) {
      if ((s.a.type || '').toLowerCase() !== 'application/ld+json') continue;
      ldAntal++;
      try { typer(JSON.parse(s.tekst), ldTyper); } catch (e) { rod(p.fil, 'ld+json er ikke gyldig JSON: ' + e.message); }
    }
    for (const t of p.ld) if (!ldTyper.has(t)) rod(p.fil, `ld+json mangler ${t} (B2's schema skal bevares; fandt ${ldAntal} ld+json-blok(ke) med ${[...ldTyper].join(', ') || 'intet'})`);
  }
});

// ---------- E: indhold ----------
gruppe('E indholdet bevaret', () => {
  for (const p of GYLDIGE) {
    const b = BASE[p.fil];
    if (!b) { rod(p.fil, 'prøven har ingen grundlinje for siden (intern fejl)'); continue; }
    const nu = blokke(p.mainHtml);
    if (b.blokke) {
      // teksten som én strøm uden mellemrum: ord, tegnsætning og rækkefølge skal være ens; hvor markup deler teksten i blokke er ligegyldigt
      const strom = (a) => a.join('').replace(/\s+/g, '');
      if (strom(nu) !== strom(b.blokke)) {
        const tael = (arr) => { const m = new Map(); for (const x of arr) m.set(x, (m.get(x) || 0) + 1); return m; };
        const nm = tael(nu); const bm = tael(b.blokke);
        const vaek = []; const ny = [];
        for (const [x, c] of bm) for (let i = 0; i < c - (nm.get(x) || 0); i++) vaek.push(x);
        for (const [x, c] of nm) for (let i = 0; i < c - (bm.get(x) || 0); i++) ny.push(x);
        if (vaek.length || ny.length) {
          rod(p.fil, `brødteksten er ændret (ingen ny jura, K20: én ændret sætning er rød): ${vaek.length} blok(ke) væk eller ændret, ${ny.length} ny(e). `
            + `Væk: ${vaek.slice(0, 3).map((x) => '«' + kort(x) + '»').join(' ') || '-'}. Ny: ${ny.slice(0, 3).map((x) => '«' + kort(x) + '»').join(' ') || '-'}`);
        } else {
          rod(p.fil, 'brødteksten har de samme blokke, men i en anden rækkefølge (ingen ny jura: rækkefølgen er ordlyden)');
        }
      }
    } else {
      const hh = overskrifter(p.mainHtml);
      const manglerH = b.hh.filter((x) => !hh.includes(x));
      if (manglerH.length) rod(p.fil, `overskrifter væk eller omskrevet: ${manglerH.map((x) => '«' + x + '»').join(' ')}`);
      const ord = nu.join(' ').split(' ').length;
      if (ord < Math.floor(b.ord * 0.85)) rod(p.fil, `brødteksten er skrumpet fra ca. ${b.ord} til ${ord} ord (mere end 15 procent væk)`);
      const vt = new Set(vaerktoejer(p.mainHtml));
      const manglerV = b.vaerktoejer.filter((x) => !vt.has(x));
      if (manglerV.length) rod(p.fil, `værktøjer væk fra siden: ${manglerV.join(', ')}`);
      const nuHrefs = new Set(interneHrefs(p.mainHtml));
      const manglerL = b.intern.filter((x) => !nuHrefs.has(x));
      if (manglerL.length) rod(p.fil, `interne links væk fra brødteksten: ${manglerL.join(', ')}`);
    }
    if (p.fil === 'tools.html') {
      const aaben = (p.html.match(/<!-- FORBEHOLD -->/g) || []).length;
      const luk = (p.html.match(/<!-- \/FORBEHOLD -->/g) || []).length;
      const iAaben = p.html.indexOf('<!-- FORBEHOLD -->');
      const iLuk = p.html.indexOf('<!-- /FORBEHOLD -->');
      const iMain = p.html.search(/<main\b/i);
      if (aaben !== 1 || luk !== 1 || iAaben > iLuk || iAaben < iMain) rod(p.fil, 'markørparret <!-- FORBEHOLD --> … <!-- /FORBEHOLD --> fra sync-tal.py skal stå præcis én gang i <main>, i den rækkefølge');
      if (!/[\w-]+ tools\. [\w-]+ look, [\w-]+ touch/.test(nu.join(' '))) rod(p.fil, 'tal-linjen «<tal> tools. <tal> look, <tal> touch» som sync-tal.py retter, er væk fra indledningen');
    }
  }
});

// ---------- F: forbudt ----------
const FORBUDT = [
  [/\b(recently|yesterday|lately|just (now|released|shipped|launched|added))\b/i, 'relativ tid'],
  [/\b(last|past|previous) (week|month|year|day|night|quarter)\b/i, 'relativ tid'],
  [/\b(\d+|a|an|one|two|three|four|five|several|few|many) (second|minute|hour|day|week|month|year)s? ago\b/i, 'relativ tid'],
  [/\bcoming soon\b|\bnot (yet )?released( yet)?\b|\bwill be released\b|\bupcoming\b/i, 'tekst om noget, der ikke er udgivet'],
  [/\bRemote\b|\bTerminal\b|\b[Ww]elcome film\b|\b[Cc]all overview\b|\b[Ss]tar card\b|\b0\.5\.0\b/, 'en 0.5.0-funktion (Remote, Terminal, velkomstfilm, kaldoverblik, stjernekort) er ikke udgivet'],
];
gruppe('F intet forbudt', () => {
  for (const p of GYLDIGE) {
    if (/\u2014/.test(afkod(p.html))) rod(p.fil, 'indeholder en tankestreg (— eller &mdash;); brug en almindelig bindestreg');
    let tekst = blokke(p.mainHtml).join('\n');
    // 23/12-2026 (J1, ejerens ja til ordlyden): kun denne ene sætning på security.html må nævne 0.5.0, og kun én gang.
    if (p.fil.endsWith('security.html')) tekst = tekst.replace('Apple Passwords, and from 0.5.0 KeePassXC, Enpass and the Proton Pass app.', 'Apple Passwords.');
    for (const [re, hvad] of FORBUDT) {
      const m = re.exec(tekst);
      if (m) rod(p.fil, `${hvad}: «${kort(m[0], 60)}»`);
    }
    for (const s of p.scripts) {
      if ((s.a.type || '').toLowerCase() === 'application/ld+json') continue;
      rod(p.fil, `et <script>${s.a.src ? ' (' + s.a.src + ')' : ''} er ikke tilladt: privacy.html og security.html lover, at det eneste script-element på siden er ld+json, og siden skal virke uden JavaScript`);
    }
    for (const t of p.tags) {
      if (t.navn === 'iframe') rod(p.fil, '<iframe> er ikke tilladt (ingen tredjepart)');
      const ressource = t.a.src !== undefined ? t.a.src
        : (t.navn === 'link' && /(stylesheet|preload|prefetch|preconnect|dns-prefetch|modulepreload)/i.test(t.a.rel || '')) ? t.a.href : undefined;
      if (ressource !== undefined && (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(ressource.trim()) || ressource.trim().startsWith('//')) && !/^data:/i.test(ressource.trim())) {
        rod(p.fil, `henter ${ressource} fra en anden adresse; siden lover ingen tredjepartskald og ingen fremmede skrifttyper`);
      }
      if (t.navn === 'a' && t.a.target && href(t.a.href).type === 'intern') rod(p.fil, `det interne link ${t.a.href} har target="${t.a.target}"; interne links åbner i samme fane`);
    }
  }
});

// ---------- G: links ----------
gruppe('G alle interne links virker uden JavaScript', () => {
  const aktiveAssets = existsSync(join(DOCS, 'assets'));
  for (const p of GYLDIGE) {
    const ids = new Set();
    for (const t of p.tags) { if (t.a.id) ids.add(t.a.id); if (t.navn === 'a' && t.a.name) ids.add(t.a.name); }
    const set = [];
    for (const t of p.tags) {
      if (t.navn === 'a' && t.a.href !== undefined) set.push(t.a.href);
      else if (t.navn === 'link' && t.a.href !== undefined && /(icon|stylesheet|preload)/i.test(t.a.rel || '')) set.push(t.a.href);
      else if (t.a.src !== undefined && t.navn !== 'script') set.push(t.a.src);
    }
    for (const h of set) {
      const r = href(h);
      if (r.type === 'relativ') rod(p.fil, `linket «${h}» er relativt; brug en rod-absolut adresse (/…), så det virker på alle dybder (404-siden serveres overalt)`);
      else if (r.type === 'frag' && r.frag && !ids.has(r.frag)) rod(p.fil, `linket «#${r.frag}» peger på et id, der ikke findes på siden`);
      else if (r.type === 'intern') {
        if (r.sti.startsWith('/assets/') && !aktiveAssets) continue;
        if (!filFindes(r.sti)) rod(p.fil, `linket «${h}» peger på en fil, der ikke findes i docs/ (${r.sti})`);
      }
    }
  }
});

// ---------- valgfrie tjek, når D41's filer er i træet ----------
blod('nav.html', () => {
  const f = join(DOCS, 'assets', 'nav.html');
  if (!existsSync(f)) return;
  const nav = new Set();
  for (const t of aabneTags(renset(readFileSync(f, 'utf8')))) if (t.navn === 'a' && t.a.href !== undefined) { const n = normNav(t.a.href); if (n) nav.add(n); }
  const foer = fejl.length;
  for (const p of GYLDIGE) {
    const har = new Set(aabneTags(p.top + p.bund).filter((t) => t.navn === 'a' && t.a.href !== undefined).map((t) => normNav(t.a.href)).filter(Boolean));
    const mangler = [...nav].filter((x) => !har.has(x));
    if (mangler.length) rod(p.fil, `topbjælke/bund mangler links fra docs/assets/nav.html: ${mangler.join(', ')}`);
  }
  if (fejl.length === foer) console.log('OK  nav.html: alle dens links står i topbjælke/bund');
});
blod('klasser', () => {
  const f = join(DOCS, 'assets', 'site.css');
  if (!existsSync(f)) return;
  const sitecss = klasserIKode(readFileSync(f, 'utf8'));
  const foer = fejl.length;
  for (const p of GYLDIGE) {
    const egne = klasserIKode(p.styles.join('\n'));
    const brugt = new Set();
    for (const t of aabneTags(renset(p.mainHtml))) for (const k of (t.a.class || '').split(/\s+/)) if (k) brugt.add(k);
    const uden = [...brugt].filter((k) => BASE.klasser.includes(k) && !sitecss.has(k) && !egne.has(k));
    if (uden.length) rod(p.fil, `brødteksten bruger klasserne ${uden.map((k) => '.' + k).join(', ')} fra den gamle design-blok, men de er hverken i /assets/site.css eller i sidens egen <style>; siden vil se ustylet ud`);
  }
  if (fejl.length === foer) console.log('OK  klasser: alt, brødteksten bruger, er stylet');
});

// ---------- resultat ----------
if (fejl.length) {
  console.log('');
  for (const f of fejl) console.log(f);
  console.log(`\nRØD: ${fejl.length} fund. Delen er først færdig, når node test/side-undersider-a.mjs er grøn.`);
  process.exit(1);
}
console.log(`\nGRØN: ${P.length} sider har samme design og samme topbjælke og bund, og head og indhold er bevaret.`);
process.exit(0);
