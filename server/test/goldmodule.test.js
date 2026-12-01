'use strict';
/* Live gold & platinum module: platinum conversion, the admin override,
   daily history + change, price-alert sign-ups and the admin routes.
   The feed is a stub; nothing goes to the network.
   Run: node --no-warnings=ExperimentalWarning --test server/test/goldmodule.test.js
   Local servers listen on 127.0.0.1, ports 5501-5520 only. */
process.env.NODE_ENV = 'test';

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { openDb } = require('../lib/db');
const G = require('../lib/goldrate');
const { createGoldRate, toRates, cleanOverride } = G;
const { cleanAlert, CONSENT_TEXT } = require('../lib/api/gold');
const { createAuth } = require('../lib/auth');

const TEST_ENV = { ADMIN_PASSWORD: 'gold-test-password', SESSION_SECRET: 'b2'.repeat(32), TRUST_PROXY: false, CRON_SECRET: 'cron-test-secret' };
// 2026-12-01 06:00 UTC = 10:00 in Dubai.
const T0 = Date.parse('2026-12-01T06:00:00Z');
const H = 3600e3;
const DAY = 864e5;
// 3110.34768 USD/oz = 100 USD/g = 367.25 AED/g at the 3.6725 peg.
const OZ100 = 3110.34768;

/* ---------- helpers ---------- */

async function quietly(fn) {
  const log = console.log;
  console.log = () => {};
  try { return await fn(); } finally { console.log = log; }
}

const freshDb = () => quietly(async () => {
  const db = openDb(':memory:');
  await db.migrate();
  return db;
});

/* A stub feed whose prices can be changed: prices.XAU / prices.XPT are USD per
   ounce, or an Error to make that feed fail. */
function stubFeed(prices) {
  const calls = { XAU: 0, XPT: 0 };
  const fetchImpl = async url => {
    const sym = /XPT$/.test(url) ? 'XPT' : 'XAU';
    calls[sym]++;
    const p = prices[sym];
    if (p instanceof Error) throw p;
    return { ok: true, json: async () => ({ price: p, updatedAt: new Date(prices.at || T0).toISOString() }) };
  };
  return { fetchImpl, calls };
}

function clock(start = T0) {
  const c = { t: start, now: () => c.t, advance(ms) { c.t += ms; } };
  return c;
}

/* ======================================================================
   Conversion, override, history
   ====================================================================== */

describe('gold module: platinum', () => {
  it('converts platinum USD per ounce to AED per gram (pure)', () => {
    const r = toRates(OZ100, 'x', OZ100 / 2);
    assert.equal(r.rates['24k'], 367.25);
    assert.equal(r.rates.platinum, 183.63);
    assert.equal(r.usd_per_oz_platinum, 1555.17);
    assert.equal(toRates(OZ100, 'x').rates.platinum, null);
  });

  it('serves platinum beside gold, and gold still works when the platinum feed fails', async () => {
    const prices = { XAU: OZ100, XPT: OZ100 / 2 };
    const { fetchImpl } = stubFeed(prices);
    const c = clock();
    const g = createGoldRate({ fetchImpl, now: c.now });
    const r = await g.get();
    assert.equal(r.rates.platinum, 183.63);
    assert.equal(r.source, 'spot');
    // Platinum feed down: the last known platinum price is kept, gold is fresh.
    prices.XAU = OZ100 * 1.1;
    prices.XPT = new Error('down');
    c.advance(61e3);
    const r2 = await g.get();
    assert.equal(r2.rates['24k'], 403.98);
    assert.equal(r2.rates.platinum, 183.63);
    assert.equal(r2.platinum_stale, true);
    // Never had platinum at all: null, and gold is still served.
    const g2 = createGoldRate({ fetchImpl: stubFeed({ XAU: OZ100, XPT: new Error('down') }).fetchImpl, now: c.now });
    const r3 = await g2.get();
    assert.equal(r3.rates['24k'], 367.25);
    assert.equal(r3.rates.platinum, null);
  });

  it('keeps the response shape the header bar reads', async () => {
    const db = await freshDb();
    const g = createGoldRate({ db, fetchImpl: stubFeed({ XAU: OZ100, XPT: OZ100 }).fetchImpl, now: clock().now });
    const r = await g.get();
    for (const k of ['24k', '22k', '21k', '18k']) assert.equal(typeof r.rates[k], 'number');
    assert.equal(typeof r.updated, 'string');
    assert.equal(r.stale, undefined);
    assert.deepEqual(Object.keys(r.change).sort(), ['18k', '21k', '22k', '24k', 'platinum']);
    await db.close();
  });
});

