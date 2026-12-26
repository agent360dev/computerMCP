// Hjaelpefilen test/skaerm-laas.mjs med en indsproejtet laesning - ingen rigtig skaerm laeses eller roeres.
// Og: hver skaermproeve kalder den.
import { readFileSync } from 'node:fs';
import { skaermLaas, kraevUlaastSkaerm } from './skaerm-laas.mjs';

const fails = [];
const check = (l, c, d = '') => { console.log(`${c ? 'OK  ' : 'DUMP'} ${l}${d ? ' - ' + d : ''}`); if (!c) fails.push(l); };
const svar = v => () => ({ status: 0, stdout: `  | "IOConsoleLocked" = ${v}\n` });
const proev = laes => { const ud = []; let kode = null; kraevUlaastSkaerm({ laes, log: t => ud.push(t), stop: k => { kode = k; } }); return { kode, ud: ud.join('\n') }; };

const laast = proev(svar('Yes'));
check('L1 laast skaerm: UMÅLT med grunden, exit 75', skaermLaas(svar('Yes')) === 'laast' && laast.kode === 75 && /^UMÅLT: skaermen er laast/.test(laast.ud), laast.ud);
const aaben = proev(svar('No'));
check('L2 ulaast skaerm: proeven gaar videre uden en linje', skaermLaas(svar('No')) === 'ulaast' && aaben.kode === null && aaben.ud === '', aaben.ud);
for (const [navn, laes] of [['intet felt', () => ({ status: 0, stdout: 'noget andet' })], ['exit 1', () => ({ status: 1, stdout: '"IOConsoleLocked" = No' })],
  ['frist', () => ({ error: new Error('ETIMEDOUT'), status: null, stdout: '' })], ['kaster', () => { throw new Error('ingen ioreg'); }]]) {
  const r = proev(laes);
  check(`L3 ukendt (${navn}): behandles som umaalt`, skaermLaas(laes) === 'ukendt' && r.kode === 75 && /^UMÅLT: det kunne ikke laeses/.test(r.ud), r.ud);
}
const SKAERM = ['stille-vej', 'vaelger', 'skriv-ankommer', 'baggrund-mus', 'billede-placering', 'web-bagved', 'menu-vagt', 'genaabn',
  'brugsscenarier', 'baggrund-stille', 'e2e-forloeb', 'samtidige-agenter', 'larmende-veje'];
const uden = SKAERM.filter(n => {
  const linjer = readFileSync(new URL(`./${n}.mjs`, import.meta.url), 'utf8').split('\n');
  const kald = linjer.indexOf('kraevUlaastSkaerm();');
  // foer kaldet maa der kun staa kommentarer, tomme linjer og import
  return kald < 0 || linjer.slice(0, kald).some(l => !/^(\s*$|\s*\/\/|import\s)/.test(l));
});
check(`L4 alle ${SKAERM.length} skaermproever kalder kraevUlaastSkaerm() foer alt andet`, uden.length === 0, uden.join(', '));
console.log(fails.length ? `DUMPET: ${fails.length} tjek` : 'Alle tjek bestået.');
process.exit(fails.length ? 1 : 0);
