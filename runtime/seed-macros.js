// runtime/seed-macros.js
//
// T8.M — Seed-hydration macros. Resolves {{...}} template tokens in seed
// string values so date-anchored demo records always read as "today"
// regardless of when the demo is loaded. Called from index.html's boot
// loader between fetching seed.json and passing it to org.init.
//
// Token DSL
// ─────────
//   {{today}}         — midnight today, ISO datetime with local TZ
//   {{today+Nd}}      — N days from today at midnight
//   {{today-Nd}}      — N days ago at midnight
//   {{today+11h}}     — 11:00 today
//   {{today+11h30m}}  — 11:30 today
//   {{today+1d+9h}}   — tomorrow at 9am
//   {{now}}           — current ISO datetime
//   {{date}}          — today as YYYY-MM-DD (for Date fields)
//   {{date+Nd}}       — N days from today as YYYY-MM-DD
//
// Composite offsets chain with explicit signs (+/-) and tight unit chunks:
//   today+1d+11h30m  ✓
//   today-7d         ✓
//   today+11h30m     ✓     (interpreted as +11h +30m, same operand)
//   today+11h+30m    ✓     (two separate operands; same result)
//
// Behavior on unrecognized tokens
// ───────────────────────────────
//   The original {{...}} string is returned UNCHANGED with a console
//   warning. Never silently corrupts seed data. If a future seed author
//   typos {{toady}} or {{today+xyz}}, the value passes through.
//
// Composability: a string can contain multiple macros mixed with literal
// text, e.g. "Demo run on {{date}}" → "Demo run on 2026-05-13".

const TOKEN_RE = /^\s*(today|now|date)\s*((?:[+-]\s*(?:\d+\s*[dhm])+)*)\s*$/;
const OPERAND_RE = /([+-])\s*((?:\d+\s*[dhm])+)/g;
const CHUNK_RE = /(\d+)\s*([dhm])/g;

function pad(n, w = 2) {
  return String(n).padStart(w, '0');
}

// Format a Date as ISO datetime with local TZ offset, e.g.
// "2026-05-13T11:00:00-07:00". Avoids the UTC default of toISOString().
function isoWithLocalTZ(date) {
  const Y = date.getFullYear();
  const M = pad(date.getMonth() + 1);
  const D = pad(date.getDate());
  const h = pad(date.getHours());
  const m = pad(date.getMinutes());
  const s = pad(date.getSeconds());
  const tzMinutes = -date.getTimezoneOffset();
  const sign = tzMinutes >= 0 ? '+' : '-';
  const tzH = pad(Math.floor(Math.abs(tzMinutes) / 60));
  const tzM = pad(Math.abs(tzMinutes) % 60);
  return `${Y}-${M}-${D}T${h}:${m}:${s}${sign}${tzH}:${tzM}`;
}

function dateOnly(date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

// Parse a single token body (the text between {{ and }}).
// Returns { base, days, hours, minutes } or null if the token shape isn't
// recognized. base ∈ {'today', 'now', 'date'}; offsets default to 0.
function parseToken(body) {
  const m = TOKEN_RE.exec(body);
  if (!m) return null;
  const base = m[1];
  const offsetsStr = m[2] || '';
  const offsets = { d: 0, h: 0, m: 0 };
  // Walk each signed operand (+N<unit> or -N<unit>...)
  let opMatch;
  OPERAND_RE.lastIndex = 0;
  while ((opMatch = OPERAND_RE.exec(offsetsStr))) {
    const sign = opMatch[1] === '-' ? -1 : 1;
    // Within an operand, accumulate each Nd/Nh/Nm chunk.
    let chunkMatch;
    CHUNK_RE.lastIndex = 0;
    while ((chunkMatch = CHUNK_RE.exec(opMatch[2]))) {
      const n = sign * parseInt(chunkMatch[1], 10);
      offsets[chunkMatch[2]] += n;
    }
  }
  return { base, days: offsets.d, hours: offsets.h, minutes: offsets.m };
}

// Resolve a parsed token spec into an output string.
function resolveSpec(spec) {
  let d;
  if (spec.base === 'now') {
    d = new Date();
  } else {
    // 'today' and 'date' both anchor at midnight today (local TZ).
    d = new Date();
    d.setHours(0, 0, 0, 0);
  }
  if (spec.days) d.setDate(d.getDate() + spec.days);
  if (spec.hours) d.setHours(d.getHours() + spec.hours);
  if (spec.minutes) d.setMinutes(d.getMinutes() + spec.minutes);
  if (spec.base === 'date') return dateOnly(d);
  return isoWithLocalTZ(d);
}

// Single-string macro resolver. Replaces every {{...}} occurrence in `s`.
// Returns the new string, or the original `s` if no macros were present.
function resolveString(s, stats) {
  if (typeof s !== 'string' || s.indexOf('{{') === -1) return s;
  return s.replace(/\{\{([^}]+)\}\}/g, (match, body) => {
    const spec = parseToken(body);
    if (!spec) {
      // eslint-disable-next-line no-console
      console.warn(`[seed-macros] unrecognized token, leaving unchanged: ${match}`);
      if (stats) stats.unknown += 1;
      return match;
    }
    if (stats) stats.resolved += 1;
    return resolveSpec(spec);
  });
}

// Recursively walk a seed structure, resolving macros in every string
// value. Returns a new structure (input is not mutated).
function walk(value, stats) {
  if (typeof value === 'string') return resolveString(value, stats);
  if (Array.isArray(value)) return value.map((v) => walk(v, stats));
  if (value && typeof value === 'object') {
    const out = {};
    for (const k of Object.keys(value)) out[k] = walk(value[k], stats);
    return out;
  }
  return value;
}

/**
 * Resolve all {{...}} macros in a seed structure. Pure function — does
 * not mutate `seed`. Returns the resolved structure.
 *
 * Pass `{verbose: true}` (default in dev) to log a summary to the
 * console: "[seed-macros] resolved N tokens, 0 unrecognized".
 */
export function resolveSeedMacros(seed, options = {}) {
  const verbose = options.verbose !== false;
  const stats = { resolved: 0, unknown: 0 };
  const resolved = walk(seed, stats);
  if (verbose && (stats.resolved > 0 || stats.unknown > 0)) {
    // eslint-disable-next-line no-console
    console.info(
      `[seed-macros] resolved ${stats.resolved} token${stats.resolved === 1 ? '' : 's'}` +
      (stats.unknown > 0 ? `, ${stats.unknown} unrecognized` : '')
    );
  }
  return resolved;
}

// Exposed for unit-style testing in the browser console:
//   window.__seedMacros.resolveString("Demo on {{date}}")
// Useful if a future change to the parser needs spot-verification.
if (typeof window !== 'undefined') {
  window.__seedMacros = { resolveString, parseToken, resolveSpec, walk };
}
