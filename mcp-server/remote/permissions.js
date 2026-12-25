// Computer MCP Remote - which macOS permissions Computer MCP needs, and their MEASURED state (#207, 8/11-2026).
//
// macOS decides per app (the "responsible process"): ChatGPT's computer_* tools run in a Computer MCP child of the gateway,
// the gateway is a child of the panel, so macOS asks about the PANEL - dk.agent360.computer-mcp.remote (measured 8/11 in
// tccd's log: "subject dk.agent360.computer-mcp.remote and service kTCCServiceAccessibility / ScreenCapture").
// Measured, never assumed:
//   - probe: computer_permissions asked through the gateway's own Computer MCP child - the very process that does the work.
//     Any other process (the CLI, a browser, Claude Code) would measure ITSELF, so outside the gateway the last probe the
//     gateway wrote in status.json is shown, with its time - never a fresh guess from the wrong process.
//   - tcc: tccd's log says when a switch was given to an OLDER build of the panel (ad-hoc signing: every build is a new
//     cdhash, so the switch looks green in System Settings and does not apply).
// No probe = "unknown", never green. Nothing here changes a setting; the links only open the right page in System Settings.

import { terminalEnd } from './state.js';   // 25/11: the date when Terminal access ends on a later day
import { T } from './i18n.js';   // the panel's own names for its page and buttons, in the language the panel shows (#1199)
import './i18n-en-bro.js';

export const PANEL_ID = 'dk.agent360.computer-mcp.remote';
// The panel lives in Programmer (REMOTE.md; deploy-local.sh puts it there): one copy, the one that runs, the one System Settings lists.
export const PANEL_APP = '/Applications/Computer MCP Remote.app';
const PANE = 'x-apple.systempreferences:com.apple.preference.security?';

/// What each permission is for, who must have it, and what stops without it. Taken from the code (8/11): the helper's
/// AX calls and its screen capture; Automation/Apple Events are NOT used by Remote (osascript only shows its own dialog or a
/// notification, `open` is LaunchServices) - so it is listed as not needed, not as a switch to turn on.
export const PERMISSIONS = [
  { id: 'accessibility', name: 'Accessibility (Tilgængelighed)', tcc: 'Accessibility', link: `${PANE}Privacy_Accessibility`,
    blocks: ['computer_find', 'computer_press', 'computer_set_value', 'computer_click', 'computer_type', 'computer_key', 'computer_scroll',
      'computer_windows', 'computer_menus', 'computer_menu', 'computer_inspect', 'computer_focused', 'computer_wait_for'] },
  { id: 'screenRecording', name: 'Screen & System Audio Recording (Skærm- og lydoptagelse)', tcc: 'ScreenCapture', link: `${PANE}Privacy_ScreenCapture`,
    blocks: ['computer_screenshot', 'computer_record'] },
];

/// A probe through the gateway's Computer MCP child: { accessibility, screenRecording, at } or { error, at }.
export async function probePermissions(computer, now = Date.now) {
  try {
    const r = await computer.call('computer_permissions', {});
    const t = (r?.content || []).find(c => c.type === 'text')?.text || '';
    const j = JSON.parse(t.slice(t.indexOf('{')));
    if (typeof j.accessibility !== 'boolean' || typeof j.screenRecording !== 'boolean') return { error: 'computer_permissions gave no yes/no', at: now() };
    const at = now();
    return { accessibility: j.accessibility, screenRecording: j.screenRecording, macos: j.macos || null, at, ats: { accessibility: at, screenRecording: at } };
  } catch (e) { return { error: String(e?.message || e).slice(0, 200), at: now() }; }
}

