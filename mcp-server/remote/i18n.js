// Computer MCP Remote - the language of what a person reads (#1199, 24/11-2026): English by default, Danish as a choice.
// The Danish text is the key, so the code still reads as it did: L`chatten venter på dig i sit vindue: ${what}` gives the
// English «the chat is waiting for you in its window: {}» unless the language is Danish. A text with no English yet is
// shown in Danish rather than lost (and `missing()` names it, so a test can require every key to have one).
// Language: CMCP_LANGUAGE (tests and the panel's child processes), else config.json `language`, else English.
// A leaf module: config.json is read here directly, not through state.js - state.js pulls in node:sqlite, and the push gate
// (skubport.js, a git credential helper) must not print sqlite's ExperimentalWarning on every git fetch, nor fail to load on a
// node without node:sqlite. The folder is state.js's own rule (CMCP_REMOTE_DIR, else ~/.local/state/computer-mcp/remote).
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';

const configFile = () => join(process.env.CMCP_REMOTE_DIR || join(homedir(), '.local', 'state', 'computer-mcp', 'remote'), 'config.json');

const EN = new Map();
const seenMissing = new Set();

/// Register English for Danish keys: { 'dansk {} tekst': 'English {} text' }. `{}` marks a value, in the same order.
export function english(table) { for (const [da, en] of Object.entries(table)) EN.set(da, en); }

export function language() {
  const env = String(process.env.CMCP_LANGUAGE || '').trim().toLowerCase();
  if (env === 'da' || env === 'en') return env;
  return fromConfig();
}

// config.json is read again only when its path or modification time changed (L() runs hundreds of times per overview)
let cached = { file: null, mtime: -1, lang: 'en' };
function fromConfig() {
  const file = configFile();
  let mtime; try { mtime = statSync(file).mtimeMs; } catch { cached = { file, mtime: -1, lang: 'en' }; return 'en'; }
  if (cached.file === file && cached.mtime === mtime) return cached.lang;
  let lang = 'en'; try { lang = JSON.parse(readFileSync(file, 'utf8'))?.language === 'da' ? 'da' : 'en'; } catch { lang = 'en'; }
  cached = { file, mtime, lang }; return lang;
}

/// The tagged template: L`… ${x} …`. Values are inserted as they are (never translated: they are names, numbers, times).
export function L(strings, ...vals) {
  const key = strings.join('{}');
  let tpl = key;
  if (language() === 'en') {
    if (EN.has(key)) tpl = EN.get(key);
    else seenMissing.add(key);
  }
  let i = 0;
  return tpl.replace(/\{\}/g, () => (i < vals.length ? String(vals[i++]) : '{}'));
}

/// A plain Danish string, no values: T('kører') - the same lookup.
export const T = (da) => L([da]);

/// Keys used in English without an English text (for tests: an untranslated text is a red check, not a silent Danish line).
export const missing = () => [...seenMissing];
export const hasEnglish = (da) => EN.has(da);
