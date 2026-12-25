// Computer MCP Remote - the panel's overview (#871 skive 1-3, the owner's choice 19/11): macOS permissions, the apps Computer MCP
// may control, and what ChatGPT may do with each chat. `cli.js overview --json` prints it; the panel shows it. READ-ONLY: it
// reads status.json, control.json, config.json, the queue (opened read-only by the caller) and the per-app lock folder, and
// changes nothing.
//
// Every answer says which rule gave it (`rule` + `code`), and the rules are the ones the code enforces - nothing invented:
//   macos  permissions.js permissionModel() on the gateway's own measurement in status.json. Never measured from this process:
//          macOS asks about the responsible app (the panel), and a CLI started elsewhere would measure itself.
//   apps   policy.js (ALWAYS_ASK_APPS, SPOERG_PR_SESSION, BESKED_APPS, BROWSERE, currentMode, baggrund), index.js IKON_NAVNE
//          (read from the source, it is not exported), programlaas.js's lock files.
//   chats  overview.js chatOverview() for state, and the gates in remote/tools.js call() / bridge_send / postbudWhy /
//          codexDeliver and bridge.js send(), in the order the code checks them.
// No chat content beyond the chat's name (its label) and ONE line (ejeren 20/11, «Chats og kø» - the notification's rule):
// `queue.line`, at most 100 characters, one line (overview.js queueLine). Never an instruction, a whole summary or a line of the
// conversation; everything else is session id, agent, state, the queue's receipts and the permissions.
// 0.5.5 (the panel simplification, question 2 - the owner 30/11: the recommendation): the open chats the bridge does not know are
// the SAME chats ChatGPT's `not_registered` names (overview.js outsideBridge, computed on chatOverview with `discovered`), each with
// the state that computation gives it - so one that waits for the owner in its own window is shown as waiting, never as idle.

import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { permissionModel, PANEL_ID, PANEL_APP } from './permissions.js';
import { chatOverview, queueGroup, queueLine, queueAction, queueSince, outsideBridge } from './overview.js';
import { ALWAYS_ASK_APPS, SPOERG_PR_SESSION, BESKED_APPS, BROWSERE, currentMode, baggrund } from '../policy.js';
import { STATUS_IKON_ID } from '../status.js';
import { clip } from './state.js';
import { L, T } from './i18n.js';
import './i18n-en-overview.js';   // #1199: the English for this file's Danish texts (the Danish text is the key)

const HERE = dirname(fileURLToPath(import.meta.url));
const SETTINGS = 'x-apple.systempreferences:';

/// The two macOS permissions, with the exact path in System Settings (Danish as in overview.js, English as in permissions.js).
const MAC = {
  accessibility: { name: 'Tilgængelighed', path: 'Systemindstillinger › Anonymitet og sikkerhed › Tilgængelighed', pathEn: 'System Settings › Privacy & Security › Accessibility' },
  screenRecording: { name: 'Skærm- og lydoptagelse', path: 'Systemindstillinger › Anonymitet og sikkerhed › Skærm- og lydoptagelse', pathEn: 'System Settings › Privacy & Security › Screen & System Audio Recording' },
};