describe('gold module: admin override', () => {
  it('validates typed rates', () => {
    assert.deepEqual(cleanOverride({ '24k': '432.456', '22k': '', platinum: 150 }), { '24k': 432.46, platinum: 150 });
    assert.deepEqual(cleanOverride({ rates: { '18k': 300 } }), { '18k': 300 });
    const bad = re => err => err.status === 400 && re.test(err.message);
    assert.throws(() => cleanOverride({}), bad(/at least one/));
    assert.throws(() => cleanOverride({ '24k': '' }), bad(/at least one/));
    assert.throws(() => cleanOverride({ '24k': -5 }), bad(/24K/));
    assert.throws(() => cleanOverride({ '24k': 0 }), bad(/24K/));
    assert.throws(() => cleanOverride({ '24k': 'abc' }), bad(/24K/));
    assert.throws(() => cleanOverride({ '24k': '4e2' }), bad(/24K/));
    assert.throws(() => cleanOverride({ '24k': 4300 }), bad(/outside the expected range/));
    assert.throws(() => cleanOverride({ platinum: 5 }), bad(/Platinum/));
    assert.throws(() => cleanOverride({ '24k': Infinity }), bad(/24K/));
    assert.throws(() => cleanOverride({ '24k': 400, '22k': 410 }), bad(/22K cannot be higher than 24K/));
  });

  it('serves the override over spot, derives blanks from 24K, and falls back to spot', async () => {
    const db = await freshDb();
    const c = clock();
    const g = createGoldRate({ db, fetchImpl: stubFeed({ XAU: OZ100, XPT: OZ100 / 2 }).fetchImpl, now: c.now });
    assert.equal((await g.get()).source, 'spot');

    c.advance(5 * 60e3);
    const set = await g.setOverride({ '24k': 440, '21k': 380 }, 'DGJG 10:00');
    const r = await g.get(); // straight away, no 60 s wait
    assert.equal(r.source, 'manual');
    assert.equal(r.updated, set.set_at);
    assert.equal(r.updated, new Date(c.t).toISOString());
    assert.equal(r.note, undefined, 'the note is admin only');
    assert.equal((await g.status()).override.note, 'DGJG 10:00');
    assert.deepEqual(r.rates, { '24k': 440, '22k': 403.33, '21k': 380, '18k': 330, platinum: 183.63 });
    assert.deepEqual(r.basis, { '24k': 'manual', '22k': 'derived', '21k': 'manual', '18k': 'derived', platinum: 'spot' });

    // Without a typed 24K the blanks come from spot.
    await g.setOverride({ '22k': 340, platinum: 150 });
    const r2 = await g.get();
    assert.deepEqual(r2.rates, { '24k': 367.25, '22k': 340, '21k': 321.34, '18k': 275.44, platinum: 150 });
    assert.deepEqual(r2.basis, { '24k': 'spot', '22k': 'manual', '21k': 'spot', '18k': 'spot', platinum: 'manual' });

    // It stays (it does not expire) until cleared; the admin status says how old it is.
    c.advance(30 * H);
    const st = await g.status();
    assert.equal(st.served.source, 'manual');
    assert.equal(st.override.old, true);
    assert.ok(st.override.age_hours >= 30);
    assert.equal(st.spot.source, 'spot');

    await g.clearOverride();
    const r3 = await g.get();
    assert.equal(r3.source, 'spot');
    assert.equal(r3.basis, undefined);
    assert.equal((await g.status()).override, null);
    await db.close();
  });

  it('still serves typed rates while the spot feed is down', async () => {
    const db = await freshDb();
    const g = createGoldRate({ db, fetchImpl: stubFeed({ XAU: new Error('down'), XPT: new Error('down') }).fetchImpl, now: clock().now });
    await assert.rejects(g.get());
    await g.setOverride({ '24k': 440 });
    const r = await g.get();
    assert.equal(r.source, 'manual');
    assert.equal(r.rates['18k'], 330);
    assert.equal(r.rates.platinum, null);
    await db.close();
  });
});

