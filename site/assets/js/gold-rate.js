/* Gold rate page (gold-rate.html): today's rates per gram in AED with the
   change since the previous day, a history chart (inline SVG, no library)
   and the gold price alert sign-up. Data: /api/gold-rate (refreshed every
   minute while the tab is visible), /api/gold-rate/history?days=30|90|365,
   POST /api/gold-alerts. Styles: gold-rate.css. Every value put into markup
   goes through esc() or textContent. */
(function () {
  "use strict";
  const S = window.SIROYA || {};
  const $ = (q, el = document) => el.querySelector(q);
  const $$ = (q, el = document) => [...el.querySelectorAll(q)];
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const isNum = v => typeof v === "number" && isFinite(v);

  const KEYS = ["24k", "22k", "21k", "18k", "platinum"];
  const NAME = { "24k": "24K gold", "22k": "22K gold", "21k": "21K gold", "18k": "18K gold", platinum: "Platinum" };
  const TOLA_G = 11.6638;
  const RANGE = { gold: [50, 2000], platinum: [20, 2000] };
  const SVGNS = "http://www.w3.org/2000/svg";

  const fmt = (n, dp = 2) => Number(n).toLocaleString("en-AE", { minimumFractionDigits: dp, maximumFractionDigits: dp });
  const dubai = (d, opts) => new Intl.DateTimeFormat("en-GB", Object.assign({ timeZone: "Asia/Dubai" }, opts)).format(d);
  const dubaiDay = d => dubai(d, { year: "numeric", month: "2-digit", day: "2-digit" }).split("/").reverse().join("-");
  const dayLabel = (day, withYear) => new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "short", year: withYear ? "numeric" : undefined }).format(new Date(day + "T12:00:00Z"));

  let rate = null;          // last /api/gold-rate answer
  let metal = "24k";        // chart metal
  let days = 30;            // chart period
  const histCache = {};     // days -> history answer

  /* ---------------- Today's rates ---------------- */
  const cards = $("#gr-cards");
  const statusEl = $("#gr-status");

  function changeHtml(ch, from) {
    if (!isNum(ch)) return "";
    const since = from === dubaiDay(new Date(Date.now() - 864e5)) ? "since yesterday" : from ? `since ${esc(dayLabel(from))}` : "";
    const tail = since ? ` <span class="gr-since">${since}</span>` : "";
    if (ch === 0) return `<i class="ph ph-minus" aria-hidden="true"></i><span>No change${tail}</span>`;
    const up = ch > 0;
    return `<i class="ph ph-arrow-${up ? "up" : "down"}-right" aria-hidden="true"></i><span><span class="sr-only">${up ? "Up" : "Down"} </span>${up ? "+" : "&minus;"}${esc(fmt(Math.abs(ch)))}${tail}</span>`;
  }

  function showRates(d) {
    if (!d || !d.rates) return false;
    rate = d;
    KEYS.forEach(k => {
      const card = $(`.gr-card[data-k="${k}"]`, cards);
      if (!card) return;
      const v = d.rates[k];
      const has = isNum(v);
      card.classList.toggle("is-empty", !has);
      $("[data-v]", card).textContent = has ? fmt(v) : "–";
      $("[data-g10]", card).textContent = has ? `AED ${fmt(v * 10)}` : "–";
      $("[data-tola]", card).textContent = has ? `AED ${fmt(v * TOLA_G)}` : "–";
      const ch = d.change ? d.change[k] : null;
      const chEl = $("[data-ch]", card);
      chEl.className = "gr-ch" + (isNum(ch) ? (ch > 0 ? " up" : ch < 0 ? " down" : " flat") : "");
      chEl.innerHTML = has ? changeHtml(ch, d.change_from) : "Not available right now";
    });
    cards.removeAttribute("aria-busy");

    const t = new Date(d.updated);
    let when = "";
    if (!isNaN(t)) {
      const time = dubai(t, { hour: "2-digit", minute: "2-digit" });
      when = dubaiDay(t) === dubaiDay(new Date()) ? `Updated ${time}, Dubai time` : `Updated ${dubai(t, { day: "numeric", month: "short" })}, ${time}, Dubai time`;
    }
    $("[data-status]", statusEl).textContent = d.stale ? `${when}. The live feed is delayed, so this is the last known rate.` : when;
    statusEl.classList.toggle("is-stale", !!d.stale);
    statusEl.classList.toggle("is-manual", d.source === "manual");

    const manualToday = d.source === "manual" && !isNaN(t) && dubaiDay(t) === dubaiDay(new Date());
    const src = d.source === "manual"
      ? (manualToday ? "Rates set by Siroya Jewellers today." : `Rates set by Siroya Jewellers on ${dubai(t, { day: "numeric", month: "long" })}.`)
      : "Live international spot price converted at AED 3.6725 per USD.";
    $("#gr-source").textContent = `${src} Prices in our stores include making charges and VAT.`;
    targetHint();
    return true;
  }

  function ratesFailed() {
    if (rate) return;
    cards.removeAttribute("aria-busy");
    cards.classList.add("is-down");
    $("[data-status]", statusEl).textContent = "Today's rates are unavailable right now. Please message us on WhatsApp for the latest rate.";
    statusEl.classList.add("is-stale");
    $$(".gr-card [data-ch]", cards).forEach(el => { el.textContent = ""; });
  }

  function loadRate() {
    return fetch("/api/gold-rate", { headers: { Accept: "application/json" } })
      .then(r => (r.ok ? r.json() : null))
      .then(d => { if (!showRates(d)) ratesFailed(); })
      .catch(ratesFailed);
  }

  /* ---------------- History chart ---------------- */
  const plot = $("#gr-plot");
  const cap = $("#gr-chart-cap");

  function setPressed(group, attr, value) {
    $$(`button[${attr}]`, group).forEach(b => b.setAttribute("aria-pressed", String(b.getAttribute(attr) === String(value))));
  }
  $("#gr-metal").addEventListener("click", e => {
    const b = e.target.closest("button[data-metal]");
    if (!b) return;
    metal = b.dataset.metal;
    setPressed(e.currentTarget, "data-metal", metal);
    drawChart();
  });
  $("#gr-range").addEventListener("click", e => {
    const b = e.target.closest("button[data-days]");
    if (!b) return;
    days = Number(b.dataset.days);
    setPressed(e.currentTarget, "data-days", days);
    loadHistory();
  });

  function loadHistory() {
    const want = days;
    if (histCache[want]) { drawChart(); return Promise.resolve(); }
    plot.setAttribute("aria-busy", "true");
    return fetch(`/api/gold-rate/history?days=${want}`, { headers: { Accept: "application/json" } })
      .then(r => (r.ok ? r.json() : null))
      .then(d => { if (d && Array.isArray(d.points)) histCache[want] = d; })
      .catch(() => {})
      .then(() => { if (want === days) drawChart(); });
  }

  function el(name, attrs, text) {
    const n = document.createElementNS(SVGNS, name);
    for (const k in attrs) n.setAttribute(k, attrs[k]);
    if (text != null) n.textContent = text;
    return n;
  }

  function niceTicks(lo, hi, count) {
    const span = hi - lo || Math.abs(hi) || 1;
    const raw = span / count;
    const mag = Math.pow(10, Math.floor(Math.log10(raw)));
    const step = [1, 2, 2.5, 5, 10].map(m => m * mag).find(s => s >= raw) || raw;
    const start = Math.floor(lo / step) * step;
    const ticks = [];
    for (let v = start; v <= hi + step * 0.001; v += step) ticks.push(Math.round(v * 100) / 100);
    if (ticks[ticks.length - 1] < hi) ticks.push(Math.round((ticks[ticks.length - 1] + step) * 100) / 100);
    return ticks;
  }

  function drawChart() {
    plot.removeAttribute("aria-busy");
    const h = histCache[days];
    const pts = h ? h.points.filter(p => isNum(p[metal])) : [];
    plot.replaceChildren();
    const name = NAME[metal];

    if (!h) {
      plot.innerHTML = `<div class="gr-empty"><i class="ph ph-chart-line" aria-hidden="true"></i><p>The price history could not load right now. Please try again in a moment.</p></div>`;
      cap.textContent = "";
      return;
    }
    if (pts.length < 2) {
      const today = pts[0];
      plot.innerHTML = `<div class="gr-empty"><i class="ph ph-chart-line-up" aria-hidden="true"></i>
        <p><strong>History builds from today.</strong> We record one ${esc(name.toLowerCase())} rate each day, so this chart fills in day by day.</p>
        ${today ? `<p class="gr-empty-v">${esc(dayLabel(today.day, true))}: AED ${esc(fmt(today[metal]))} per gram</p>` : ""}</div>`;
      cap.textContent = "One rate a day, in AED per gram.";
      return;
    }

    const W = Math.max(280, Math.round(plot.clientWidth || 600));
    const H = W < 560 ? 230 : 320;
    const pad = { t: 18, r: 14, b: 30, l: W < 560 ? 46 : 58 };
    const vals = pts.map(p => p[metal]);
    let lo = Math.min(...vals), hi = Math.max(...vals);
    const margin = (hi - lo) * 0.12 || hi * 0.01 || 1;
    const ticks = niceTicks(lo - margin, hi + margin, 4);
    lo = ticks[0]; hi = ticks[ticks.length - 1];
    const t0 = Date.parse(pts[0].day), t1 = Date.parse(pts[pts.length - 1].day);
    const x = t => pad.l + (t1 === t0 ? (W - pad.l - pad.r) / 2 : (t - t0) / (t1 - t0) * (W - pad.l - pad.r));
    const y = v => pad.t + (1 - (v - lo) / (hi - lo || 1)) * (H - pad.t - pad.b);

    const first = vals[0], last = vals[vals.length - 1];
    const diff = last - first;
    const label = `${name} over the last ${days === 365 ? "year" : `${days} days`}: from AED ${fmt(first)} on ${dayLabel(pts[0].day, true)} to AED ${fmt(last)} on ${dayLabel(pts[pts.length - 1].day, true)}. Low ${fmt(Math.min(...vals))}, high ${fmt(Math.max(...vals))}.`;
    const svg = el("svg", { viewBox: `0 0 ${W} ${H}`, width: W, height: H, role: "img", "aria-label": label, class: "gr-svg" });
    const defs = el("defs");
    const grad = el("linearGradient", { id: "gr-fill", x1: "0", y1: "0", x2: "0", y2: "1" });
    grad.append(el("stop", { offset: "0%", "stop-color": "#B49151", "stop-opacity": "0.32" }), el("stop", { offset: "100%", "stop-color": "#B49151", "stop-opacity": "0" }));
    defs.append(grad);
    svg.append(defs);

    const grid = el("g", { class: "gr-grid", "aria-hidden": "true" });
    ticks.forEach(v => {
      const yy = Math.round(y(v)) + 0.5;
      grid.append(el("line", { x1: pad.l, x2: W - pad.r, y1: yy, y2: yy }));
      grid.append(el("text", { x: pad.l - 8, y: yy + 4, "text-anchor": "end" }, fmt(v, v % 1 ? 2 : 0)));
    });
    // Date labels: first, middle, last
    const idx = pts.length > 2 ? [0, Math.floor((pts.length - 1) / 2), pts.length - 1] : [0, pts.length - 1];
    const withYear = days === 365;
    idx.forEach((i, n) => {
      grid.append(el("text", { x: x(Date.parse(pts[i].day)), y: H - 8, "text-anchor": n === 0 ? "start" : n === idx.length - 1 ? "end" : "middle" }, dayLabel(pts[i].day, withYear)));
    });
    svg.append(grid);

    const line = pts.map((p, i) => `${i ? "L" : "M"}${x(Date.parse(p.day)).toFixed(1)},${y(p[metal]).toFixed(1)}`).join("");
    const base = (H - pad.b).toFixed(1);
    svg.append(el("path", { d: `${line}L${x(t1).toFixed(1)},${base}L${x(t0).toFixed(1)},${base}Z`, fill: "url(#gr-fill)", class: "gr-area" }));
    const path = el("path", { d: line, class: "gr-line", fill: "none" });
    svg.append(path);
    const lx = x(t1), ly = y(last);
    svg.append(el("circle", { cx: lx, cy: ly, r: 4.5, class: "gr-last" }));

    // Hover / touch read-out
    const focus = el("g", { class: "gr-focus", "aria-hidden": "true", visibility: "hidden" });
    const fLine = el("line", { y1: pad.t, y2: H - pad.b });
    const fDot = el("circle", { r: 4.5 });
    focus.append(fLine, fDot);
    svg.append(focus);
    const tip = document.createElement("div");
    tip.className = "gr-tip";
    tip.hidden = true;
    plot.append(svg, tip);

    const xs = pts.map(p => x(Date.parse(p.day)));
    function show(clientX) {
      const r = svg.getBoundingClientRect();
      const sx = (clientX - r.left) * (W / r.width);
      let i = 0;
      for (let j = 1; j < xs.length; j++) if (Math.abs(xs[j] - sx) < Math.abs(xs[i] - sx)) i = j;
      const p = pts[i];
      const px = xs[i], py = y(p[metal]);
      fLine.setAttribute("x1", px); fLine.setAttribute("x2", px);
      fDot.setAttribute("cx", px); fDot.setAttribute("cy", py);
      focus.setAttribute("visibility", "visible");
      tip.hidden = false;
      tip.innerHTML = `<b>AED ${esc(fmt(p[metal]))}</b><span>${esc(dayLabel(p.day, true))}${p.source === "manual" ? ", set by Siroya" : ""}</span>`;
      const scale = r.width / W;
      const left = Math.min(Math.max(px * scale - tip.offsetWidth / 2, 0), r.width - tip.offsetWidth);
      tip.style.left = `${left}px`;
      tip.style.top = `${Math.max(py * scale - tip.offsetHeight - 12, 0)}px`;
    }
    function hide() { focus.setAttribute("visibility", "hidden"); tip.hidden = true; }
    svg.addEventListener("pointermove", e => show(e.clientX));
    svg.addEventListener("pointerdown", e => show(e.clientX));
    svg.addEventListener("pointerleave", hide);

    if (!reduce && "getTotalLength" in path) {
      const len = path.getTotalLength();
      path.style.strokeDasharray = `${len}`;
      path.style.strokeDashoffset = `${len}`;
      requestAnimationFrame(() => { path.classList.add("draw"); path.style.strokeDashoffset = "0"; });
    }

    const sign = diff > 0 ? "up" : diff < 0 ? "down" : "unchanged";
    cap.innerHTML = `${esc(name)}, AED per gram, one rate a day. ${sign === "unchanged" ? "Unchanged" : `${sign === "up" ? "Up" : "Down"} <b class="${sign}">${esc(fmt(Math.abs(diff)))}</b>`} over ${days === 365 ? "the year" : `${days} days`}${pts.length < days * 0.8 ? ` (${pts.length} days recorded so far)` : ""}.`;
  }

  let rw = 0;
  if ("ResizeObserver" in window) {
    new ResizeObserver(entries => {
      const w = Math.round(entries[0].contentRect.width);
      if (Math.abs(w - rw) > 8) { rw = w; if (histCache[days]) drawChart(); }
    }).observe(plot);
  }

  /* ---------------- Price alert ---------------- */
  const form = $("#gr-form");
  const done = $("#gr-done");
  const btn = $(".gr-submit", form);
  const formErr = $("#ga-form-err");
  const metalSel = $("#ga-metal");
  const target = $("#ga-target");

  function targetHint() {
    const k = metalSel.value;
    const v = rate && rate.rates ? rate.rates[k] : null;
    $("#ga-target-hint").textContent = isNum(v) ? `Today: AED ${fmt(v)} per gram` : "";
    if (isNum(v)) target.placeholder = fmt(v).replace(/,/g, "");
  }
  metalSel.addEventListener("change", targetHint);

  function fieldErr(name, msg) {
    const map = { name: "ga-name", mobile: "ga-mobile", email: "ga-email", metal: "ga-metal", target: "ga-target", channel: "ga-channel", direction: "ga-channel", consent: "ga-consent" };
    const id = map[name];
    if (!id) return false;
    const err = $(`#${id}-err`);
    const input = $(`#${id}`);
    const wrap = input ? input.closest(".field, .gr-consent") : err.closest("fieldset");
    if (err) err.textContent = msg || "";
    if (wrap) wrap.classList.toggle("invalid", !!msg);
    if (input) msg ? input.setAttribute("aria-invalid", "true") : input.removeAttribute("aria-invalid");
    return true;
  }
  function clearErrs() {
    ["name", "mobile", "email", "metal", "target", "channel", "consent"].forEach(n => fieldErr(n, ""));
    $$(".gr-choice", form).forEach(f => f.classList.remove("invalid"));
    formErr.hidden = true;
  }
  form.addEventListener("input", e => {
    const f = e.target.closest(".field.invalid, .gr-consent.invalid");
    if (f) { f.classList.remove("invalid"); const er = $(".err", f); if (er) er.textContent = ""; e.target.removeAttribute("aria-invalid"); }
  });

  function validate(d) {
    const errs = [];
    if (!d.name) errs.push(["name", "Please enter your name."]);
    const digits = d.mobile.replace(/\D/g, "");
    if (digits.length < 7 || digits.length > 15 || /[^\d\s()+.-]/.test(d.mobile)) errs.push(["mobile", "Please enter your mobile number, with the country code."]);
    if (d.email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(d.email)) errs.push(["email", "Please check your email address."]);
    if (d.channel === "email" && !d.email) errs.push(["email", "Please enter your email address so we can email you."]);
    const [lo, hi] = d.metal === "platinum" ? RANGE.platinum : RANGE.gold;
    const n = Number(d.target);
    if (!/^\d+(\.\d+)?$/.test(d.target) || !(n >= lo && n <= hi)) errs.push(["target", `Please enter a price between ${lo} and ${hi} AED per gram.`]);
    if (!d.consent) errs.push(["consent", "Please tick the box so we may contact you about this alert."]);
    return errs;
  }

  form.addEventListener("submit", e => {
    e.preventDefault();
    clearErrs();
    const fd = new FormData(form);
    const d = {
      name: String(fd.get("name") || "").trim(),
      mobile: String(fd.get("mobile") || "").trim(),
      email: String(fd.get("email") || "").trim(),
      metal: String(fd.get("metal") || ""),
      target: String(fd.get("target") || "").trim().replace(/,/g, ""),
      direction: String(fd.get("direction") || "below"),
      channel: String(fd.get("channel") || "whatsapp"),
      consent: $("#ga-consent").checked,
      website: String(fd.get("website") || ""),
    };
    const errs = validate(d);
    if (errs.length) {
      errs.forEach(([f, m]) => fieldErr(f, m));
      const firstId = { name: "ga-name", mobile: "ga-mobile", email: "ga-email", target: "ga-target", consent: "ga-consent" }[errs[0][0]];
      if (firstId) $(`#${firstId}`).focus();
      return;
    }
    btn.disabled = true;
    $("[data-label]", btn).textContent = "Setting your alert…";
    fetch("/api/gold-alerts", { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify(Object.assign({}, d, { target: Number(d.target) })) })
      .then(r => r.json().catch(() => ({})).then(body => ({ ok: r.ok, status: r.status, body })))
      .then(({ ok, status, body }) => {
        if (!ok) {
          const msg = (body && body.error) || (status === 429 ? "Too many sign-ups from this connection. Please try again in a few minutes." : "Something went wrong. Please try again.");
          if (!(body && body.field && fieldErr(body.field, msg))) { formErr.textContent = msg; formErr.hidden = false; }
          return;
        }
        const ch = { whatsapp: "on WhatsApp", sms: "by SMS", email: "by email" }[d.channel];
        const dir = d.direction === "below" ? "at or below" : "at or above";
        let text = `We will contact you ${ch} when ${NAME[d.metal]} is ${dir} AED ${fmt(Number(d.target))} per gram.`;
        if (body && body.reached && isNum(body.current)) text += ` It is already there today, at AED ${fmt(body.current)}, so expect to hear from us soon.`;
        else text += " Our team sends alerts by hand, during store hours.";
        $("[data-done-text]", done).textContent = text;
        form.hidden = true;
        done.hidden = false;
        done.focus({ preventScroll: true });
        if (window.dataLayer) window.dataLayer.push({ event: "gold_alert_signup", metal: d.metal, channel: d.channel });
      })
      .catch(() => { formErr.textContent = "Could not reach our server. Please check your connection and try again."; formErr.hidden = false; })
      .then(() => { btn.disabled = false; $("[data-label]", btn).textContent = "Set my alert"; });
  });

  $("#gr-again").addEventListener("click", () => {
    target.value = "";
    $("#ga-consent").checked = false;
    done.hidden = true;
    form.hidden = false;
    target.focus();
  });

  /* ---------------- WhatsApp CTA follows the live site number ---------------- */
  function syncWa() {
    const n = String((S.site && S.site.whatsapp) || "").replace(/\D/g, "");
    if (n) $("#gr-wa").href = `https://wa.me/${n}?text=${encodeURIComponent("Hello Siroya Jewellers, I saw today's gold rate on your website and would like to know more.")}`;
  }
  syncWa();
  const root = document.documentElement;
  if (!root.dataset.catalog && "MutationObserver" in window) {
    const mo = new MutationObserver(() => { if (root.dataset.catalog) { mo.disconnect(); syncWa(); } });
    mo.observe(root, { attributes: true, attributeFilter: ["data-catalog"] });
  }

  /* ---------------- Start ---------------- */
  if (!window.fetch || location.protocol === "file:") { ratesFailed(); plot.removeAttribute("aria-busy"); return; }
  loadRate().then(loadHistory);
  setInterval(() => { if (!document.hidden) loadRate(); }, 60000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden && rate && Date.now() - Date.parse(rate.updated) > 60000) loadRate(); });
})();