const hm = (t) => new Date(t).toLocaleTimeString('da-DK', { hour: '2-digit', minute: '2-digit' });
/// review skive 1-3 (småting): the panel's words in Danish (#1199: or English, the default) - the same states and the same fixes as permissions.js (whose English
/// words ChatGPT reads, kept beside them as saysEn/fixEn), never another rule.
function danish(r, st) {
  const path = T(MAC[r.id].path), tcc = st?.permissions || {}, by = st?.permissionsProbe?.byPanel || null, probe = st?.permissionsProbe || null;
  const stale = r.stale && r.measuredAt ? L` (målt kl. ${hm(r.measuredAt)}, ikke tjekket siden - kan have ændret sig)` : '';
  if (r.state === 'on') return { says: L`til - målt i panelets egen Computer MCP-proces${stale}`, fix: '' };
  if (r.state === 'old-build') return {
    says: L`slået til i Systemindstillinger, men for en ældre bygning af panelet (${clip(tcc.granted || '?', 8)}…; kører ${clip(tcc.running || '?', 8)}…) - macOS bruger den ikke`,
    fix: L`${path}: vælg «Computer MCP Remote», tryk −, derefter + og vælg ${PANEL_APP}. Det er ikke nok at slå den fra og til.` };
  if (r.state === 'off') return { says: L`fra - målt i panelets egen Computer MCP-proces${stale}`,
    fix: L`${path}: slå «Computer MCP Remote» til (tilføj den med + fra ${PANEL_APP}, hvis den ikke står der), og test igen.${r.id === 'screenRecording' ? T(' Spørger macOS, om panelet skal lukkes og åbnes igen: vælg «Senere», og tryk «Genstart panelet» her, når det passer (Remote access slås fra som ved Cmd-Q).') : ''}` };
  return { fix: '', says: !probe ? T('ikke målt endnu - gatewayen måler efter start og ved «Test again»')
    : probe.error ? L`ikke målt: ${clip(probe.error, 200)}`
    : L`ikke målt: gatewayen er ikke startet af panelet (dens forælder er ${by?.parent || T('ikke gemt med målingen')}), så en måling ville måle den app, ikke ${PANEL_ID}` };
}

export function macosPart(st, now = Date.now()) {
  const m = permissionModel({ probe: st?.permissionsProbe || null, tcc: st?.permissions || null, terminalUntil: st?.terminalUntil || 0, now });
  const by = st?.permissionsProbe?.byPanel || null;
  return {
    app: PANEL_ID, appPath: PANEL_APP,
    // what macOS attributes Remote's screen and app actions to: the gateway's Computer MCP child -> the gateway -> the panel.
    // `parent` is the gateway's parent as the gateway itself recorded it with the measurement (tools.js startedByPanel()).
    attribution: { app: PANEL_ID, byPanel: by ? by.ok === true : null, gatewayParent: by?.parent || null,
      why: T('macOS giver tilladelsen til den ansvarlige app: ChatGPTs computer_*-handlinger kører i en Computer MCP-proces under gatewayen, og gatewayen er barn af panelet - derfor gælder den Computer MCP Remote (permissions.js).') },
    measuredAt: m.measuredAt,
    rows: m.rows.filter(r => MAC[r.id]).map(r => ({
      id: r.id, name: T(MAC[r.id].name), ok: r.state === 'on' ? true : r.state === 'off' || r.state === 'old-build' ? false : null,
      state: r.state, ...danish(r, st), saysEn: r.says, fixEn: r.fix, app: r.app, appPath: PANEL_APP,
      settingsPath: T(MAC[r.id].path), settingsPathEn: MAC[r.id].pathEn,
      link: typeof r.link === 'string' && r.link.startsWith(SETTINGS) ? r.link : null,
      measuredAt: r.measuredAt, stale: r.stale, stops: r.blocks,
    })),
  };
}

/// index.js's own list of control surfaces no agent may press (IKON_NAVNE, inside the tool gate - not exported). Read from
/// the source so the overview can never drift from it; if the list is not found, it says so instead of guessing.
export function neverApps(src) {
  if (src == null) { try { src = readFileSync(join(HERE, '..', 'index.js'), 'utf8'); } catch { return null; } }
  const m = String(src).match(/const IKON_NAVNE = new Set\(\[([\s\S]*?)\]\)/);
  if (!m) return null;
  const out = [];
  for (const part of m[1].split(',')) {
    const t = part.trim();
    if (t === 'STATUS_IKON_ID') out.push(STATUS_IKON_ID);
    const q = t.match(/^'([^']+)'$/); if (q && q[1].includes('.')) out.push(q[1]);   // bundle ids; the plain names are spellings of them
  }
  return out.length ? out : null;
}

