// Et hint, en gang pr. maskine, kun paa stderr.
//
// stdout er MCP-kanalens JSON-RPC. En linje paa stdout er en oedelagt besked,
// saa hintet maa aldrig lande der - heller ikke via console.log. Det er ikke
// telemetri: intet netvaerkskald, ingen identitet,
// kun en lokal markoerfil saa naeste start tier.
//
// Slaas fra med COMPUTER_MCP_NO_HINTS=1, og naar process.env.CI er sat.
import { mkdirSync, writeFileSync } from 'fs';
import { join } from 'path';
import { homedir, platform } from 'os';

export const STJERNE_LINJE = '⭐ Computer MCP is free & open source. If it helps you, a star means a lot: https://github.com/agent360dev/computerMCP';
const MARKOER = '.star-hint';

/// Mappen markoeren ligger i.
/// macOS: ~/Library/Application Support/agent360/computer-mcp
/// Ellers: $XDG_CONFIG_HOME naar den er absolut, ellers ~/.config/agent360/computer-mcp
export function configMappe(env, plat, home) {
  if (plat === 'darwin') return join(home, 'Library', 'Application Support', 'agent360', 'computer-mcp');
  const xdg = env && env.XDG_CONFIG_HOME;
  const base = (typeof xdg === 'string' && xdg.startsWith('/')) ? xdg : join(home, '.config');
  return join(base, 'agent360', 'computer-mcp');
}

/// Skriver hintet én gang. Returnerer true kun naar linjen blev skrevet.
/// Kaster aldrig: en hint-fejl maa ikke vaelte serverens opstart.
export function visStjerne({
  env = process.env,
  plat = platform(),
  home = null,
  stderr = process.stderr,
  mkdir = mkdirSync,
  skriv = writeFileSync,
} = {}) {
  try {
    if (env.COMPUTER_MCP_NO_HINTS === '1' || env.CI) return false;
    const h = home || homedir();
    const mappe = configMappe(env, plat, h);
    mkdir(mappe, { recursive: true, mode: 0o700 });
    // wx: to servere der starter samtidig skriver ikke begge. Den der taber,
    // faar EEXIST og tier - ogsaa en der allerede har vist hintet.
    skriv(join(mappe, MARKOER), '1\n', { flag: 'wx', mode: 0o600 });
    stderr.write(STJERNE_LINJE + '\n');
    return true;
  } catch {
    return false;
  }
}
