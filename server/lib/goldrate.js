'use strict';
/* Live gold and platinum rate in Dubai, AED per gram, for GET /api/gold-rate.

   Source: the international spot price (USD per troy ounce) of gold (XAU) and
   platinum (XPT) from gold-api.com, a free feed that needs no key. The UAE
   dirham is pegged to the US dollar at 3.6725, so the AED price is fixed
   arithmetic. Lower karats are the 24K price times their gold content (22/24,
   21/24, 18/24). These are spot rates: shop prices add making charges and VAT.

   Admin override ("live spot + admin override"): the team can type the day's
   Dubai Gold & Jewellery Group retail rates (any subset of 24K, 22K, 21K, 18K,
   platinum). While an override is set it is served as source 'manual'; karats
   left blank are derived from the typed 24K by gold content, or else taken
   from spot; platinum falls back to spot. It stays until the team clears it.

   History: one snapshot per Dubai calendar day (table gold_rate_history),
   written the first time a rate is served that day (and by the daily cron),
   replaced by the manual rates when the team sets them. `change` on the rate
   is the difference from the latest earlier snapshot (at most 7 days old).

   The last good spot rate is kept in memory and in the settings table, so a
   feed outage shows the most recent rate (marked stale) instead of nothing. */
const { HttpError } = require('./http');

const FEED = 'https://api.gold-api.com/price/XAU';
const FEED_PLATINUM = 'https://api.gold-api.com/price/XPT';
const AED_PER_USD = 3.6725;
const GRAMS_PER_OZ = 31.1034768;
const KARATS = [24, 22, 21, 18];
const KEYS = ['24k', '22k', '21k', '18k', 'platinum'];
const MEMORY_MS = 60 * 1000;   // ask the feed at most once a minute per instance
const TIMEOUT_MS = 4000;
const SETTING = 'gold_rate';
const OVERRIDE_SETTING = 'gold_rate_override';
const OVERRIDE_MAX_AGE_H = 24;   // the admin warns when an override is older
const HISTORY_KEEP_DAYS = 400;
const CHANGE_MAX_GAP_DAYS = 7;
const HISTORY_DAYS = [30, 90, 365];
const DAY_MS = 864e5;
const DUBAI_OFFSET_MS = 4 * 3600 * 1000;   // Asia/Dubai is UTC+4 all year

/* Sane AED-per-gram bounds for typed rates and alert targets. */
const RANGE = { gold: [50, 2000], platinum: [20, 2000] };
const rangeOf = key => (key === 'platinum' ? RANGE.platinum : RANGE.gold);

/* Tables for the history and the price-alert sign-ups (db.js migration v3). */
const GOLD_SCHEMA_SQL = `
  CREATE TABLE IF NOT EXISTS gold_rate_history (
    day TEXT PRIMARY KEY,
    k24 REAL, k22 REAL, k21 REAL, k18 REAL, platinum REAL,
    source TEXT NOT NULL DEFAULT 'spot',
    recorded_at TEXT
  );
  CREATE TABLE IF NOT EXISTS gold_alerts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    created_at TEXT NOT NULL,
    name TEXT NOT NULL,
    phone TEXT NOT NULL,
    email TEXT DEFAULT '',
    metal TEXT NOT NULL CHECK (metal IN ('24k', '22k', '21k', '18k', 'platinum')),
    target REAL NOT NULL,
    direction TEXT NOT NULL CHECK (direction IN ('below', 'above')),
    channel TEXT NOT NULL CHECK (channel IN ('whatsapp', 'sms', 'email')),
    consent_text TEXT NOT NULL,
    consented_at TEXT NOT NULL,
    rate_at_signup REAL,
    contacted INTEGER NOT NULL DEFAULT 0,
    contacted_at TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_gold_alerts_created ON gold_alerts(created_at);
`;

const round2 = n => Math.round(n * 100) / 100;
const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const dubaiDay = t => new Date(t + DUBAI_OFFSET_MS).toISOString().slice(0, 10);
const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
const usdOzToAedG = usd => usd * AED_PER_USD / GRAMS_PER_OZ;

/* USD per ounce (gold, optional platinum) → the public spot rate object. */
function toRates(usdPerOz, updated, platinumUsdPerOz = null) {
  const g24 = usdOzToAedG(usdPerOz);
  const rates = {};
  for (const k of KARATS) rates[`${k}k`] = round2(g24 * k / 24);
  rates.platinum = platinumUsdPerOz ? round2(usdOzToAedG(platinumUsdPerOz)) : null;
  return {
    currency: 'AED', unit: 'gram', city: 'Dubai', rates,
    usd_per_oz: round2(usdPerOz),
    usd_per_oz_platinum: platinumUsdPerOz ? round2(platinumUsdPerOz) : null,
    updated, source: 'spot',
  };
}

