// Loaded with --require into the gateway that test/remote-healthz-stor-koe.mjs runs. It counts what builds an ICU date formatter -
// the cost the 8/12 sample of the frozen gateway showed under its row loops (1 957 of 2 069 main-thread samples in Array.map, mostly
// Intl.DateTimeFormat construction): every call of Date#toLocaleTimeString / toLocaleString / toLocaleDateString, and every
// Intl.DateTimeFormat constructed by name. The counts go to the file named by CMCP_STOR_KOE_FMT_FILE every 500 ms and at exit; the test
// reads them at the start and at the end of its window, so a per-row formatter that comes back shows as thousands, not as a timing.
'use strict';
const fs = require('node:fs');
const file = process.env.CMCP_STOR_KOE_FMT_FILE;
if (file) {
  const c = { toLocaleTimeString: 0, toLocaleString: 0, toLocaleDateString: 0, intl: 0 };
  for (const m of ['toLocaleTimeString', 'toLocaleString', 'toLocaleDateString']) {
    const orig = Date.prototype[m];
    Date.prototype[m] = function (...args) { c[m]++; return orig.apply(this, args); };
  }
  const Orig = Intl.DateTimeFormat;
  Intl.DateTimeFormat = new Proxy(Orig, {
    construct(target, args, nt) { c.intl++; return Reflect.construct(target, args, nt); },
    apply(target, self, args) { c.intl++; return Reflect.apply(target, self, args); },
  });
  // written to a side file and renamed over the real one: the test reads the counts while the gateway is running, and a plain writeFileSync
  // truncates first - a read in that moment sees an empty file (9/12: «the counter file was not written» in a quiet window, the same check green at load 41)
  const tmp = file + '.tmp';
  const flush = () => { try { fs.writeFileSync(tmp, JSON.stringify(c)); fs.renameSync(tmp, file); } catch { /* the next flush */ } };
  flush();   // the file exists from the first moment, not 500 ms after the start - the test reads its start value as soon as /healthz answers
  setInterval(flush, 500).unref();
  process.on('exit', flush);
}
