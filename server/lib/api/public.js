'use strict';
/* Public API: GET /api/catalog, GET /api/gold-rate (+ /history) and POST /api/leads. */
const { HttpError, json, publicCache } = require('../http');
const { safeJson } = require('../validate');
const { now } = require('../db');
const { createGoldRate } = require('../goldrate');

const s = v => (v === null || v === undefined ? '' : v);

/* The site settings object exactly as data.js shapes it. */
async function siteObject(db, withLeadEndpoint = true) {
  const stored = (await db.getSetting('site', {})) || {};
  const socials = stored.socials && typeof stored.socials === 'object' ? stored.socials : {};
  const out = {
    ...stored,
    name: s(stored.name),
    tagline: s(stored.tagline),
    since: s(stored.since),
    whatsapp: s(stored.whatsapp),
    phone: s(stored.phone),
    email: s(stored.email),
    socials: { ...socials, instagram: s(socials.instagram), facebook: s(socials.facebook), youtube: s(socials.youtube) },
  };
  if (withLeadEndpoint) out.leadEndpoint = '/api/leads';
  else delete out.leadEndpoint;
  return out;
}

async function catalog(db) {
  const [site, categories, collections, products, stores] = await Promise.all([
    siteObject(db),
    db.all('SELECT * FROM categories ORDER BY sort, id'),
    db.all('SELECT * FROM collections WHERE active = 1 ORDER BY sort, id'),
    db.all("SELECT * FROM products WHERE status = 'active' ORDER BY sort, id"),
    db.all('SELECT * FROM stores ORDER BY sort, id'),
  ]);
  return {
    site,
    categories: categories.map(r => ({
      slug: r.slug, name: r.name, img: s(r.image), description: s(r.description), featured: !!r.featured, sort: r.sort,
    })),
    collections: collections.map(r => ({
      slug: r.slug, name: r.name, kind: s(r.kind), short: s(r.short), intro: s(r.intro), hero: s(r.hero), cover: s(r.cover),
      chapters: safeJson(r.chapters, []), quote: s(r.quote), sort: r.sort,
    })),
    products: products.map(r => ({
      id: r.handle, code: s(r.code), name: r.name, collection: s(r.collection), category: s(r.category), metal: s(r.metal),
      weight: s(r.weight), stones: s(r.stones), images: safeJson(r.images, []), description: s(r.description),
      featured: !!r.featured, sort: r.sort,
    })),
    stores: stores.map(r => ({
      slug: r.slug, name: r.name, address: s(r.address), hours: s(r.hours), phone: s(r.phone), map: s(r.map), img: s(r.image),
    })),
  };
}

const LEAD_FIELDS = ['store', 'product', 'code', 'collection', 'url', 'gclid', 'gbraid', 'wbraid',
  'utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'landing'];

/* Every lead field: plain single-line text, trimmed, max 500 characters. */
function leadText(v) {
  if (typeof v !== 'string' && typeof v !== 'number') return '';
  return String(v).replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, 500).trim();
}

function registerPublic(router, { db, leadLimiter, goldRate = createGoldRate({ db }) }) {
  router.get('/api/catalog', async ({ req, res }) => json(req, res, 200, await catalog(db), publicCache()));

  /* Dubai gold and platinum rate (AED per gram; see lib/goldrate.js for the
     shape). The CDN keeps it for 60 s, so the feed is asked about once a
     minute however many people are on the site. */
  router.get('/api/gold-rate', async ({ req, res }) => {
    let rate;
    try {
      rate = await goldRate.get();
    } catch {
      throw new HttpError(503, 'Gold rate is unavailable right now');
    }
    json(req, res, 200, rate, publicCache(60, 600));
  });

  /* Daily snapshots for the chart on gold-rate.html: ?days=30|90|365. A rate
     is fetched first (best effort) so today's point exists. */
  router.get('/api/gold-rate/history', async ({ req, res, query }) => {
    try { await goldRate.get(); } catch { /* history still answers */ }
    json(req, res, 200, await goldRate.history(query.get('days')), publicCache(600, 3600));
  });

  router.post('/api/leads', async ({ req, res, body }) => {
    const name = leadText(body.name);
    if (!name || name.length > 120) throw new HttpError(400, 'Please enter your name (up to 120 characters)');
    const phone = leadText(body.phone);
    const digits = phone.replace(/\D/g, '');
    if (digits.length < 6 || digits.length > 20) throw new HttpError(400, 'Please enter a valid mobile number');
    const lead = { name, phone, when_pref: leadText(body.when ?? body.when_pref) };
    for (const k of LEAD_FIELDS) lead[k] = leadText(body[k]);
    await db.stmt(`INSERT INTO leads (created_at, name, phone, store, when_pref, product, code, collection, url,
      gclid, gbraid, wbraid, utm_source, utm_medium, utm_campaign, utm_term, utm_content, landing, user_agent)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      now(), lead.name, lead.phone, lead.store, lead.when_pref, lead.product, lead.code, lead.collection, lead.url,
      lead.gclid, lead.gbraid, lead.wbraid, lead.utm_source, lead.utm_medium, lead.utm_campaign, lead.utm_term,
      lead.utm_content, lead.landing, leadText(req.headers['user-agent']),
    );
    json(req, res, 201, { ok: true });
  }, { contentTypes: ['application/json', 'text/plain'], rateLimit: leadLimiter });
}

module.exports = { registerPublic, catalog, siteObject };
