/* Siroya photo compressor (site/admin/compress.html).
   Runs entirely in the browser: photos are decoded, scaled down, re-encoded
   and offered as downloads. Nothing is sent to the server. The only request
   is GET /api/catalog, to list collection names for file naming. */
(function () {
  "use strict";
  const $ = id => document.getElementById(id);
  const ui = { coll: $("coll"), kind: $("kind"), edge: $("edge"), q: $("q"), qv: $("qv"), fmt: $("fmt"),
    drop: $("drop"), pick: $("pick"), files: $("files"), list: $("list"), note: $("note"),
    bar: $("bar"), total: $("total"), clear: $("clear"), zip: $("zip") };

  let items = [];        // { id, file, kind, out: {blob, url, w, h, w0, h0, kept} | null, err, gen }
  let gen = 0;           // bumps on every settings change; stale results are dropped
  let nextId = 1;

  const kb = n => n >= 1048576 ? (n / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round(n / 1024)) + " KB";
  const isImage = f => /^image\//.test(f.type) || /\.(jpe?g|png|webp|gif|avif|heic|heif)$/i.test(f.name || "");
  const settings = () => ({ edge: +ui.edge.value, q: +ui.q.value / 100, type: ui.fmt.value });

  /* ---------- Collections for naming ---------- */
  fetch("/api/catalog", { headers: { Accept: "application/json" } })
    .then(r => r.ok ? r.json() : null)
    .then(d => {
      (d && Array.isArray(d.collections) ? d.collections : []).forEach(c => {
        const o = document.createElement("option"); o.value = c.slug; o.textContent = c.name; ui.coll.append(o);
      });
    })
    .catch(() => { /* naming by collection is optional */ });

  /* ---------- Compression ---------- */
  async function decode(file) {
    if ("createImageBitmap" in window) {
      try { return await createImageBitmap(file, { imageOrientation: "from-image" }); } catch (e) { /* fall back */ }
    }
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file), img = new Image();
      img.onload = () => { resolve(img); setTimeout(() => URL.revokeObjectURL(url), 5000); };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("unreadable")); };
      img.src = url;
    });
  }
  // Halve in steps first: a single big drawImage downscale looks soft and jagged.
  function drawScaled(ctx, src, w0, h0, w, h) {
    let cur = src, cw = w0, ch = h0;
    while (cw > w * 2) {
      const nw = Math.round(cw / 2), nh = Math.round(ch / 2);
      const c = document.createElement("canvas"); c.width = nw; c.height = nh;
      const x = c.getContext("2d"); x.imageSmoothingEnabled = true; x.imageSmoothingQuality = "high";
      x.drawImage(cur, 0, 0, nw, nh); cur = c; cw = nw; ch = nh;
    }
    ctx.drawImage(cur, 0, 0, w, h);
  }
  const toBlob = (canvas, type, q) => new Promise(r => canvas.toBlob(b => r(b), type, q));

  async function compress(file, s) {
    let src;
    try { src = await decode(file); }
    catch (e) { throw new Error(/heic|heif/i.test(file.type + file.name) ? "HEIC photos open in Safari only. Export as JPG, or use Safari." : "This file could not be read."); }
    const w0 = src.naturalWidth || src.width, h0 = src.naturalHeight || src.height;
    const scale = s.edge ? Math.min(1, s.edge / Math.max(w0, h0)) : 1;
    const w = Math.max(1, Math.round(w0 * scale)), h = Math.max(1, Math.round(h0 * scale));
    const canvas = document.createElement("canvas"); canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext("2d"); ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = "high";
    if (s.type === "image/jpeg") { ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, w, h); } // transparent PNG -> white, not black
    drawScaled(ctx, src, w0, h0, w, h);
    src.close && src.close();
    let blob = await toBlob(canvas, s.type, s.q);
    if (!blob || blob.type !== s.type) { // browser without WebP encoding
      ctx.globalCompositeOperation = "destination-over"; ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, w, h);
      blob = await toBlob(canvas, "image/jpeg", s.q);
    }
    if (!blob) throw new Error("This photo could not be processed.");
    // Already small and not resized: keep the original rather than make it bigger.
    const kept = scale === 1 && file.type === blob.type && file.size <= blob.size;
    if (kept) blob = file;
    return { blob, w, h, w0, h0, kept };
  }

  /* ---------- Queue (two at a time) ---------- */
  let running = 0; const queue = [];
  function enqueue(item) { queue.push(item); pump(); }
  function pump() {
    while (running < 2 && queue.length) {
      const item = queue.shift();
      if (!items.includes(item)) continue;
      const myGen = item.gen = gen;
      running++;
      compress(item.file, settings())
        .then(out => {
          if (myGen !== gen || !items.includes(item)) return;
          if (item.out) URL.revokeObjectURL(item.out.url);
          item.out = Object.assign(out, { url: URL.createObjectURL(out.blob) }); item.err = "";
        })
        .catch(e => { if (myGen === gen) { item.out = null; item.err = e.message; } })
        .finally(() => { running--; render(); pump(); });
    }
    render();
  }

  /* ---------- Naming ---------- */
  function names() {
    const coll = ui.coll.value, used = {};
    return items.map(it => {
      const kind = it.kind;
      const ext = it.out ? (it.out.blob.type === "image/webp" ? "webp" : it.out.blob.type === "image/png" ? "png" : "jpg") : "jpg";
      let base = coll ? `${coll}-${kind}` : (it.file.name || "photo").replace(/\.[^.]+$/, "").replace(/[^\w.-]+/g, "-").slice(0, 80) || "photo";
      const n = used[base] = (used[base] || 0) + 1;
      if (n > 1 || (coll && kind === "product")) base += `-${n}`;
      return `${base}.${ext}`;
    });
  }

  /* ---------- Render ---------- */
  function el(tag, attrs, ...kids) {
    const e = document.createElement(tag);
    for (const k in attrs || {}) {
      if (k === "text") e.textContent = attrs[k];
      else if (k.startsWith("on")) e.addEventListener(k.slice(2), attrs[k]);
      else if (attrs[k] != null) e.setAttribute(k, attrs[k]);
    }
    kids.forEach(c => c != null && e.append(c));
    return e;
  }
  function typeSelect(it, name) {
    const s = el("select", { class: "row-kind", "aria-label": `Photo type for ${name}` });
    [...ui.kind.options].forEach(o => s.append(el("option", { value: o.value, text: o.textContent })));
    s.value = it.kind;
    s.addEventListener("change", () => { it.kind = s.value; render(); });
    return s;
  }
  function render() {
    const nm = names();
    ui.list.replaceChildren(...items.map((it, i) => {
      const o = it.out, pending = !o && !it.err;
      const meta = it.err ? el("span", { class: "err", text: it.err })
        : pending ? el("span", { class: "meta", text: `Compressing... ${kb(it.file.size)}` })
        : el("span", { class: "meta" },
            `${o.w0}×${o.h0}, ${kb(it.file.size)} → ${o.w}×${o.h}, ${kb(o.blob.size)} `,
            o.kept ? el("span", { class: "saved", text: "(already small, kept as is)" })
              : el("span", { class: "saved", text: `(${Math.max(0, Math.round((1 - o.blob.size / it.file.size) * 100))}% smaller)` }));
      return el("li", { class: "row" },
        o ? el("img", { class: "thumb", src: o.url, alt: "" }) : el("div", { class: "thumb" }),
        el("div", { class: "info" }, el("div", { class: "name", text: nm[i] }), meta,
          ui.coll.value ? typeSelect(it, nm[i]) : null),
        el("div", { class: "acts" },
          o ? el("a", { class: "btn btn-secondary", href: o.url, download: nm[i], text: "Download" }) : null,
          el("button", { type: "button", class: "btn btn-secondary icon-btn", "aria-label": `Remove ${nm[i]}`, text: "✕", onclick: () => remove(it) })));
    }));
    const done = items.filter(it => it.out);
    ui.bar.hidden = !items.length;
    ui.note.hidden = !items.length || !!ui.coll.value;
    const before = done.reduce((a, it) => a + it.file.size, 0), after = done.reduce((a, it) => a + it.out.blob.size, 0);
    const busy = items.length - done.length - items.filter(it => it.err).length;
    ui.total.innerHTML = "";
    ui.total.append(el("b", { text: `${done.length} of ${items.length} ready` }),
      done.length ? ` · ${kb(before)} → ${kb(after)}` : "", busy ? ` · ${busy} working` : "");
    ui.zip.disabled = !done.length || busy > 0;
  }

  function add(files) {
    const list = [...files], ok = list.filter(isImage);
    ok.forEach(file => { const it = { id: nextId++, file, kind: ui.kind.value, out: null, err: "" }; items.push(it); enqueue(it); });
    if (ok.length < list.length) alert("Some files were skipped because they are not images.");
  }
  function remove(it) {
    if (it.out) URL.revokeObjectURL(it.out.url);
    items = items.filter(x => x !== it); render();
  }
  function reprocess() {
    gen++; queue.length = 0;
    items.forEach(it => { it.err = ""; enqueue(it); });
  }

  /* ---------- ZIP (stored, no extra compression: JPEG/WebP are already compressed) ---------- */
  const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  function crc32(u8) { let c = 0xFFFFFFFF; for (let i = 0; i < u8.length; i++) c = CRC[(c ^ u8[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
  async function makeZip(entries) {
    const enc = new TextEncoder(), parts = [], central = [];
    const d = new Date(), time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
    const date = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
    let offset = 0;
    for (const { name, blob } of entries) {
      const data = new Uint8Array(await blob.arrayBuffer()), nameB = enc.encode(name), crc = crc32(data);
      const lh = new DataView(new ArrayBuffer(30));
      lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true); lh.setUint16(8, 0, true);
      lh.setUint16(10, time, true); lh.setUint16(12, date, true); lh.setUint32(14, crc, true);
      lh.setUint32(18, data.length, true); lh.setUint32(22, data.length, true); lh.setUint16(26, nameB.length, true); lh.setUint16(28, 0, true);
      parts.push(lh, nameB, data);
      const ch = new DataView(new ArrayBuffer(46));
      ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x0800, true); ch.setUint16(10, 0, true);
      ch.setUint16(12, time, true); ch.setUint16(14, date, true); ch.setUint32(16, crc, true);
      ch.setUint32(20, data.length, true); ch.setUint32(24, data.length, true); ch.setUint16(28, nameB.length, true);
      ch.setUint32(42, offset, true);
      central.push(ch, nameB);
      offset += 30 + nameB.length + data.length;
    }
    const cdSize = central.reduce((a, p) => a + p.byteLength, 0);
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true); end.setUint16(8, entries.length, true); end.setUint16(10, entries.length, true);
    end.setUint32(12, cdSize, true); end.setUint32(16, offset, true);
    return new Blob([...parts, ...central, end], { type: "application/zip" });
  }

  /* ---------- Events ---------- */
  ui.pick.addEventListener("click", () => ui.files.click());
  ui.files.addEventListener("change", () => { add(ui.files.files); ui.files.value = ""; });
  const hasFiles = e => [...(e.dataTransfer && e.dataTransfer.types || [])].includes("Files");
  let depth = 0; // whole page is a drop target
  document.addEventListener("dragenter", e => { if (hasFiles(e)) { depth++; document.body.classList.add("over"); } });
  document.addEventListener("dragleave", e => { if (hasFiles(e) && --depth <= 0) { depth = 0; document.body.classList.remove("over"); } });
  document.addEventListener("dragover", e => { if (hasFiles(e)) e.preventDefault(); });
  document.addEventListener("drop", e => {
    if (!hasFiles(e)) return;
    e.preventDefault(); depth = 0; document.body.classList.remove("over");
    add(e.dataTransfer.files);
  });
  ui.q.addEventListener("input", () => { ui.qv.textContent = ui.q.value; });
  ui.q.addEventListener("change", reprocess);
  [ui.edge, ui.fmt].forEach(s => s.addEventListener("change", reprocess));
  ui.coll.addEventListener("change", render); // names only; ui.kind is the default for photos added next
  ui.clear.addEventListener("click", () => { items.forEach(it => it.out && URL.revokeObjectURL(it.out.url)); items = []; gen++; queue.length = 0; render(); });
  ui.zip.addEventListener("click", async () => {
    const nm = names(), entries = items.map((it, i) => it.out && { name: nm[i], blob: it.out.blob }).filter(Boolean);
    if (!entries.length) return;
    ui.zip.disabled = true;
    try {
      const zip = await makeZip(entries), url = URL.createObjectURL(zip);
      const a = el("a", { href: url, download: `${ui.coll.value || "siroya"}-photos.zip` });
      document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } finally { render(); }
  });
  render();
})();
