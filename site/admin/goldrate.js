/* Siroya admin: Gold rate.
   What the website shows as today's rate in Dubai beside the live spot price,
   the day's DGJG rates typed by the team (the override), and the gold price
   alert sign-ups. Nothing is sent to customers automatically: the team
   follows up by hand and marks each alert as contacted. */
import { h, fill, icon, iconBtn, api, toast, toastError, confirmDialog, pageHead, emptyState, errorState, skel,
  skeletonList, card, nextId, plural, fmtDate, timeAgo, switchEl } from "./lib.js";
import { leadContact } from "./more.js";

const KEYS = ["24k", "22k", "21k", "18k", "platinum"];
const LABEL = { "24k": "24K gold", "22k": "22K gold", "21k": "21K gold", "18k": "18K gold", platinum: "Platinum" };
const SHORT = { "24k": "24K", "22k": "22K", "21k": "21K", "18k": "18K", platinum: "Platinum" };
const CHANNEL = { whatsapp: "WhatsApp", sms: "SMS", email: "Email" };
const ALERTS_PER = 25;
const WARN_DIFF = 0.15; // ask before saving a typed rate this far from spot

const isNum = v => typeof v === "number" && Number.isFinite(v);
const aed = v => isNum(v) ? v.toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "–";
const signed = v => !isNum(v) ? "–" : (v > 0 ? "+" : v < 0 ? "−" : "") + aed(Math.abs(v));
const ageText = hours => hours < 1 ? "less than an hour ago" : hours < 48 ? `${plural(Math.floor(hours), "hour")} ago` : `${plural(Math.floor(hours / 24), "day")} ago`;
const dubaiTime = iso => {
  const t = new Date(iso);
  return isNaN(t) ? "" : new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Dubai", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(t);
};