/* Typed override rates → { '24k': n, ... } (only the keys that were filled in).
   Throws HttpError(400) with a message the admin can show as is. */
function cleanOverride(input) {
  const src = input && typeof input === 'object' && input.rates && typeof input.rates === 'object' ? input.rates : (input || {});
  const out = {};
  for (const key of KEYS) {
    const raw = src[key];
    if (raw === undefined || raw === null || (typeof raw === 'string' && !raw.trim())) continue;
    const label = key === 'platinum' ? 'Platinum' : key.toUpperCase();
    const n = typeof raw === 'number' ? raw : (typeof raw === 'string' && /^\s*\d+(?:\.\d+)?\s*$/.test(raw) ? Number(raw) : NaN);
    if (!Number.isFinite(n) || n <= 0) throw new HttpError(400, `${label}: enter a price in AED per gram, for example 412.50`);
    const [lo, hi] = rangeOf(key);
    if (n < lo || n > hi) throw new HttpError(400, `${label}: ${n} AED per gram is outside the expected range (${lo} to ${hi}). Please check the number.`);
    out[key] = round2(n);
  }
  if (!Object.keys(out).length) throw new HttpError(400, 'Enter at least one rate');
  // Purer gold never costs less than a lower karat.
  const typed = KARATS.map(k => [k, out[`${k}k`]]).filter(([, v]) => v !== undefined);
  for (let i = 1; i < typed.length; i++) {
    if (typed[i][1] > typed[i - 1][1]) throw new HttpError(400, `${typed[i][0]}K cannot be higher than ${typed[i - 1][0]}K. Please check the numbers.`);
  }
  return out;
}