/// The model: one row per permission + Terminal access. probe/tcc as stored by the gateway; terminal from the panel's switch.
/// byPanel: { ok, parent } - was the gateway started by the panel? Only then does a probe measure the PANEL (macOS asks about
/// the responsible app: run from a Terminal, the same probe would measure Terminal - review of dc5127d #3). Not by the panel
/// -> the probe is not used ("unknown"); tccd's lines name the panel itself and still count.
export const STALE_MS = 15 * 60_000;
const hm = (t) => new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
/// byPanel travels WITH the probe (recorded when it was taken), so every reader - also the Mac's own page - judges it the
/// same way; a probe without it is not trusted (delta review of db42851 #1).
export function permissionModel({ probe = null, tcc = null, terminalUntil = 0, running = null, byPanel = undefined, now = Date.now() } = {}) {
  byPanel = byPanel ?? probe?.byPanel ?? { ok: false, parent: 'not recorded with the measurement' };
  const old = new Set(tcc?.mismatch ? tcc.services || [] : []);
  const usable = probe && !probe.error && byPanel?.ok !== false;
  const times = [];
  const rows = PERMISSIONS.map((p) => {
    const measured = usable ? probe[p.id] : undefined;
    const at = typeof measured === 'boolean' ? (probe.ats?.[p.id] ?? probe.at ?? null) : null;
    if (at) times.push(at);
    const stale = at && now - at > STALE_MS ? ` (measured ${hm(at)}, not checked since - may have changed)` : '';
    let state, says, fix = '';
    if (measured === true) { state = 'on'; says = `on - measured in the panel's own Computer MCP process${stale}`; }
    // tccd's own refusal line is macOS' measurement too: with no probe (yet) it still proves "given to an older build"
    else if (measured !== true && old.has(p.tcc)) {
      state = 'old-build'; says = `on in System Settings, but for an older build of the panel (${(tcc.granted || '?').slice(0, 8)}…; running ${(tcc.running || running || '?').slice(0, 8)}…) - macOS does not apply it`;
      fix = `Privacy & Security › ${p.name.split(' (')[0]}: select "Computer MCP Remote", press −, then + and choose ${PANEL_APP}. Switching it off and on is not enough. (In the panel\'s «${T('Tilladelser')}», «${T('Ret')}» does this for the person.)`;
    } else if (measured === false) {
      state = 'off'; says = `off - measured in the panel's own Computer MCP process${stale}`;
      fix = `Privacy & Security › ${p.name.split(' (')[0]}: switch on "Computer MCP Remote" (add it with + from ${PANEL_APP} if it is not listed), then Test again (or «${T('Giv adgang')}» in the panel\'s «${T('Tilladelser')}»).${p.id === 'screenRecording' ? ` If macOS asks to quit and reopen: choose Later and say so - the person restarts the panel with «${T('Genstart panelet')}» in its «${T('Tilladelser')}» when it suits them (that switches remote access off, as Cmd-Q does).` : ''}`;
    } else {
      state = 'unknown';
      says = byPanel?.ok === false ? `not measured: the gateway was not started by the panel (its parent is ${byPanel.parent || 'unknown'}), so a probe would measure that app, not ${PANEL_ID}`
        : probe?.error ? `not measured: ${probe.error}` : 'not measured yet - the gateway measures it after start and on Test again';
    }
    return { id: p.id, name: p.name, state, says, app: PANEL_ID, link: p.link, blocks: state === 'on' ? [] : p.blocks, fix, measuredAt: at, stale: !!stale };
  });
  const tOn = terminalUntil > now;
  rows.push({ id: 'terminal', name: 'Terminal access (panel switch, Touch ID)', state: tOn ? 'on' : 'off', app: PANEL_ID, link: null,
    says: tOn ? `on until ${terminalEnd(terminalUntil, now) ?? 'you switch it off'}` : 'off',
    blocks: tOn ? [] : ['terminal_run', 'claude_code_run', 'codex_run', 'bridge_start'], fix: tOn ? '' : 'Switch it on in the panel (Touch ID), for a period or until you switch it off.' });
  rows.push({ id: 'automation', name: 'Automation / Apple Events', state: 'not-used', app: PANEL_ID, link: null, blocks: [], fix: '',
    says: 'not used by Computer MCP Remote - nothing to switch on' });
  return { at: now, measuredAt: times.length ? Math.min(...times) : null, tccAt: tcc?.mismatch ? tcc.at || null : null, rows, ready: rows.every(r => r.state === 'on' || r.state === 'not-used' || r.id === 'terminal') };
}

const MARK = { on: '✓', 'old-build': '✗', off: '✗', unknown: '?', 'not-used': '–' };
export function formatPermissions(m) {
  const when = [m.measuredAt ? `oldest probe ${new Date(m.measuredAt).toLocaleTimeString('en-GB')}${m.at - m.measuredAt > STALE_MS ? ' - STALE, call with retest=true' : ''}` : 'no probe yet', m.tccAt ? `macOS log ${m.tccAt}` : ''].filter(Boolean).join(' · ');
  return [`macOS permissions for ${PANEL_ID} (${when}):`, ...m.rows.map(r =>
    `${MARK[r.state]} ${r.name}: ${r.says}${r.blocks.length ? `\n    stops: ${r.blocks.join(', ')}` : ''}${r.fix ? `\n    → ${r.fix}` : ''}${r.link && r.state !== 'on' ? `\n    open: ${r.link}` : ''}`)].join('\n');
}