/// The per-app locks (programlaas.js: one agent at a time in each app). Same folder rule as programlaas.js.
export function appLocks(env = process.env, alive = pidAlive) {
  const dir = join(env.CMCP_STATE_DIR || join(homedir(), '.local', 'state', 'computer-mcp'), 'laase');
  let files = []; try { files = readdirSync(dir).filter(f => f.endsWith('.lock')); } catch { return []; }
  return files.map(f => {
    let pid = null; try { pid = Number(readFileSync(join(dir, f), 'utf8').trim()) || null; } catch { /* gone */ }
    return { app: f.slice(0, -5), pid, ownerAlive: pid ? alive(pid) : null };
  });
}
const pidAlive = (pid) => { try { process.kill(Number(pid), 0); return true; } catch (e) { return e.code === 'EPERM'; } };

export function appsPart({ env = process.env, indexSource = null, locks = null } = {}) {
  const mode = currentMode(), bg = baggrund();
  const never = neverApps(indexSource);
  return {
    mode, background: bg,
    rules: [
      { id: 'never', label: T('Aldrig'), apps: never || [], known: !!never,
        why: never ? T('Computer MCPs statusikon og Remote-panelet er kontrolflader: ingen skrivende handling må ramme dem, i nogen tilstand.') : T('listen kunne ikke læses fra index.js - vises ikke'),
        code: 'index.js IKON_NAVNE (værktøjsporten)' },
      { id: 'password-apps', label: bg ? T('Afvist i baggrund') : T('Spørger hver gang'), apps: [...ALWAYS_ASK_APPS],
        why: bg ? T('Adgangskode-programmer: i baggrund afvises enhver skrivende handling - de kan aldrig godkendes fra menulinjen.')
          : T('Adgangskode-programmer: enhver skrivende handling spørger hver gang, også i allow og efter et ja til sessionen.'),
        code: 'policy.js ALWAYS_ASK_APPS + decide()' },
      { id: 'once-per-session', label: T('Spørger én gang pr. session'), apps: [...SPOERG_PR_SESSION],
        why: T('Terminaler og editorer: et tastetryk kan være en kommando, så første skrivende handling i hvert program spørger; et ja gælder resten af sessionen for det program.'),
        code: 'policy.js SPOERG_PR_SESSION + decide()' },
      { id: 'send-asks', label: T('Afsendelse spørger hver gang'), apps: [...BESKED_APPS], browsers: [...BROWSERE],
        why: T('Chat- og mailprogrammer (og browsere, når vinduets titel er webchat eller webmail): en handling, der sender en besked, spørger hver gang - et ja dækker én besked.'),
        code: 'policy.js BESKED_APPS, BROWSERE, WEBCHAT, WEBMAIL + index.js sende-porten' },
    ],
    others: { label: mode === 'allow' ? T('Må styres uden spørgsmål') : mode === 'ask' ? T('Ét ja for hele sessionen') : T('Kun læsning'),
      why: mode === 'allow' ? T('Alle andre programmer: CMCP_MODE=allow - ingen dialog.') : mode === 'ask' ? T('Alle andre programmer: CMCP_MODE=ask - første skrivende handling spørger, et ja gælder sessionen.') : T('CMCP_MODE=readonly: kun læsende værktøjer.'),
      code: 'policy.js currentMode() + decide()' },
    backgroundWhy: env.CMCP_BACKGROUND == null || String(env.CMCP_BACKGROUND).trim() === ''
      ? T('Baggrund er standard: intet tager skærmen, undtagen mens personen har lånt skærmen ud i ikonet (Touch ID) - lånet kan ikke ses herfra.')
      : `CMCP_BACKGROUND=${String(env.CMCP_BACKGROUND).slice(0, 10)}`,
    inUse: locks ?? appLocks(env),
    inUseWhy: T('Én agent ad gangen i hvert program: en låsefil pr. program, mens handlingen kører (programlaas.js).'),
    sessionYes: { known: false, why: T('Et ja til et program for sessionen ligger kun i Computer MCP-processens hukommelse (policy.js) og kan ikke ses herfra.') },
    remote: { why: T('ChatGPTs handlende computer_*-værktøjer kræver desuden en forbindelse godkendt med udførelse (execute).'), code: 'remote/tools.js computerScope() + call()' },
  };
}

