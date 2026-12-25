// Er skaermen laast? (23/12-2026) Skaermproeverne blev roede som produktfejl, naar skaermen var laast. Saa maaler de intet:
// de siger UMÅLT med grunden og slutter med 75 - aldrig groen, aldrig roed. Kan det ikke laeses, er det ogsaa umaalt.
// Kun laesning (ioreg). Intet her laaser op eller roerer skaermen.
import { spawnSync } from 'node:child_process';

const laesIoreg = () => spawnSync('ioreg', ['-n', 'Root', '-d1'], { encoding: 'utf8', timeout: 60_000, maxBuffer: 16 * 1024 * 1024 });

/** 'laast' | 'ulaast' | 'ukendt'. `laes` kan saettes ind af proeven. */
export function skaermLaas(laes = laesIoreg) {
  let r;
  try { r = laes(); } catch { return 'ukendt'; }
  if (!r || r.error || r.status !== 0) return 'ukendt';
  const m = /"IOConsoleLocked"\s*=\s*(Yes|No)\b/.exec(String(r.stdout));
  return m ? (m[1] === 'Yes' ? 'laast' : 'ulaast') : 'ukendt';
}

/** Kaldes foerst i hver skaermproeve. Kun en ulaast skaerm gaar videre. */
export function kraevUlaastSkaerm({ laes = laesIoreg, log = console.log, stop = kode => process.exit(kode) } = {}) {
  const laas = skaermLaas(laes);
  if (laas === 'ulaast') return;
  log(`UMÅLT: ${laas === 'laast' ? 'skaermen er laast' : 'det kunne ikke laeses, om skaermen er laast'} (ioreg IOConsoleLocked) - skaermproeven er ikke koert.`);
  stop(75);
}