export async function goldRateView(ctx) {
  const viewBtn = h("a", { class: "btn btn-secondary", href: "../gold-rate.html", target: "_blank", rel: "noopener" }, icon("arrow-square-out"), h("span", { text: "View page" }));
  const ratesBox = h("div", { class: "gr-rates-box", role: "status", "aria-label": "Loading" }, Array.from({ length: 5 }, () => h("div", { class: "skel-item" }, h("div", { class: "skel-lines" }, skel("l1"), skel("l2")))));
  const overrideBox = h("div");
  const alertsBox = h("section", { class: "gr-alerts", "aria-labelledby": "gr-alerts-t" });
  ctx.root.append(
    pageHead({ title: "Gold rate", subtitle: "The rate shown across the website and on the Gold rate page, the live spot price beside it, and price alert sign-ups.", actions: [viewBtn] }),
    h("div", { class: "gr-grid" },
      h("section", { class: "card" }, h("div", { class: "card-head" }, h("h2", { class: "card-title", text: "Rates now (AED per gram)" })), ratesBox),
      overrideBox),
    alertsBox);

  let tracker = () => false;
  ctx.guard(() => tracker());

  /* ---------------- Rates and override ---------------- */
  function paint(st) {
    paintRates(st);
    paintOverride(st);
  }

  function paintRates(st) {
    const s = st.served, sp = st.spot;
    if (!s && !sp) {
      fill(ratesBox, h("p", { class: "note" }, icon("warning-circle"), ` No rate can be fetched right now (${st.served_error || st.spot_error || "feed unavailable"}). The website hides the rate bar until it is back.`));
      return;
    }
    const manual = s?.source === "manual";
    const head = h("div", { class: "gr-src" },
      manual ? h("span", { class: "chip chip-draft" }, icon("pencil-simple"), "Set by the team") : h("span", { class: "chip chip-active" }, icon("broadcast"), "Live spot"),
      s ? h("span", { class: "muted small", text: `Updated ${dubaiTime(s.updated)} Dubai time` }) : null,
      s?.stale ? h("span", { class: "chip chip-archived" }, icon("clock-countdown"), "Feed delayed, last known rate") : null);
    const table = h("table", { class: "gr-table" },
      h("thead", null, h("tr", null,
        h("th", { scope: "col", text: "" }),
        h("th", { scope: "col", text: "Website shows" }),
        h("th", { scope: "col", text: "Live spot" }),
        h("th", { scope: "col", text: s?.change_from ? `Change since ${fmtDate(s.change_from + "T12:00:00Z", false).replace(/ \d{4}$/, "")}` : "Change" }))),
      h("tbody", null, KEYS.map(k => {
        const v = s?.rates?.[k], spotV = sp?.rates?.[k], basis = s?.basis?.[k];
        const ch = s?.change?.[k];
        return h("tr", null,
          h("th", { scope: "row", text: LABEL[k] }),
          h("td", null, h("strong", { text: aed(v) }),
            manual && basis ? h("span", { class: "gr-basis muted small", text: basis === "manual" ? "typed" : basis === "derived" ? "from 24K" : "spot" }) : null),
          h("td", { class: "muted", text: aed(spotV) }),
          h("td", { class: ["gr-ch", isNum(ch) && (ch > 0 ? "up" : ch < 0 ? "down" : "flat")], text: signed(ch) }));
      })));
    fill(ratesBox, head, h("div", { class: "gr-table-wrap" }, table),
      st.spot_error ? h("p", { class: "note" }, icon("info"), " Live spot is unavailable right now: ", st.spot_error) : null,
      sp?.platinum_stale ? h("p", { class: "note" }, icon("info"), " The platinum feed did not answer; its last known price is shown.") : null,
      h("p", { class: "hint gr-foot", text: "Spot is the international price converted at AED 3.6725 per US dollar. Store prices add making charges and VAT." }));
    ratesBox.removeAttribute("role"); ratesBox.removeAttribute("aria-label");
  }

  function paintOverride(st) {
    const ov = st.override;
    const sp = st.spot?.rates || {};
    const [gLo, gHi] = st.ranges?.gold || [50, 2000];
    const [pLo, pHi] = st.ranges?.platinum || [20, 2000];
    const inputs = {};
    const fields = KEYS.map(k => {
      const id = nextId("gr");
      const input = h("input", { id, name: k, type: "text", inputmode: "decimal", autocomplete: "off", placeholder: isNum(sp[k]) ? aed(sp[k]).replace(/,/g, "") : "", "aria-describedby": `${id}-h` });
      input.value = isNum(ov?.rates?.[k]) ? String(ov.rates[k]) : "";
      inputs[k] = input;
      return h("div", { class: "field gr-field" },
        h("div", { class: "label-row" }, h("label", { for: id, text: SHORT[k] })),
        h("div", { class: "affix" }, h("span", { class: "prefix", text: "AED" }), input),
        h("p", { class: "hint", id: `${id}-h`, text: isNum(sp[k]) ? `Spot ${aed(sp[k])}` : "" }));
    });
    const noteId = nextId("gr-note");
    const note = h("input", { id: noteId, name: "note", type: "text", maxlength: 200, autocomplete: "off", placeholder: "e.g. DGJG morning rate" });
    note.value = ov?.note || "";
    const err = h("p", { class: "field-err", role: "alert", hidden: true });
    const saveBtn = h("button", { type: "submit", class: "btn btn-primary" }, icon("check"), h("span", { class: "lbl", text: ov ? "Update rates" : "Use these rates" }));
    const clearBtn = ov ? h("button", { type: "button", class: "btn btn-danger-ghost", onclick: clearOverride }, icon("arrow-counter-clockwise"), "Back to live spot") : null;

    const values = () => Object.fromEntries([...KEYS.map(k => [k, inputs[k].value.trim()]), ["note", note.value.trim()]]);
    const base = JSON.stringify(values());
    tracker = () => JSON.stringify(values()) !== base;

    const statusLine = ov
      ? h("div", { class: ["gr-ov-state", ov.old && "is-old"], role: ov.old ? "alert" : null },
        icon(ov.old ? "warning" : "clock"),
        h("div", null,
          h("strong", { text: ov.old ? `These rates were set ${ageText(ov.age_hours)}` : `Set ${ageText(ov.age_hours)}` }),
          h("span", { class: "small", text: ov.old
            ? ` (${dubaiTime(ov.set_at)}, Dubai time). They stay on the website until you change them. Type today's DGJG rates, or go back to live spot.`
            : ` (${dubaiTime(ov.set_at)}, Dubai time). Shown on the website until you change or clear them.` })))
      : h("p", { class: "muted small gr-ov-state is-off" }, icon("broadcast"), " The website shows the live spot price. Type the day's rates below to show those instead.");

    const form = h("form", { class: "card gr-ov", novalidate: true },
      h("h2", { class: "card-title", text: "Today's DGJG rates" }),
      h("p", { class: "muted small card-sub", text: "Dubai Gold & Jewellery Group retail rates, AED per gram. Fill in any you have: a blank karat is worked out from 24K by gold content (or from spot if 24K is blank too); blank platinum uses spot." }),
      statusLine,
      h("div", { class: "gr-fields" }, fields),
      h("div", { class: "field" }, h("div", { class: "label-row" }, h("label", { for: noteId }, "Note", h("span", { class: "opt", text: " (optional, admin only)" }))), note),
      err,
      h("div", { class: "row-gap gr-actions" }, saveBtn, clearBtn));

    form.addEventListener("submit", async e => {
      e.preventDefault();
      err.hidden = true;
      const v = values();
      const typed = KEYS.filter(k => v[k]);
      if (!typed.length) { showErr("Type at least one rate, or use Back to live spot."); inputs["24k"].focus(); return; }
      for (const k of typed) {
        const n = Number(v[k].replace(/,/g, ""));
        const [lo, hi] = k === "platinum" ? [pLo, pHi] : [gLo, gHi];
        if (!/^\d+(\.\d+)?$/.test(v[k].replace(/,/g, "")) || !(n >= lo && n <= hi)) { showErr(`${SHORT[k]}: enter a price between ${lo} and ${hi} AED per gram, for example 412.50.`); inputs[k].focus(); return; }
        v[k] = n;
      }
      const far = typed.filter(k => isNum(sp[k]) && Math.abs(v[k] - sp[k]) / sp[k] > WARN_DIFF);
      if (far.length && !(await confirmDialog({
        title: "Check these rates",
        message: `${far.map(k => `${SHORT[k]} ${aed(v[k])}`).join(", ")} ${far.length === 1 ? "is" : "are"} more than ${WARN_DIFF * 100}% away from the live spot price. Use ${far.length === 1 ? "it" : "them"} anyway?`,
        confirmLabel: "Use these rates"
      }))) return;
      saveBtn.disabled = true; saveBtn.querySelector(".lbl").textContent = "Saving…";
      try {
        const body = { note: v.note };
        for (const k of typed) body[k] = v[k];
        const st2 = await api("/gold-rate/override", { method: "PUT", body });
        if (!ctx.alive()) return;
        toast("The website now shows these rates");
        paint(st2);
        loadAlerts();
      } catch (e2) {
        saveBtn.disabled = false; saveBtn.querySelector(".lbl").textContent = ov ? "Update rates" : "Use these rates";
        if (e2.status === 400) showErr(e2.message); else toastError(e2);
      }
    });
    function showErr(msg) { err.replaceChildren(icon("warning-circle"), document.createTextNode(" " + msg)); err.hidden = false; }
    fill(overrideBox, form);
  }

  async function clearOverride() {
    if (!(await confirmDialog({ title: "Go back to live spot?", message: "The website will show the live international spot price again, converted to AED. The typed rates are removed.", confirmLabel: "Back to live spot" }))) return;
    try {
      const st = await api("/gold-rate/override", { method: "DELETE" });
      if (!ctx.alive()) return;
      toast("The website shows the live spot price again");
      paint(st);
      loadAlerts();
    } catch (e) { toastError(e); }
  }

  /* ---------------- Alerts ---------------- */
  let page = 1;
  let filter = "all";
  const filterSel = h("select", { id: "gr-filter", class: "gr-filter", "aria-label": "Show alerts" },
    [["all", "All alerts"], ["open", "Not contacted yet"], ["contacted", "Contacted"]].map(([v, t]) => h("option", { value: v, text: t })));
  filterSel.addEventListener("change", () => { filter = filterSel.value; page = 1; loadAlerts(); });
  const summary = h("p", { class: "muted small gr-al-sum" });
  const list = h("div", { class: "list-box" }, skeletonList(4));
  const pager = h("nav", { class: "pager", "aria-label": "Alert pages" });
  alertsBox.append(
    h("div", { class: "gr-al-head" },
      h("div", null, h("h2", { id: "gr-alerts-t", class: "gr-al-title", text: "Price alerts" }),
        h("p", { class: "muted small", text: "Sign-ups from the Gold rate page, newest first. Nothing is sent automatically: contact people yourself on their chosen channel, then mark them as contacted." })),
      filterSel),
    summary, list, pager);

  async function loadAlerts() {
    list.setAttribute("aria-busy", "true");
    try {
      const r = await api("/gold-alerts", { query: { page, per: ALERTS_PER, status: filter } });
      if (!ctx.alive()) return;
      const items = r.items || [];
      const total = Number(r.total || 0);
      const c = r.counts || {};
      fill(summary, c.total ? `${plural(c.total, "alert")}, ${c.open || 0} not contacted yet` : "",
        c.reached_open ? h("span", { class: "chip chip-reached" }, icon("target"), `${c.reached_open} reached and waiting`) : null);
      if (!items.length && page > 1 && total > 0) { page = 1; return loadAlerts(); }
      if (!items.length) {
        fill(list, emptyState(filter === "all"
          ? { icon: "bell-ringing", title: "No price alerts yet", text: "When someone asks to be told about a gold or platinum price on the Gold rate page, they appear here.", action: { label: "Open the Gold rate page", icon: "arrow-square-out", href: "../gold-rate.html" } }
          : { icon: "bell-ringing", title: filter === "open" ? "Everyone has been contacted" : "No contacted alerts yet" }));
        pager.replaceChildren();
        return;
      }
      fill(list,
        h("div", { class: "gr-ahead", "aria-hidden": "true" }, ["Received", "Name and contact", "Alert", "Rate now", "Contacted", ""].map(t => h("span", { text: t }))),
        h("ul", { class: "gr-alist" }, items.map(alertRow)));
      const pages = Math.max(1, Math.ceil(total / ALERTS_PER));
      const from = (page - 1) * ALERTS_PER + 1, to = Math.min(total, page * ALERTS_PER);
      fill(pager,
        h("span", { class: "muted", text: `Showing ${from} to ${to} of ${plural(total, "alert")}` }),
        pages > 1 ? h("div", { class: "pager-btns" },
          h("button", { type: "button", class: "btn btn-secondary btn-sm", disabled: page <= 1, onclick: () => { page--; loadAlerts(); } }, icon("caret-left"), "Newer"),
          h("span", { class: "muted small", text: `Page ${page} of ${pages}` }),
          h("button", { type: "button", class: "btn btn-secondary btn-sm", disabled: page >= pages, onclick: () => { page++; loadAlerts(); } }, "Older", icon("caret-right"))) : null);
    } catch (e) { if (ctx.alive() && e.status !== 401) { fill(list, errorState(e, loadAlerts)); pager.replaceChildren(); } }
    finally { list.removeAttribute("aria-busy"); }
  }

  function alertRow(a) {
    const dir = a.direction === "below" ? "at or below" : "at or above";
    const email = a.email ? h("a", { class: "link gr-mail", href: `mailto:${a.email}`, text: a.email }) : null;
    const sw = switchEl({ label: a.contacted ? "Contacted" : "Not yet", small: true, checked: a.contacted, ariaLabel: `Contacted ${a.name}`,
      onChange: async (on, input) => {
        input.disabled = true;
        try {
          const out = await api(`/gold-alerts/${a.id}`, { method: "PUT", body: { contacted: on } });
          Object.assign(a, out);
          sw.wrap.querySelector(".sw-label").textContent = on ? "Contacted" : "Not yet";
          row.classList.toggle("is-done", on);
          toast(on ? `${a.name} marked as contacted` : `${a.name} marked as not contacted`);
          loadAlerts(); // counts and the filtered list follow
        } catch (e) { input.checked = !on; toastError(e); }
        finally { input.disabled = false; }
      } });
    const row = h("li", { class: ["gr-arow", a.contacted && "is-done", a.reached && "is-reached"] },
      h("div", { class: "ga-date" }, h("time", { datetime: a.created_at || "", title: fmtDate(a.created_at), text: timeAgo(a.created_at) })),
      h("div", { class: "ga-who" }, h("strong", { text: a.name || "No name" }),
        leadContact({ name: a.name, phone: a.phone }), email,
        h("span", { class: "muted small" }, "Prefers ", h("strong", { text: CHANNEL[a.channel] || a.channel }))),
      h("div", { class: "ga-what" }, h("span", null, h("strong", { text: SHORT[a.metal] || a.metal }), ` ${dir} AED ${aed(a.target)}`),
        h("span", { class: "muted small", text: isNum(a.rate_at_signup) ? `Rate when signed up: ${aed(a.rate_at_signup)}` : "" })),
      h("div", { class: "ga-now" },
        h("span", { text: isNum(a.current) ? `AED ${aed(a.current)}` : "–" }),
        a.reached ? h("span", { class: "chip chip-reached" }, icon("target"), "Target reached") : h("span", { class: "muted small", text: "Not reached yet" })),
      h("div", { class: "ga-done" }, sw.wrap),
      h("div", { class: "ga-act" }, iconBtn("trash", `Delete the alert from ${a.name}`, async () => {
        if (!(await confirmDialog({ title: `Delete ${a.name}'s alert?`, message: "Their name, number and consent record are removed. This cannot be undone.", confirmLabel: "Delete alert", danger: true, icon: "trash" }))) return;
        try { await api(`/gold-alerts/${a.id}`, { method: "DELETE" }); toast("Alert deleted"); loadAlerts(); }
        catch (e) { toastError(e); }
      }, { class: "danger" })));
    return row;
  }

  /* ---------------- Load ---------------- */
  const [st] = await Promise.allSettled([api("/gold-rate"), loadAlerts()]);
  if (!ctx.alive()) return;
  if (st.status === "fulfilled") paint(st.value);
  else if (st.reason?.status !== 401) fill(ratesBox, errorState(st.reason, () => api("/gold-rate").then(paint).catch(toastError)));
}