const yes = (rule, why, code, how = null) => ({ ok: true, rule, why, code, ...(how ? { how } : {}) });
const no = (rule, why, code) => ({ ok: false, rule, why, code });
const unknown = (rule, why, code) => ({ ok: null, rule, why, code });

/// What ChatGPT may do with one chat. ctx: { up, hold, terminalOn, scopes:Set, postbudAlive, onDemand, offMarker, configInvalid, liveKnown, codexInstalled }.
/// chat: { registered, agent, process ('busy'|'idle'|'none'|'unknown'), mod, pending, transcriptKnown, heldOpen:[pids] }.
/// Every «no» is the refusal the gateway itself gives, in the order it checks: call() (Remote, scope, Terminal) -> bridge_send
/// (registered) -> bridge.js send() (room in the line) -> reportDelivery -> codexDeliver (Codex installed, chat not open).
/// review skive 1-3 #2: a Codex chat that bridge_send would refuse is never «må sende».
export function chatPermissions(c, ctx) {
  const gate = (needs) => {
    // the gateway's own order (remote/tools.js call()): remote on, then the connection's scope, then Terminal access
    if (!ctx.up) return no('remote-off', L`Remote er ikke tændt: ${ctx.hold || T('gatewayen kører ikke')}.`, 'remote/tools.js call(): control.remoteEnabled');
    if (!ctx.scopes.has(needs)) return no(needs === 'read' ? 'no-connection' : 'no-execute-connection',
      needs === 'read' ? T('Ingen godkendt ChatGPT-forbindelse.') : T('Ingen forbindelse er godkendt med udførelse («Godkend med udførelse»).'), 'remote/tools.js call(): auth.scopes');
    return null;
  };
  // SEE: bridge_read / bridge_overview are read tools - no registration needed, only a conversation file
  const see = gate('read') || (c.transcriptKnown === false && c.registered
    ? no('no-conversation', T('Samtalefilen findes ikke - bridge_read har intet at læse.'), 'remote/tools.js bridge_read()')
    : yes('read', T('Læseværktøj (bridge_read, bridge_overview): kræver kun Remote og en forbindelse; ingen registrering.'), 'remote/tools.js bridge_read()'));
  // SEND: bridge_send / bridge_decide approve / task_send - execute + Terminal access + a registered chat + room in its line,
  // and for Codex what codexDeliver checks before anything is handed over
  const terminal = ctx.terminalOn ? null : no('terminal-off', T('Terminal-adgang er slået fra i panelet - en instruktion til en agent er at køre kode.'), 'remote/tools.js call(): own.terminal && !terminalOn()');
  const reg = c.registered ? null : no('not-registered', T('Chatten er ikke registreret i broen (bridge_register).'), 'remote/tools.js bridge_send(): b.session(sid)');
  const full = c.pending >= 5 ? no('line-full', L`${c.pending} instruktioner venter allerede på chatten (højst 5).`, 'bridge.js send()') : null;
  const codex = c.agent !== 'codex' ? null
    : ctx.codexInstalled === false ? no('codex-not-installed', T('Codex er ikke installeret på Mac\'en - broen afviser instruktionen og starter intet.'), "remote/tools.js codexDeliver(): which('codex')")
    : c.heldOpen?.length ? no('codex-open', L`Codex-chatten er åben i et vindue (pid ${c.heldOpen.join(', ')}) - Codex kan ikke få en prompt ind i en åben chat, og broen starter ikke en proces mere ved siden af; instruktionen afvises.`, 'remote/tools.js codexDeliver(): heldOpenBy(rollout)')
    : null;
  const send = gate('execute') || terminal || reg || full || codex
    || yes('send', c.agent === 'codex' ? T('Udførelses-forbindelse, Terminal-adgang til, registreret og lukket Codex-chat - efter ejerens ja til den præcise tekst.')
      : T('Udførelses-forbindelse, Terminal-adgang til og registreret chat - efter ejerens ja til den præcise tekst.'), 'remote/tools.js bridge_send()');
  // WAKE: what starts the chat so an instruction enters (bridge_send -> reportDelivery / postbudWhy / codexDeliver). ChatGPT
  // wakes a chat only by sending to it, so a refused send is a refused wake - with the same rule.
  let wake = send.ok === false ? no(send.rule, send.rule === 'terminal-off' ? T('Terminal-adgang er slået fra - Computer MCP starter intet da (ingen vækning, ingen genåbning).') : send.why, send.code) : null;
  if (!wake && c.agent === 'codex') wake = yes('codex-resume', T('Codex fortsætter samme session (codex exec resume), når chatten ikke er åben.'), 'remote/tools.js codexDeliver()', 'codex exec resume');
  if (!wake && !ctx.liveKnown) wake = unknown('process-list-unknown', T('Claude Codes procesliste kunne ikke læses - kan ikke afgøres.'), 'bridge.js liveClaudeSessions()');
  if (!wake && c.process === 'busy') wake = yes('busy', T('Ikke nødvendigt: chatten arbejder og tager instruktionen, når turen slutter.'), 'remote/tools.js bridge_send()', 'turen slutter');
  if (!wake && c.mod) wake = yes('mod', T('Chattens Computer MCP-modul tager instruktionen (tjekker hvert 2. sekund).'), 'bridge.js modActive()', 'modulet');
  if (!wake && ctx.postbudAlive) wake = yes('postbud', c.process === 'none' ? T('Postbuddet fortsætter den lukkede chat i baggrunden under samme id.') : T('Postbuddet vækker den ledige chat.'), 'remote/tools.js postbudWhy()', 'postbuddet');
  if (!wake && ctx.onDemand && !ctx.offMarker) wake = yes('postbud-on-demand', T('Postbuddet kører ikke, men gatewayen starter det, når der er brug for det (postbud on demand).'), 'gateway.js postbudCheck()', 'postbuddet startes');
  if (!wake) wake = no('nothing-can-start', ctx.offMarker ? T('Intet kan starte chatten nu: intet modul, postbuddet kører ikke og er stoppet af ejeren.')
    : ctx.configInvalid ? T('Intet kan starte chatten nu: indstillingsfilen config.json kan ikke læses, så postbuddet startes ikke.')
    : ctx.onDemand ? T('Intet kan starte chatten nu: intet modul, postbuddet kører ikke.') : T('Intet kan starte chatten nu: intet modul, postbuddet kører ikke, og postbud on demand er slået fra.'), 'remote/tools.js postbudWhy()');
  return { see, send, wake };
}

