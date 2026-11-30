'use strict';
/* Live gold rate in Dubai, AED per gram, for GET /api/gold-rate.

   Source: the international spot price of gold (USD per troy ounce) from
   gold-api.com, a free feed that needs no key. The UAE dirham is pegged to the
   US dollar at 3.6725, so the AED price is fixed arithmetic. Lower karats are
   the 24K price times their gold content (22/24, 21/24, 18/24). These are spot
   rates: shop prices add making charges and VAT.

   The last good rate is kept in memory and in the settings table, so a feed
   outage shows the most recent rate (marked stale) instead of nothing. */

const FEED = 'https://api.gold-api.com/price/XAU';
const AED_PER_USD = 3.6725;
const GRAMS_PER_OZ = 31.1034768;
const KARATS = [24, 22, 21, 18];
const MEMORY_MS = 60 * 1000;   // ask the feed at most once a minute per instance
const TIMEOUT_MS = 4000;
const SETTING = 'gold_rate';

const round2 = n => Math.round(n * 100) / 100;

/* { usd_oz, updated } → the public rate object. */
function toRates(usdPerOz, updated) {
  const g24 = usdPerOz * AED_PER_USD / GRAMS_PER_OZ;
  const rates = {};
  for (const k of KARATS) rates[`${k}k`] = round2(g24 * k / 24);
  return { currency: 'AED', unit: 'gram', city: 'Dubai', rates, usd_per_oz: round2(usdPerOz), updated, source: 'spot' };
}

function createGoldRate({ db, fetchImpl = globalThis.fetch, now = () => Date.now() } = {}) {
  let cached = null;     // last rate object
  let fetchedAt = 0;     // when the feed last answered (ms)
  let inflight = null;

  async function fromFeed() {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
    try {
      const r = await fetchImpl(FEED, { headers: { Accept: 'application/json' }, signal: ctl.signal });
      if (!r.ok) throw new Error(`gold feed answered ${r.status}`);
      const d = await r.json();
      const price = Number(d && d.price);
      if (!Number.isFinite(price) || price < 100 || price > 100000) throw new Error('gold feed sent no usable price');
      const updated = d.updatedAt && !Number.isNaN(Date.parse(d.updatedAt)) ? new Date(d.updatedAt).toISOString() : new Date(now()).toISOString();
      return toRates(price, updated);
    } finally {
      clearTimeout(timer);
    }
  }

  async function get() {
    if (cached && now() - fetchedAt < MEMORY_MS) return cached;
    if (inflight) return inflight;
    inflight = (async () => {
      try {
        cached = await fromFeed();
        fetchedAt = now();
        if (db) await db.setSetting(SETTING, cached).catch(() => {});
        return cached;
      } catch (err) {
        if (!cached && db) cached = await db.getSetting(SETTING, null).catch(() => null);
        if (cached) return { ...cached, stale: true };
        throw err;
      } finally {
        inflight = null;
      }
    })();
    return inflight;
  }

  return { get };
}

module.exports = { createGoldRate, toRates, FEED, AED_PER_USD };