describe('gold module: daily history and change', () => {
  it('records one snapshot per Dubai day and computes change from the previous day', async () => {
    const db = await freshDb();
    const prices = { XAU: OZ100, XPT: OZ100 / 2 };
    const c = clock();
    const g = createGoldRate({ db, fetchImpl: stubFeed(prices).fetchImpl, now: c.now });

    const r1 = await g.get();
    assert.deepEqual(r1.change, { '24k': null, '22k': null, '21k': null, '18k': null, platinum: null });
    assert.equal(r1.change_from, null);

    // Later the same day, a different price: still one snapshot, still the first value.
    prices.XAU = OZ100 * 1.02;
    c.advance(3 * H);
    await g.get();
    let rows = await db.all('SELECT * FROM gold_rate_history');
    assert.equal(rows.length, 1);
    assert.equal(rows[0].day, '2026-12-01');
    assert.equal(rows[0].k24, 367.25);
    assert.equal(rows[0].platinum, 183.63);
    assert.equal(rows[0].source, 'spot');

    // 19:59 UTC is still 1 Dec in Dubai; 20:00 UTC is 2 Dec.
    c.t = Date.parse('2026-12-01T19:59:00Z');
    await g.get();
    assert.equal((await db.all('SELECT * FROM gold_rate_history')).length, 1);
    prices.XAU = OZ100 * 1.01;
    prices.XPT = OZ100 / 2 * 0.99;
    c.t = Date.parse('2026-12-01T20:01:00Z');
    const r2 = await g.get();
    rows = await db.all('SELECT day FROM gold_rate_history ORDER BY day');
    assert.deepEqual(rows.map(r => r.day), ['2026-12-01', '2026-12-02']);
    assert.equal(r2.change_from, '2026-12-01');
    assert.equal(r2.change['24k'], Math.round((r2.rates['24k'] - 367.25) * 100) / 100);
    assert.ok(r2.change['24k'] > 0);
    assert.ok(r2.change.platinum < 0);

    // Setting the day's rates replaces today's snapshot with them.
    await g.setOverride({ '24k': 380 });
    await g.get();
    const today = await db.get("SELECT * FROM gold_rate_history WHERE day = '2026-12-02'");
    assert.equal(today.source, 'manual');
    assert.equal(today.k24, 380);
    assert.equal(today.k18, 285);

    // History API shape, oldest first.
    const hist = await g.history(30);
    assert.equal(hist.days, 30);
    assert.equal(hist.to, '2026-12-02');
    assert.deepEqual(hist.points.map(p => p.day), ['2026-12-01', '2026-12-02']);
    assert.equal(hist.points[1]['24k'], 380);
    assert.equal(hist.points[1].source, 'manual');
    assert.equal((await g.history('7')).days, 30, 'only 30, 90 or 365');
    await db.close();
  });

  it('ignores a snapshot older than a week for change, skips stale rates, and prunes after ~400 days', async () => {
    const db = await freshDb();
    const prices = { XAU: OZ100, XPT: OZ100 };
    const c = clock();
    const g = createGoldRate({ db, fetchImpl: stubFeed(prices).fetchImpl, now: c.now });
    await db.run("INSERT INTO gold_rate_history (day, k24, source) VALUES ('2026-11-20', 300, 'spot'), ('2025-10-01', 250, 'spot')");
    const r = await g.get();
    assert.equal(r.change['24k'], null);
    assert.equal(r.change_from, null);
    // A new day is recorded and very old history is dropped.
    assert.deepEqual((await db.all('SELECT day FROM gold_rate_history ORDER BY day')).map(x => x.day), ['2026-11-20', '2026-12-01']);

    // Feed down on the next day: the stale rate is served but not recorded.
    prices.XAU = new Error('down');
    c.advance(DAY);
    const stale = await g.get();
    assert.equal(stale.stale, true);
    assert.equal(await db.get("SELECT * FROM gold_rate_history WHERE day = '2026-12-02'"), undefined);
    assert.equal(stale.change_from, '2026-12-01');
    assert.equal(stale.change['24k'], 0);

    const d = await g.daily();
    assert.equal(d.day, '2026-12-02');
    assert.equal(d.recorded, false);
    await db.close();
  });
});