/// The whole overview. Everything that touches the Mac is passed in, so a test runs it against its own folder and fakes.
/// db: the queue (read-only is enough). live: Claude Code's list or null. st/control: status.json and the decoded control.json.
/// codexInstalled: what codexDeliver's which('codex', jobEnv()) finds (null = not asked). findTx: bridge.js findTranscript - the
/// rollout codexDeliver falls back to when the registration has none.
/// discovered: bridge.js discover()'s list (the conversations ChatGPT's bridge_overview reads for `not_registered`); null = Claude Code's
/// live list only. The chats the bridge does not know are taken from that one computation (outsideBridge), never counted twice.
export function panelOverview({ db, live, st = {}, remote = { hold: null }, config = { postbud: { onDemand: true } }, configInvalid = false, offMarker = false,
  now = Date.now(), mtime, heldOpenBy = () => [], findTx = () => null, codexInstalled = null, env = process.env, indexSource = null, locks = null, discovered = null }) {
  // question 2: ONE chatOverview with the chats outside the bridge added (`discovered`, at least Claude Code's live list) - the
  // registered chats come out of it unchanged (chatOverview adds the others after them), and outsideBridge picks the open ones
  const all = chatOverview({ db, live, now, ...(mtime ? { mtime } : {}), discovered: discovered || [] });
  const ov = { ...all, chats: all.chats.filter(c => c.registered) };
  const sessions = new Map(db.prepare('SELECT * FROM sessions').all().map(s => [s.session_id, s]));
  const scopes = new Set((st.clients || []).flatMap(c => c.scopes || []));
  const terminalUntil = Number(st.terminalUntil) || 0;
  const ctx = { up: remote.hold == null, hold: remote.hold, terminalOn: remote.hold == null && terminalUntil > now, scopes,
    postbudAlive: ov.postbud.working, onDemand: config?.postbud?.onDemand !== false, offMarker: !!offMarker, configInvalid, liveKnown: ov.liveKnown, codexInstalled };
  const modAt = (s) => !!(s?.mod_at && now - s.mod_at < 90_000);   // bridge.js modActive()
  // «Chats og kø» (QueueLogic.swift groups the rows; overview.js queueGroup is the voice's half): chatOverview's own facts - the
  // approval, the current delivery with its receipts (the times bridge_delivery shows: queued, delivered, started, completed,
  // blocked), since when it waits - and ONE line (queueLine: the notification's rule). Never the instruction, never a summary.
  const receipts = (id) => {
    let d = null; try { d = id ? db.prepare('SELECT * FROM deliveries WHERE id = ?').get(id) : null; } catch { /* an older queue */ }
    return { queued: d?.created_at || null, delivered: d?.delivered_at || null, started: d?.started_at || null, completed: d?.completed_at || null, blocked: d?.blocked_at || d?.failed_at || null };
  };
  const queueFacts = (c) => ({ approval: c.approval ? { id: c.approval.id, risk: c.approval.risk, expires: c.approval.expires, at: c.approval.at || null } : null,
    task: c.task ? { delivery: c.task.delivery, state: c.task.state, since: c.task.since || null, at: receipts(c.task.delivery) } : null,
    since: queueSince(c), process: c.observed.process, conversationAt: c.observed.conversationAt || null,
    line: queueLine(c), action: queueGroup(c) === 'waiting' ? queueAction(c) : '', next: c.next, owner: c.owner });
  const list = ov.chats.map(c => {
    const s = sessions.get(c.session);
    // review skive 1-3 #2: the rollout codexDeliver itself checks - the registration's, else the one findTranscript finds
    const heldOpen = c.agent === 'codex' ? heldOpenBy(s?.transcript || findTx('codex', c.session)) : [];
    const facts = { registered: true, agent: c.agent, process: c.observed.process, mod: modAt(s), pending: c.pending.count,
      transcriptKnown: c.observed.conversationAt != null, heldOpen };
    // aktiv/inaktiv: Claude Code's process list for a Claude chat; for Codex the window that holds its rollout open (the
    // same measurement as «åben i et vindue», so the two can never disagree)
    const proc = c.agent === 'codex' ? (heldOpen.length ? 'open' : 'none') : c.observed.process;
    return { chat: c.chat, session: c.session, agent: c.agent, registered: true,
      active: proc === 'unknown' ? null : proc !== 'none', process: proc,
      // review r1 lav 2: an open Codex chat is not «INAKTIV» (overview.js reads only Claude's process list) - same measurement as «aktiv · proces åben»
      state: c.state, stateLabel: proc === 'open' ? T('ÅBEN I ET VINDUE (Codex)') : c.stateLabel, pending: c.pending.count, may: chatPermissions(facts, ctx),
      queue: queueFacts(c) };
  });
  // open Claude Code chats that are NOT registered - never the postbud's own background sessions (postbud.js postbudOwnSession:
  // those the queue owns, and by name). 0.5.5 question 2: exactly outsideBridge's `chats` - the ONE rule ChatGPT's `not_registered`
  // uses - in its order, each with the state chatOverview gives it (`outside`): a chat that waits for the owner in its own window
  // (Claude Code's «waiting») or hangs is `waits`, with ONE line, as the queue's rows (queueLine).
  const outside = outsideBridge(all, () => true, { db, live });
  const byId = new Map((live || []).map(x => [x?.sessionId, x]));
  for (const c of outside.chats) {
    const x = byId.get(c.session) || {};
    const proc = x.status === 'busy' ? 'busy' : 'idle';
    const waits = queueGroup(c) === 'waiting';
    list.push({ chat: clip(String(x.name || '').trim(), 60) || clip(c.session, 8), session: c.session, agent: 'claude', registered: false,
      active: true, process: proc, state: null, stateLabel: T('IKKE REGISTRERET'), pending: 0,
      may: chatPermissions({ registered: false, agent: 'claude', process: proc, mod: false, pending: 0, transcriptKnown: null, heldOpen: [] }, ctx),
      outside: { state: c.state, label: c.stateLabel, waits, owner: c.owner, line: queueLine(c), action: waits ? queueAction(c) : '', since: queueSince(c) } });
  }
  return {
    v: 1, at: now,
    macos: macosPart(st, now),
    apps: appsPart({ env, indexSource, locks }),
    chats: {
      remote: { up: ctx.up, hold: remote.hold || null },
      terminal: { on: ctx.terminalOn, until: ctx.terminalOn ? terminalUntil : null },
      connections: (st.clients || []).map(c => ({ name: clip(c.name || '', 60), scopes: c.scopes || [] })),
      postbud: { working: ctx.postbudAlive, onDemand: ctx.onDemand, stoppedByOwner: ctx.offMarker },
      liveKnown: ov.liveKnown,
      // question 2: how many open chats stand outside the bridge, and how many of them wait for the owner (ChatGPT's not_registered
      // `open` and `waiting_for_owner`); known false when Claude Code's list could not be read
      outside: { known: outside.known, open: outside.open, waiting: outside.waiting_for_owner },
      activeRule: T('aktiv = Claude Code lister en proces for chatten (arbejder eller ledig); inaktiv = ingen proces; ukendt = proceslisten kunne ikke læses'),
      list,
    },
  };
}

