'use strict';
/* Dubai gold rate: AED conversion, memory cache, last-good fallback.
   The feed is a stub; nothing goes to the network. */
process.env.NODE_ENV = 'test';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { createGoldRate, toRates } = require('../lib/goldrate');

// Counts gold (XAU) requests; platinum (XPT) answers 1000 USD/oz.
const feed = (price, calls) => async url => {
  if (/XPT$/.test(url)) return { ok: true, json: async () => ({ price: 1000, updatedAt: '2026-12-01T06:00:00Z' }) };
  calls.n++;
  if (price instanceof Error) throw price;
  return { ok: true, json: async () => ({ price, updatedAt: '2026-12-01T06:00:00Z' }) };
};

function memoryDb() {
  const store = {};
  return { store, getSetting: async (k, f) => (k in store ? store[k] : f), setSetting: async (k, v) => { store[k] = v; } };
}

describe('gold rate', () => {
  it('converts USD per ounce to AED per gram by karat', () => {
    const r = toRates(3110.34768, 'x');
    // 3110.34768 USD/oz = 100 USD/g = 367.25 AED/g at the 3.6725 peg
    assert.equal(r.rates['24k'], 367.25);
    assert.equal(r.rates['22k'], 336.65);
    assert.equal(r.rates['21k'], 321.34);
    assert.equal(r.rates['18k'], 275.44);
    assert.equal(r.currency, 'AED');
  });

  it('asks the feed at most once a minute', async () => {
    const calls = { n: 0 };
    let t = 0;
    const g = createGoldRate({ fetchImpl: feed(3000, calls), now: () => t });
    await g.get(); await g.get();
    assert.equal(calls.n, 1);
    t = 61 * 1000;
    await g.get();
    assert.equal(calls.n, 2);
  });

  it('falls back to the last saved rate, marked stale, when the feed fails', async () => {
    const db = memoryDb();
    await createGoldRate({ db, fetchImpl: feed(3000, { n: 0 }) }).get();
    const later = createGoldRate({ db, fetchImpl: feed(new Error('down'), { n: 0 }) });
    const r = await later.get();
    assert.equal(r.stale, true);
    assert.equal(r.rates['24k'], toRates(3000, 'x').rates['24k']);
  });

  it('rejects a nonsense price and errors when nothing was ever saved', async () => {
    const g = createGoldRate({ db: memoryDb(), fetchImpl: feed(0, { n: 0 }) });
    await assert.rejects(g.get());
  });
});