/* ======================================================================
   Price alerts
   ====================================================================== */

describe('gold module: alert validation', () => {
  const ok = { name: 'Aisha', mobile: '+971 50 123 4567', metal: '22k', target: '380', direction: 'below', channel: 'whatsapp', consent: true };
  const bad = (patch, field) => assert.throws(() => cleanAlert({ ...ok, ...patch }), err => err.status === 400 && err.data && err.data.field === field, JSON.stringify(patch));

  it('accepts a complete sign-up', () => {
    assert.deepEqual(cleanAlert(ok), { name: 'Aisha', phone: '+971 50 123 4567', email: '', metal: '22k', target: 380, direction: 'below', channel: 'whatsapp' });
    assert.equal(cleanAlert({ ...ok, direction: 'at_or_above', target: 401.555 }).direction, 'above');
    assert.equal(cleanAlert({ ...ok, target: 401.555 }).target, 401.56);
    assert.equal(cleanAlert({ ...ok, channel: 'email', email: 'A@Example.com' }).email, 'a@example.com');
    assert.equal(cleanAlert({ ...ok, metal: 'platinum', target: 120 }).metal, 'platinum');
  });

  it('requires consent', () => {
    bad({ consent: undefined }, 'consent');
    bad({ consent: false }, 'consent');
    bad({ consent: 'no' }, 'consent');
  });

  it('rejects bad numbers and missing fields', () => {
    bad({ target: '' }, 'target');
    bad({ target: '-5' }, 'target');
    bad({ target: 0 }, 'target');
    bad({ target: 'abc' }, 'target');
    bad({ target: '1e3' }, 'target');
    bad({ target: 9000 }, 'target');
    bad({ metal: 'platinum', target: 5 }, 'target');
    bad({ name: '  ' }, 'name');
    bad({ mobile: '12' }, 'mobile');
    bad({ mobile: 'call me maybe 0501234567' }, 'mobile');
    bad({ metal: '14k' }, 'metal');
    bad({ direction: 'sideways' }, 'direction');
    bad({ channel: 'pigeon' }, 'channel');
    bad({ channel: 'email' }, 'email');
    bad({ email: 'not-an-email' }, 'email');
  });

  it('the consent wording on gold-rate.html is the text that is stored', () => {
    const html = fs.readFileSync(path.join(__dirname, '..', '..', 'site', 'gold-rate.html'), 'utf8');
    assert.ok(html.includes(CONSENT_TEXT), 'gold-rate.html shows CONSENT_TEXT verbatim');
  });
});

/* ======================================================================
   HTTP through createApp: auth, alerts, history, cron
   ====================================================================== */

async function listenInRange(server, from = 5501, to = 5520) {
  for (let port = from; port <= to; port++) {
    try {
      await new Promise((resolve, reject) => {
        const onError = err => { server.off('listening', onListening); reject(err); };
        const onListening = () => { server.off('error', onError); resolve(); };
        server.once('error', onError);
        server.once('listening', onListening);
        server.listen(port, '127.0.0.1');
      });
      return port;
    } catch (err) {
      if (err.code !== 'EADDRINUSE' && err.code !== 'EACCES') throw err;
    }
  }
  throw new Error('No free port between 5501 and 5520');
}