/// The real inputs on this Mac, for `cli.js overview --json`. Opens the queue READ-ONLY; asks no network.
export async function collectOverview({ dir, readJSON, remoteState, loadConfig }) {
  const { DatabaseSync } = await import('node:sqlite');
  const { liveClaudeSessions, heldOpenBy, findTranscript, discover } = await import('./bridge.js');
  const { DISCOVER_LIMIT } = await import('./overview.js');
  const { which, jobEnv } = await import('./tools.js');   // codexDeliver's own lookup
  const st = readJSON(join(dir, 'status.json')) || {};
  const dbPath = join(dir, 'bridge.sqlite');
  const live = liveClaudeSessions({ fresh: true });
  // K58: a config.json that cannot be read: the overview is still shown, and what would need the postbud says why it cannot start
  let config = { postbud: { onDemand: false } }, configInvalid = false;
  try { config = loadConfig(); } catch { configInvalid = true; }
  const base = { live, st, remote: remoteState(dir, { network: false }), config, configInvalid, offMarker: existsSync(join(dir, 'postbud-off')), heldOpenBy,
    findTx: findTranscript, codexInstalled: !!which('codex', jobEnv()),
    // question 2: the same conversations ChatGPT's bridge_overview reads for `not_registered` (a failed read: the live list only)
    discovered: (() => { try { return discover({ limit: DISCOVER_LIMIT }); } catch { return []; } })() };
  if (!existsSync(dbPath)) {
    // no queue yet: nothing is registered (an empty in-memory queue with the tables chatOverview reads; nothing is created on disk)
    const db = new DatabaseSync(':memory:');
    db.exec("CREATE TABLE sessions (session_id TEXT, label TEXT, agent TEXT, transcript TEXT, registered_at INTEGER, last_seen INTEGER); CREATE TABLE deliveries (id INTEGER, session_id TEXT, status TEXT, created_at INTEGER, instruction TEXT); CREATE TABLE items (id INTEGER, session_id TEXT, kind TEXT, summary TEXT, body TEXT, status TEXT, created_at INTEGER); CREATE TABLE orchestration (k TEXT, at INTEGER); CREATE TABLE owned_background (session_id TEXT, record TEXT)");
    try { return panelOverview({ db, ...base }); } finally { db.close(); }
  }
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try { return panelOverview({ db, ...base }); } finally { db.close(); }
}
