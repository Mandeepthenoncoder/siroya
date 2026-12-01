'use strict';
/* Gold rate module: price-alert sign-ups (public) and the admin "Gold rate"
   area (served vs spot rates, the DGJG override, the alert list).

   Public:  POST /api/gold-alerts                    (rate limited)
   Admin:   GET    /api/admin/gold-rate              status: served, spot, override
            PUT    /api/admin/gold-rate/override     set the day's rates
            DELETE /api/admin/gold-rate/override     back to live spot
            GET    /api/admin/gold-alerts            ?status=all|open|contacted&page&per
            PUT    /api/admin/gold-alerts/:id        { contacted: true|false }
            DELETE /api/admin/gold-alerts/:id

   Nothing is sent to anyone automatically: the team follows up by hand. */
const { HttpError, json } = require('../http');
const { now } = require('../db');
const { KEYS, rangeOf } = require('../goldrate');

/* Shown next to the checkbox on gold-rate.html (a test keeps the two equal)
   and stored with every sign-up, with the time it was given (UAE PDPL). */
const CONSENT_TEXT = 'I agree that Siroya Jewellers may contact me on my chosen channel about this price alert, and may keep these details for that purpose until I ask for them to be removed.';
const CHANNELS = ['whatsapp', 'sms', 'email'];
const DIRECTIONS = { below: 'below', at_or_below: 'below', above: 'above', at_or_above: 'above' };
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function line(v, max) {
  if (typeof v !== 'string' && typeof v !== 'number') return '';
  return String(v).replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max).trim();
}

const truthy = v => v === true || v === 1 || v === '1' || v === 'true' || v === 'on' || v === 'yes';

/* Sign-up body → clean alert, or HttpError(400) with a message for the form. */
function cleanAlert(body) {
  const b = body && typeof body === 'object' ? body : {};
  const name = line(b.name, 200);
  if (!name || name.length > 120) throw new HttpError(400, 'Please enter your name (up to 120 characters)', null, { field: 'name' });
  const phone = line(b.mobile ?? b.phone, 40);
  const digits = phone.replace(/\D/g, '');
  if (digits.length < 7 || digits.length > 15 || /[^\d\s()+.-]/.test(phone)) throw new HttpError(400, 'Please enter a valid mobile number, with the country code', null, { field: 'mobile' });
  const email = line(b.email, 200).toLowerCase();
  if (email && (email.length > 160 || !EMAIL_RE.test(email))) throw new HttpError(400, 'Please enter a valid email address', null, { field: 'email' });
  const metal = line(b.metal ?? b.karat, 20).toLowerCase();
  if (!KEYS.includes(metal)) throw new HttpError(400, 'Please choose 24K, 22K, 21K, 18K gold or platinum', null, { field: 'metal' });
  const rawTarget = typeof b.target === 'string' ? b.target.trim() : b.target;
  const target = typeof rawTarget === 'number' ? rawTarget : (typeof rawTarget === 'string' && /^\d+(?:\.\d+)?$/.test(rawTarget) ? Number(rawTarget) : NaN);
  const [lo, hi] = rangeOf(metal);
  if (!Number.isFinite(target) || target < lo || target > hi) {
    throw new HttpError(400, `Please enter a target price between ${lo} and ${hi} AED per gram`, null, { field: 'target' });
  }
  const direction = DIRECTIONS[line(b.direction, 20).toLowerCase()];
  if (!direction) throw new HttpError(400, 'Please choose whether to alert you at or below, or at or above, your price', null, { field: 'direction' });
  const channel = line(b.channel, 20).toLowerCase();
  if (!CHANNELS.includes(channel)) throw new HttpError(400, 'Please choose WhatsApp, SMS or email', null, { field: 'channel' });
  if (channel === 'email' && !email) throw new HttpError(400, 'Please enter your email address to be contacted by email', null, { field: 'email' });
  if (!truthy(b.consent)) throw new HttpError(400, 'Please tick the box to agree to be contacted about this alert', null, { field: 'consent' });
  return { name, phone, email, metal, target: Math.round(target * 100) / 100, direction, channel };
}

const reachedAt = (a, current) => (typeof current === 'number'
  ? (a.direction === 'below' ? current <= a.target : current >= a.target)
  : null);

function alertOut(r, rates) {
  const current = rates && typeof rates[r.metal] === 'number' ? rates[r.metal] : null;
  return {
    id: r.id, created_at: r.created_at, name: r.name, phone: r.phone, email: r.email || '',
    metal: r.metal, target: r.target, direction: r.direction, channel: r.channel,
    consent_text: r.consent_text, consented_at: r.consented_at, rate_at_signup: r.rate_at_signup,
    contacted: !!r.contacted, contacted_at: r.contacted_at || null,
    current, reached: reachedAt(r, current),
  };
}

