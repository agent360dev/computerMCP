// Computer MCP Remote - small helpers for work that must not hold the gateway's one thread (8/12-2026).
//
// Measured on the live Remote 8/12: the gateway ran for 23 hours but did not answer /healthz or its own heartbeat, because its timers
// (the chat overview every 10 s, the lifecycle sweep every 15 s, the board every 60 s) read the SQLite queue in ONE synchronous run
// each, and node:sqlite cannot be interrupted. A request is only parsed in the event loop's poll phase, and that phase does not run
// while a timer callback executes. The cure is to cut each long run into steps and let the event loop go round between them:
//   a job is written ONCE, as a generator that yields between its steps (one chat, one delivery);
//   drain(gen)   runs it to the end at once - the answer for a caller that needs it now (a tool's answer, the CLI, a test);
//   sliced(gen)  runs the SAME generator, but hands the thread back (setImmediate) whenever a step has used its time budget;
//   singleFlight(fn) lets a timer's next round find the previous one still running and skip, never start a second beside it.
// One code path: the answers of drain() and sliced() are the same rows in the same order (test/remote-healthz-stor-koe.mjs).
// A single SQLite statement still cannot be cut - that is what the indexes are for (bridge.js).

/// Returned by a singleFlight function that found its previous run still going.
export const SKIPPED = Symbol('skipped');

/// Runs a generator to its end, synchronously, and returns what it returns.
export function drain(gen) {
  let r = gen.next();
  while (!r.done) r = gen.next();
  return r.value;
}

/// The event loop's next turn (after the I/O poll): a pending /healthz request is answered before the next step runs.
export const nextTurn = () => new Promise(resolve => setImmediate(resolve));

/// Runs a generator to its end, giving the thread back after any step that brought the run over `budgetMs`.
///   onSlice(ms)   called with the length of each uninterrupted stretch (the instrument's «longest block»)
///   stop()        checked after every hand-back: true ends the run there (the generator is closed, the result is undefined)
///   around(step)  runs every step through it - `step()` is one gen.next() - e.g. with a short database wait (Bridge#quick)
///   turn()        how the thread is given back (a test can count it)
export async function sliced(gen, { budgetMs = 20, onSlice = null, stop = null, around = null, turn = nextTurn } = {}) {
  let start = performance.now();
  for (;;) {
    const r = around ? around(() => gen.next()) : gen.next();
    if (r.done) { if (onSlice) onSlice(performance.now() - start); return r.value; }
    const used = performance.now() - start;
    if (used >= budgetMs) {
      if (onSlice) onSlice(used);
      await turn();
      if (stop && stop()) { gen.return(); return undefined; }
      start = performance.now();
    }
  }
}

/// A timer's job that never overlaps itself: while a run is going, the next call returns SKIPPED and starts nothing.
export function singleFlight(fn) {
  let busy = false;
  const run = async (...args) => {
    if (busy) return SKIPPED;
    busy = true;
    try { return await fn(...args); } finally { busy = false; }
  };
  run.busy = () => busy;
  return run;
}

// ---------- the clock texts of per-row work ----------
// `new Date(t).toLocaleTimeString('en-GB', {...})` builds a new ICU formatter on every call. waitingDeliveries and the sweep did that
// once per pending delivery, in every round, and the garbage collector's cleanup of those formatters showed as 246 of 1 677
// main-thread samples in the 6/12 measurement. One formatter per (zone, language, shape) gives the same text: toLocaleTimeString IS
// Intl.DateTimeFormat with these options (ECMA-402: with hour or minute given, no defaults are added; with none, hour, minute and
// second «numeric»). The zone is part of the key, because a test (or a Mac) may change TZ while the process runs.
const formats = new Map();
// the option sets the gateway's texts use (each is what the toLocale*String call it replaces passed - or, for hms, what it defaulted to)
const SHAPES = {
  hm: { hour: '2-digit', minute: '2-digit' },
  hms: { hour: 'numeric', minute: 'numeric', second: 'numeric' },
  hms2: { hour: '2-digit', minute: '2-digit', second: '2-digit' },
  dmhm: { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' },
  dmshort: { day: 'numeric', month: 'short' },
};
export const FORMATTERS_BUILT = { n: 0 };   // how many Intl.DateTimeFormat this module has built (the proving test reads it)
function formatter(locale, shape) {
  const key = `${process.env.TZ ?? ''}\u0000${locale}\u0000${shape}`;
  let f = formats.get(key);
  if (!f) {
    f = new Intl.DateTimeFormat(locale, SHAPES[shape]);
    FORMATTERS_BUILT.n++;
    formats.set(key, f);
  }
  return f;
}
// an invalid time stays «Invalid Date» (toLocaleTimeString's answer) - Intl's format() would throw
const clock = (t, locale, shape) => { const d = new Date(t); return Number.isNaN(d.getTime()) ? 'Invalid Date' : formatter(locale, shape).format(d); };
/// = new Date(t).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })
export const hmText = (t, locale = 'en-GB') => clock(t, locale, 'hm');
/// = new Date(t).toLocaleTimeString(locale)
export const hmsText = (t, locale = 'en-GB') => clock(t, locale, 'hms');
/// = new Date(t).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit', second: '2-digit' })
export const hms2Text = (t, locale = 'en-GB') => clock(t, locale, 'hms2');
/// = new Date(t).toLocaleString(locale, { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' })
export const dmHmText = (t, locale = 'da-DK') => clock(t, locale, 'dmhm');
/// = new Date(t).toLocaleDateString(locale, { day: 'numeric', month: 'short' })
export const dmShortText = (t, locale = 'en-GB') => clock(t, locale, 'dmshort');