function createGoldRate({ db, fetchImpl = globalThis.fetch, now = () => Date.now() } = {}) {
  const hasSql = !!(db && typeof db.get === 'function' && typeof db.run === 'function');
  let spot = null;       // last spot object
  let fetchedAt = 0;     // when the feed last answered (ms)
  let inflight = null;
  let served = null;     // last served object
  let servedAt = 0;
  let servedInflight = null;
  let generation = 0;    // bumped when the override changes
  let snapKey = '';      // last snapshot written by this instance

  async function feed(url, lo, hi) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
    try {
      const r = await fetchImpl(url, { headers: { Accept: 'application/json' }, signal: ctl.signal });
      if (!r.ok) throw new Error(`rate feed answered ${r.status}`);
      const d = await r.json();
      const price = Number(d && d.price);
      if (!Number.isFinite(price) || price < lo || price > hi) throw new Error('rate feed sent no usable price');
      const updated = d.updatedAt && !Number.isNaN(Date.parse(d.updatedAt)) ? new Date(d.updatedAt).toISOString() : new Date(now()).toISOString();
      return { price, updated };
    } finally {
      clearTimeout(timer);
    }
  }

  /* Gold is required; platinum is best effort (the last known platinum price
     is kept when only its feed fails). */
  async function fromFeed(previous) {
    const [gold, plat] = await Promise.allSettled([feed(FEED, 100, 100000), feed(FEED_PLATINUM, 50, 100000)]);
    if (gold.status === 'rejected') throw gold.reason;
    let ptUsd = plat.status === 'fulfilled' ? plat.value.price : null;
    const out = toRates(gold.value.price, gold.value.updated, ptUsd);
    if (!ptUsd && previous && previous.rates && num(previous.rates.platinum)) {
      out.rates.platinum = previous.rates.platinum;
      out.usd_per_oz_platinum = previous.usd_per_oz_platinum ?? null;
      out.platinum_stale = true;
    }
    return out;
  }

  /* Spot rate (memory cache 60 s, last good one on failure). */
  async function getSpot() {
    if (spot && now() - fetchedAt < MEMORY_MS) return spot;
    if (inflight) return inflight;
    inflight = (async () => {
      try {
        let previous = spot;
        if (!previous && db) previous = await db.getSetting(SETTING, null).catch(() => null);
        spot = await fromFeed(previous);
        fetchedAt = now();
        if (db) await db.setSetting(SETTING, spot).catch(() => {});
        return spot;
      } catch (err) {
        if (!spot && db) spot = await db.getSetting(SETTING, null).catch(() => null);
        if (spot) {
          if (spot.rates && spot.rates.platinum === undefined) spot = { ...spot, rates: { ...spot.rates, platinum: null } };
          return { ...spot, stale: true };
        }
        throw err;
      } finally {
        inflight = null;
      }
    })();
    return inflight;
  }

  async function getOverride() {
    if (!db) return null;
    const o = await db.getSetting(OVERRIDE_SETTING, null);
    if (!o || typeof o !== 'object' || !o.rates || typeof o.rates !== 'object' || !o.set_at) return null;
    const rates = {};
    for (const k of KEYS) if (num(o.rates[k]) && o.rates[k] > 0) rates[k] = o.rates[k];
    if (!Object.keys(rates).length) return null;
    return { rates, set_at: o.set_at, note: typeof o.note === 'string' ? o.note : '' };
  }

  /* Override + spot → served rates and where each one came from. */
  function combine(spotRate, override) {
    const spotRates = (spotRate && spotRate.rates) || {};
    if (!override) {
      return { ...spotRate, rates: { ...spotRates, platinum: num(spotRates.platinum) } };
    }
    const typed = override.rates;
    const rates = {};
    const basis = {};
    for (const k of KARATS) {
      const key = `${k}k`;
      if (num(typed[key])) { rates[key] = typed[key]; basis[key] = 'manual'; }
      else if (num(typed['24k'])) { rates[key] = round2(typed['24k'] * k / 24); basis[key] = 'derived'; }
      else if (num(spotRates[key])) { rates[key] = spotRates[key]; basis[key] = 'spot'; }
      else { rates[key] = null; basis[key] = null; }
    }
    if (num(typed.platinum)) { rates.platinum = typed.platinum; basis.platinum = 'manual'; }
    else if (num(spotRates.platinum)) { rates.platinum = spotRates.platinum; basis.platinum = 'spot'; }
    else { rates.platinum = null; basis.platinum = null; }
    const out = {
      currency: 'AED', unit: 'gram', city: 'Dubai', rates,
      usd_per_oz: spotRate ? spotRate.usd_per_oz : null,
      usd_per_oz_platinum: spotRate ? spotRate.usd_per_oz_platinum ?? null : null,
      updated: override.set_at, source: 'manual', basis,
    };
    return out;
  }

  /* ---------- history ---------- */

  const rowToPoint = r => ({
    day: r.day, '24k': num(r.k24), '22k': num(r.k22), '21k': num(r.k21), '18k': num(r.k18),
    platinum: num(r.platinum), source: r.source,
  });

  /* Today's snapshot: written once per day from spot, replaced by manual rates. */
  async function snapshot(rate) {
    if (!hasSql || !rate || !rate.rates || !num(rate.rates['24k'])) return false;
    if (rate.stale && rate.source !== 'manual') return false;
    const day = dubaiDay(now());
    const key = `${day}|${rate.source}|${rate.source === 'manual' ? rate.updated : ''}`;
    if (key === snapKey) return false;
    const r = rate.rates;
    const args = [day, r['24k'], num(r['22k']), num(r['21k']), num(r['18k']), num(r.platinum), rate.source, new Date(now()).toISOString()];
    const sql = `INSERT INTO gold_rate_history (day, k24, k22, k21, k18, platinum, source, recorded_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(day) DO ${rate.source === 'manual'
    ? 'UPDATE SET k24 = excluded.k24, k22 = excluded.k22, k21 = excluded.k21, k18 = excluded.k18, platinum = excluded.platinum, source = excluded.source, recorded_at = excluded.recorded_at'
    : 'NOTHING'}`;
    const res = await db.run(sql, args);
    snapKey = key;
    if (res.changes > 0) await db.run('DELETE FROM gold_rate_history WHERE day < ?', [addDays(day, -HISTORY_KEEP_DAYS)]);
    return res.changes > 0;
  }

  async function previousSnapshot() {
    if (!hasSql) return null;
    const today = dubaiDay(now());
    const row = await db.get('SELECT * FROM gold_rate_history WHERE day < ? AND day >= ? ORDER BY day DESC LIMIT 1',
      [today, addDays(today, -CHANGE_MAX_GAP_DAYS)]);
    return row ? rowToPoint(row) : null;
  }

  function withChange(rate, prev) {
    const change = {};
    for (const k of KEYS) {
      const a = num(rate.rates[k]);
      const b = prev ? num(prev[k]) : null;
      change[k] = a !== null && b !== null ? round2(a - b) : null;
    }
    return { ...rate, change, change_from: prev ? prev.day : null };
  }

  /* ---------- public ---------- */

  async function compute() {
    const gen = generation;
    const [spotRate, override] = await Promise.all([
      getSpot().catch(err => ({ error: err })),
      getOverride().catch(() => null),
    ]);
    const spotOk = spotRate && !spotRate.error ? spotRate : null;
    if (!spotOk && !override) throw spotRate.error;
    let rate = combine(spotOk, override);
    if (!override && spotOk && spotOk.stale) rate.stale = true;
    try { await snapshot(rate); } catch { /* history is best effort */ }
    let prev = null;
    try { prev = await previousSnapshot(); } catch { /* ditto */ }
    rate = withChange(rate, prev);
    if (gen === generation) { served = rate; servedAt = now(); }
    return rate;
  }

  async function get() {
    if (served && now() - servedAt < MEMORY_MS) return served;
    if (servedInflight) return servedInflight;
    servedInflight = compute().finally(() => { servedInflight = null; });
    return servedInflight;
  }

  function invalidate() {
    generation++;
    served = null;
    servedAt = 0;
    servedInflight = null;
  }

  async function setOverride(input, note = '') {
    if (!db) throw new Error('No database');
    const rates = cleanOverride(input);
    const value = { rates, set_at: new Date(now()).toISOString(), note: String(note || '').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, 200) };
    await db.setSetting(OVERRIDE_SETTING, value);
    invalidate();
    return value;
  }

  async function clearOverride() {
    if (!db) return;
    await db.setSetting(OVERRIDE_SETTING, null);
    invalidate();
  }

  /* Admin view: what is served, the spot beside it, and the override. */
  async function status() {
    const [servedRate, spotRate, override] = await Promise.all([
      get().catch(err => ({ error: err.message || 'unavailable' })),
      getSpot().catch(err => ({ error: err.message || 'unavailable' })),
      getOverride().catch(() => null),
    ]);
    let ov = null;
    if (override) {
      const ageH = Math.max(0, (now() - Date.parse(override.set_at)) / 3600e3);
      ov = { ...override, age_hours: Math.round(ageH * 10) / 10, old: ageH > OVERRIDE_MAX_AGE_H };
    }
    return {
      served: servedRate.error ? null : servedRate,
      served_error: servedRate.error || null,
      spot: spotRate.error ? null : spotRate,
      spot_error: spotRate.error || null,
      override: ov,
      override_max_age_hours: OVERRIDE_MAX_AGE_H,
      ranges: { gold: RANGE.gold, platinum: RANGE.platinum },
    };
  }

  async function history(days) {
    const n = HISTORY_DAYS.includes(Number(days)) ? Number(days) : 30;
    const today = dubaiDay(now());
    const from = addDays(today, -(n - 1));
    const rows = hasSql ? await db.all('SELECT * FROM gold_rate_history WHERE day >= ? ORDER BY day', [from]) : [];
    return { currency: 'AED', unit: 'gram', city: 'Dubai', days: n, from, to: today, points: rows.map(rowToPoint) };
  }

  /* Daily cron: make sure today's snapshot exists and drop old history. */
  async function daily() {
    const day = dubaiDay(now());
    let recorded = false;
    let error = null;
    try {
      invalidate();
      await get();
      recorded = !!(hasSql && (await db.get('SELECT 1 AS ok FROM gold_rate_history WHERE day = ?', [day])));
    } catch (err) {
      error = err.message || String(err);
    }
    let pruned = 0;
    if (hasSql) {
      const res = await db.run('DELETE FROM gold_rate_history WHERE day < ?', [addDays(day, -HISTORY_KEEP_DAYS)]);
      pruned = res.changes;
    }
    return { day, recorded, pruned, ...(error ? { error } : {}) };
  }

  return { get, getSpot, getOverride, setOverride, clearOverride, status, history, daily, invalidate };
}

module.exports = {
  createGoldRate, toRates, cleanOverride, dubaiDay,
  FEED, FEED_PLATINUM, AED_PER_USD, GRAMS_PER_OZ, KEYS, RANGE, rangeOf, HISTORY_DAYS, HISTORY_KEEP_DAYS,
  OVERRIDE_MAX_AGE_H, GOLD_SCHEMA_SQL,
};