function request(port, method, p, { body, headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? null : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
    const req = http.request({
      host: '127.0.0.1', port, method, path: p, agent: false,
      headers: { ...(payload ? { 'Content-Type': 'application/json', 'Content-Length': payload.length } : {}), ...headers },
    }, res => {
      const chunks = [];
      res.on('data', ch => chunks.push(ch));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let data = null;
        try { data = text ? JSON.parse(text) : null; } catch { data = null; }
        resolve({ status: res.statusCode, headers: res.headers, text, data });
      });
    });
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

describe('gold module over HTTP', () => {
  let db;
  let server;
  let port;
  let siteDir;
  let cookie;
  const prices = { XAU: OZ100, XPT: OZ100 / 2 };
  const alert = { name: 'Aisha', mobile: '+971501234567', metal: '22k', target: 380, direction: 'below', channel: 'whatsapp', consent: true };

  before(async () => {
    const { createApp } = require('../server');
    db = await freshDb();
    siteDir = fs.mkdtempSync(path.join(os.tmpdir(), 'siroya-gold-'));
    fs.writeFileSync(path.join(siteDir, 'index.html'), '<!doctype html><title>t</title>');
    fs.mkdirSync(path.join(siteDir, 'uploads'), { recursive: true });
    const goldRate = createGoldRate({ db, fetchImpl: stubFeed(prices).fetchImpl });
    const app = createApp({ env: TEST_ENV, db, siteDir, timers: false, seed: false, goldRate });
    server = http.createServer((req, res) => { quietly(() => app(req, res)); });
    port = await listenInRange(server);
    cookie = createAuth(TEST_ENV).issueCookie({ socket: {}, headers: {} }).split(';')[0];
  });

  after(async () => {
    if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    await db.close();
    fs.rmSync(siteDir, { recursive: true, force: true });
  });

  const authed = { Cookie: '' };
  before(() => { authed.Cookie = cookie; });

  it('admin routes require the admin session', async () => {
    const forged = { Cookie: 'siroya_admin=9999999999999.forged' };
    for (const [method, p, body] of [
      ['GET', '/api/admin/gold-rate'],
      ['PUT', '/api/admin/gold-rate/override', { '24k': 440 }],
      ['DELETE', '/api/admin/gold-rate/override', {}],
      ['GET', '/api/admin/gold-alerts'],
      ['PUT', '/api/admin/gold-alerts/1', { contacted: true }],
      ['DELETE', '/api/admin/gold-alerts/1', {}],
    ]) {
      assert.equal((await request(port, method, p, { body })).status, 401, `${method} ${p}`);
      assert.equal((await request(port, method, p, { body, headers: forged })).status, 401, `${method} ${p} forged`);
    }
    assert.equal(await db.getSetting('gold_rate_override', null), null);
  });

  it('serves the public rate and history with CDN cache headers', async () => {
    const r = await request(port, 'GET', '/api/gold-rate');
    assert.equal(r.status, 200);
    assert.match(r.headers['cache-control'], /^public, max-age=0, s-maxage=60,/);
    assert.equal(r.data.rates['24k'], 367.25);
    assert.equal(r.data.rates.platinum, 183.63);
    const hst = await request(port, 'GET', '/api/gold-rate/history?days=90');
    assert.equal(hst.status, 200);
    assert.match(hst.headers['cache-control'], /^public, max-age=0, s-maxage=600,/);
    assert.equal(hst.data.days, 90);
    assert.equal(hst.data.points.length, 1);
  });

  it('sets and clears the override through the admin API', async () => {
    const bad = await request(port, 'PUT', '/api/admin/gold-rate/override', { body: { '24k': 'lots' }, headers: authed });
    assert.equal(bad.status, 400);
    const set = await request(port, 'PUT', '/api/admin/gold-rate/override', { body: { '24k': 440, platinum: '', note: 'DGJG' }, headers: authed });
    assert.equal(set.status, 200, set.text);
    assert.equal(set.data.served.source, 'manual');
    assert.equal(set.data.served.rates['22k'], 403.33);
    assert.equal(set.data.spot.rates['24k'], 367.25);
    assert.equal(set.data.override.rates['24k'], 440);
    assert.equal(set.data.override.old, false);
    assert.equal((await request(port, 'GET', '/api/gold-rate')).data.source, 'manual');
    const cleared = await request(port, 'DELETE', '/api/admin/gold-rate/override', { body: {}, headers: authed });
    assert.equal(cleared.status, 200);
    assert.equal(cleared.data.override, null);
    assert.equal(cleared.data.served.source, 'spot');
  });

  it('takes alert sign-ups, validates them, and lists them for the admin', async () => {
    const noConsent = await request(port, 'POST', '/api/gold-alerts', { body: { ...alert, consent: false } });
    assert.equal(noConsent.status, 400);
    assert.equal(noConsent.data.field, 'consent');
    const badNum = await request(port, 'POST', '/api/gold-alerts', { body: { ...alert, target: '-1' } });
    assert.equal(badNum.status, 400);
    assert.equal(badNum.data.field, 'target');

    const one = await request(port, 'POST', '/api/gold-alerts', { body: alert });
    assert.equal(one.status, 201, one.text);
    assert.equal(one.data.current, 336.65);
    assert.equal(one.data.reached, true); // 336.65 is at or below 380
    const two = await request(port, 'POST', '/api/gold-alerts', { body: { ...alert, name: 'Ravi', metal: 'platinum', target: 200, direction: 'above', channel: 'email', email: 'ravi@example.com' } });
    assert.equal(two.status, 201);
    // Honeypot: answered like a success, nothing stored.
    assert.equal((await request(port, 'POST', '/api/gold-alerts', { body: { ...alert, website: 'spam.example' } })).status, 201);

    const stored = await db.get('SELECT * FROM gold_alerts WHERE id = 1');
    assert.equal(stored.consent_text, CONSENT_TEXT);
    assert.ok(stored.consented_at);
    assert.equal(stored.rate_at_signup, 336.65);

    const list = await request(port, 'GET', '/api/admin/gold-alerts', { headers: authed });
    assert.equal(list.status, 200);
    assert.equal(list.headers['cache-control'], 'no-store');
    assert.deepEqual(list.data.items.map(a => a.name), ['Ravi', 'Aisha'], 'newest first');
    assert.deepEqual(list.data.items.map(a => a.reached), [false, true]);
    assert.deepEqual(list.data.counts, { total: 2, open: 2, reached_open: 1 });

    const done = await request(port, 'PUT', '/api/admin/gold-alerts/1', { body: { contacted: true }, headers: authed });
    assert.equal(done.status, 200);
    assert.equal(done.data.contacted, true);
    assert.ok(done.data.contacted_at);
    const open = await request(port, 'GET', '/api/admin/gold-alerts?status=open', { headers: authed });
    assert.deepEqual(open.data.items.map(a => a.name), ['Ravi']);
    assert.equal((await request(port, 'PUT', '/api/admin/gold-alerts/1', { body: { contacted: 'yes' }, headers: authed })).status, 400);
    assert.equal((await request(port, 'DELETE', '/api/admin/gold-alerts/2', { body: {}, headers: authed })).status, 200);
    assert.equal((await request(port, 'DELETE', '/api/admin/gold-alerts/2', { body: {}, headers: authed })).status, 404);
    assert.equal((await db.get('SELECT COUNT(*) AS n FROM gold_alerts')).n, 1);
  });

  it('the daily cron records the snapshot', async () => {
    const r = await request(port, 'GET', '/api/cron/daily', { headers: { Authorization: `Bearer ${TEST_ENV.CRON_SECRET}` } });
    assert.equal(r.status, 200, r.text);
    assert.equal(r.data.gold.recorded, true);
    assert.equal(typeof r.data.gold.pruned, 'number');
  });
});