function registerGold(router, { db, goldRate, alertLimiter }) {
  const currentRates = async () => {
    try { return (await goldRate.get()).rates; } catch { return null; }
  };

  /* ---------- public: alert sign-up ---------- */

  router.post('/api/gold-alerts', async ({ req, res, body }) => {
    // Bots fill the hidden "website" field; they get the same answer and nothing is stored.
    if (body && typeof body.website === 'string' && body.website.trim()) return json(req, res, 201, { ok: true });
    const a = cleanAlert(body);
    const rates = await currentRates();
    const current = rates && typeof rates[a.metal] === 'number' ? rates[a.metal] : null;
    const at = now();
    await db.run(`INSERT INTO gold_alerts (created_at, name, phone, email, metal, target, direction, channel,
      consent_text, consented_at, rate_at_signup) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [at, a.name, a.phone, a.email, a.metal, a.target, a.direction, a.channel, CONSENT_TEXT, at, current]);
    return json(req, res, 201, {
      ok: true,
      alert: { metal: a.metal, target: a.target, direction: a.direction, channel: a.channel },
      current, reached: reachedAt(a, current),
    });
  }, {
    contentTypes: ['application/json', 'text/plain'],
    rateLimit: alertLimiter,
    rateLimitMessage: 'Too many sign-ups from this connection. Please try again in a few minutes.',
  });

  /* ---------- admin: rates and override ---------- */

  router.get('/api/admin/gold-rate', () => goldRate.status(), { auth: true });

  router.put('/api/admin/gold-rate/override', async ({ body }) => {
    await goldRate.setOverride(body, body && body.note);
    return goldRate.status();
  }, { auth: true });

  router.delete('/api/admin/gold-rate/override', async () => {
    await goldRate.clearOverride();
    return goldRate.status();
  }, { auth: true });

  /* ---------- admin: alerts ---------- */

  router.get('/api/admin/gold-alerts', async ({ query }) => {
    const per = Math.min(200, Math.max(1, parseInt(query.get('per'), 10) || 50));
    const page = Math.max(1, parseInt(query.get('page'), 10) || 1);
    const status = query.get('status') || 'all';
    const where = status === 'open' ? 'WHERE contacted = 0' : status === 'contacted' ? 'WHERE contacted = 1' : '';
    const [totalRow, counts, rows, rates] = await Promise.all([
      db.get(`SELECT COUNT(*) AS n FROM gold_alerts ${where}`),
      db.get('SELECT COUNT(*) AS total, COALESCE(SUM(contacted = 0), 0) AS open FROM gold_alerts'),
      db.all(`SELECT * FROM gold_alerts ${where} ORDER BY id DESC LIMIT ? OFFSET ?`, [per, (page - 1) * per]),
      currentRates(),
    ]);
    // "Reached and not yet contacted", over every open alert (not just this page).
    const open = await db.all('SELECT metal, target, direction FROM gold_alerts WHERE contacted = 0');
    const reachedOpen = open.filter(a => reachedAt(a, rates && rates[a.metal]) === true).length;
    return {
      items: rows.map(r => alertOut(r, rates)), total: totalRow.n, page, per, status,
      counts: { total: counts.total, open: counts.open, reached_open: reachedOpen },
      rates,
    };
  }, { auth: true });

  router.put('/api/admin/gold-alerts/:id', async ({ params, body }) => {
    if (!body || typeof body.contacted !== 'boolean') throw new HttpError(400, 'Send { "contacted": true } or false');
    const res = await db.run('UPDATE gold_alerts SET contacted = ?, contacted_at = ? WHERE id = ?',
      [body.contacted ? 1 : 0, body.contacted ? now() : null, params.id]);
    if (!res.changes) throw new HttpError(404, 'Alert not found');
    return alertOut(await db.get('SELECT * FROM gold_alerts WHERE id = ?', [params.id]), await currentRates());
  }, { auth: true });

  router.delete('/api/admin/gold-alerts/:id', async ({ params }) => {
    const res = await db.run('DELETE FROM gold_alerts WHERE id = ?', [params.id]);
    if (!res.changes) throw new HttpError(404, 'Alert not found');
    return { ok: true };
  }, { auth: true });
}

module.exports = { registerGold, cleanAlert, CONSENT_TEXT };
