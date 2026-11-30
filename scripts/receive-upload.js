'use strict';
/* Large-file receiver for the local network.
   Open the printed link on another computer on the same Wi-Fi, pick or drop
   files (any size, e.g. a 14 GB ZIP), and they are written straight to disk
   here. Files travel in 16 MB pieces; if the connection drops, the page
   retries, and picking the same file again after a reload resumes from where
   it stopped.

   Run:  node scripts/receive-upload.js [--port=5174] [--dir=~/Downloads/siroya-incoming]
   Nothing here is part of the website or its backend. Zero dependencies. */
const http = require('node:http');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');

const arg = name => { const m = process.argv.find(a => a.startsWith(`--${name}=`)); return m && m.slice(name.length + 3); };
const PORT = +(arg('port') || 5174);
const DIR = path.resolve((arg('dir') || '~/Downloads/siroya-incoming').replace(/^~(?=$|\/)/, os.homedir()));
const MAX_CHUNK = 64 * 1024 * 1024;
const RESERVE = 1024 * 1024 * 1024; // keep 1 GB free on the disk

fs.mkdirSync(DIR, { recursive: true });
// The link carries a key so only people given the link can upload. It is kept
// in the folder so the link survives a restart mid-upload.
const KEY_FILE = path.join(DIR, '.upload-key');
let KEY;
try { KEY = fs.readFileSync(KEY_FILE, 'utf8').trim(); } catch { /* first run */ }
if (!/^[a-f0-9]{24}$/.test(KEY || '')) { KEY = crypto.randomBytes(12).toString('hex'); fs.writeFileSync(KEY_FILE, KEY, { mode: 0o600 }); }

function lanAddresses() {
  return Object.values(os.networkInterfaces()).flat()
    .filter(a => a && a.family === 'IPv4' && !a.internal).map(a => a.address);
}
function safeName(raw) {
  let n = path.basename(String(raw || '')).replace(/[\u0000-\u001f<>:"/\\|?*]+/g, '_').trim();
  n = n.replace(/^\.+/, '');
  return n.slice(0, 200) || 'upload.bin';
}
const partPath = (name, size) => path.join(DIR, `.${name}.${size}.part`);
async function sizeOf(p) { try { return (await fsp.stat(p)).size; } catch { return 0; } }
async function exists(p) { try { await fsp.access(p); return true; } catch { return false; } }
async function freeBytes() { const s = await fsp.statfs(DIR); return s.bavail * s.bsize; }
async function finalPath(name) {
  const ext = path.extname(name), base = name.slice(0, name.length - ext.length);
  let p = path.join(DIR, name), i = 2;
  while (await exists(p)) p = path.join(DIR, `${base} (${i++})${ext}`);
  return p;
}
const fmt = n => n >= 1073741824 ? (n / 1073741824).toFixed(2) + ' GB' : (n / 1048576).toFixed(1) + ' MB';

function send(res, status, body, type = 'application/json; charset=utf-8') {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.end(typeof body === 'string' ? body : JSON.stringify(body));
}

const locks = new Set(); // one writer per file at a time

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const keyOk = url.searchParams.get('k') === KEY;
  // One line per page visit / status check (not per piece) so a failed visit is easy to spot.
  if (url.pathname !== '/chunk') {
    const who = String(req.socket.remoteAddress || '').replace(/^::ffff:/, '');
    res.on('finish', () => console.log(`${new Date().toLocaleTimeString()} ${who} ${req.method} ${url.pathname} ${res.statusCode}${keyOk ? '' : ' (no/wrong key)'}`));
  }
  try {
    if (req.method === 'GET' && url.pathname === '/') {
      if (!keyOk) return send(res, 403, 'This link is missing its key. Use the full link shown on the receiving computer.', 'text/plain; charset=utf-8');
      return send(res, 200, PAGE, 'text/html; charset=utf-8');
    }
    if (!keyOk) return send(res, 403, { error: 'Wrong or missing key.' });
    const name = safeName(url.searchParams.get('name'));
    const size = Number(url.searchParams.get('size'));
    if (!Number.isSafeInteger(size) || size < 0) return send(res, 400, { error: 'Bad size.' });
    const part = partPath(name, size);

    if (req.method === 'GET' && url.pathname === '/status') {
      return send(res, 200, { received: await sizeOf(part), free: await freeBytes() });
    }

    if (req.method === 'PUT' && url.pathname === '/chunk') {
      const offset = Number(url.searchParams.get('offset'));
      const len = Number(req.headers['content-length']);
      if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(len) || len < 0 || len > MAX_CHUNK || offset + len > size) {
        req.resume(); return send(res, 400, { error: 'Bad piece.' });
      }
      if (locks.has(part)) { req.resume(); return send(res, 409, { error: 'Busy', received: await sizeOf(part) }); }
      locks.add(part);
      try {
        const have = await sizeOf(part);
        if (have !== offset) { req.resume(); return send(res, 409, { error: 'Out of step', received: have }); }
        if (offset === 0 && (await freeBytes()) < size + RESERVE) {
          req.resume(); return send(res, 507, { error: `Not enough space on the receiving computer: ${fmt(await freeBytes())} free, ${fmt(size)} needed plus 1 GB spare.` });
        }
        // Write the piece; on any error cut the file back to the last whole piece.
        let got = 0;
        await new Promise((resolve, reject) => {
          const out = fs.createWriteStream(part, { flags: 'a' });
          let failed = false;
          // Stop writing and wait for the file to close before truncating,
          // so no buffered bytes land after the cut.
          const fail = e => {
            if (failed) return;
            failed = true;
            req.unpipe(out);
            out.once('close', () => reject(e));
            out.destroy();
          };
          req.on('data', c => { got += c.length; });
          req.on('aborted', () => fail(new Error('aborted')));
          req.on('error', fail);
          out.on('error', fail);
          out.on('finish', () => { if (!failed) resolve(); });
          req.pipe(out);
        }).catch(async e => { await fsp.truncate(part, offset).catch(() => {}); throw e; });
        if (got !== len) { await fsp.truncate(part, offset).catch(() => {}); return send(res, 400, { error: 'Piece was cut short.', received: offset }); }
        const received = offset + len;
        if (received === size) {
          const dest = await finalPath(name);
          await fsp.rename(part, dest);
          console.log(`Received ${path.basename(dest)} (${fmt(size)}) -> ${dest}`);
          return send(res, 200, { received, done: true, savedAs: path.basename(dest) });
        }
        return send(res, 200, { received, done: false });
      } finally { locks.delete(part); }
    }
    send(res, 404, { error: 'Not found' });
  } catch (e) {
    if (e && e.message === 'aborted') return; // client went away; it will resume
    console.error(e);
    if (!res.headersSent) send(res, 500, { error: 'Receiver error. It will retry.' });
  }
});
server.requestTimeout = 0;          // big pieces on slow Wi-Fi must not time out
server.headersTimeout = 60 * 1000;
server.keepAliveTimeout = 65 * 1000;

server.listen(PORT, async () => {
  console.log(`Saving to ${DIR}  (${fmt(await freeBytes())} free)`);
  const port = PORT === 80 ? "" : `:${PORT}`;
  for (const ip of lanAddresses()) console.log(`Upload link: http://${ip}${port}/?k=${KEY}`);
  console.log(`On this computer: http://localhost:${PORT}/?k=${KEY}`);
});

const PAGE = `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>Send Files | Siroya</title>
<style>
:root { --cream:#F5F2EC; --surface:#FFFDFA; --red:#981E1D; --wine:#6B1414; --ink:#241A19; --ink-2:#5C4E4B; --line:rgba(36,26,25,.12); --ok:#245A2F; color-scheme: light; }
*,*::before,*::after { box-sizing:border-box; }
[hidden] { display:none !important; }
body { margin:0; background:var(--cream); color:var(--ink); font:400 15px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif; }
.wrap { max-width:760px; margin:0 auto; padding:32px 16px 48px; }
h1 { font:600 1.6rem/1.2 Georgia,serif; margin:0 0 4px; }
.sub { margin:0 0 22px; color:var(--ink-2); }
.drop { display:grid; place-items:center; gap:10px; text-align:center; padding:44px 16px; border:2px dashed #A0938E; border-radius:10px; background:var(--surface); }
body.over .drop { border-color:var(--red); background:#FBF3F1; }
.drop p { margin:0; color:var(--ink-2); font-size:.9rem; }
.btn { min-height:44px; padding:0 20px; border-radius:8px; border:1px solid transparent; background:var(--red); color:#fff; font:600 .95rem system-ui,sans-serif; cursor:pointer; }
.btn:hover { background:var(--wine); }
.btn:focus-visible { outline:2px solid #B49151; outline-offset:2px; }
ul { list-style:none; margin:18px 0 0; padding:0; display:grid; gap:10px; }
li { background:var(--surface); border:1px solid var(--line); border-radius:10px; padding:14px; }
.top { display:flex; justify-content:space-between; gap:12px; flex-wrap:wrap; }
.name { font-weight:600; overflow-wrap:anywhere; }
.pct { font-weight:700; font-variant-numeric:tabular-nums; }
.bar { height:10px; margin:10px 0 6px; background:#EDE6DA; border-radius:5px; overflow:hidden; }
.bar span { display:block; height:100%; width:0; background:var(--red); transition:width .3s; }
li.done .bar span { background:var(--ok); }
.meta { color:var(--ink-2); font-size:.88rem; font-variant-numeric:tabular-nums; }
.meta.err { color:var(--red); font-weight:600; }
li.done .meta { color:var(--ok); font-weight:600; }
.note { margin-top:18px; font-size:.88rem; color:var(--ink-2); }
</style></head><body>
<main class="wrap">
  <h1>Send files to the Siroya Mac</h1>
  <p class="sub">Files go straight to the receiving computer over your Wi-Fi. Large files are fine.</p>
  <div class="drop">
    <strong>Drag files here</strong>
    <p>Or pick them. Keep this page open until every file shows "Saved".</p>
    <button class="btn" id="pick" type="button">Choose files</button>
    <input id="files" type="file" multiple hidden>
  </div>
  <ul id="list" aria-live="polite"></ul>
  <p class="note">If the connection drops, the upload pauses and carries on by itself. If you close or reload this page, choose the same file again and it continues where it stopped.</p>
</main>
<script>
(function () {
  "use strict";
  var KEY = new URLSearchParams(location.search).get("k") || "";
  var CHUNK = 16 * 1024 * 1024;
  var list = document.getElementById("list"), input = document.getElementById("files");
  var queue = [], running = false;
  function fmt(n) { return n >= 1073741824 ? (n / 1073741824).toFixed(2) + " GB" : (n / 1048576).toFixed(1) + " MB"; }
  function dur(s) { if (!isFinite(s) || s < 0) return ""; s = Math.round(s); var h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60); return h ? h + " h " + m + " min" : m ? m + " min " + (s % 60) + " s" : s + " s"; }
  function q(f, extra) { return "?k=" + encodeURIComponent(KEY) + "&name=" + encodeURIComponent(f.name) + "&size=" + f.size + (extra || ""); }
  function row(f) {
    var li = document.createElement("li");
    li.innerHTML = '<div class="top"><span class="name"></span><span class="pct">0%</span></div><div class="bar"><span></span></div><div class="meta">Waiting</div>';
    li.querySelector(".name").textContent = f.name + " (" + fmt(f.size) + ")";
    list.appendChild(li);
    return { li: li, pct: li.querySelector(".pct"), bar: li.querySelector(".bar span"), meta: li.querySelector(".meta") };
  }
  function show(u, got, size, text, cls) {
    var p = size ? got / size * 100 : 100;
    u.pct.textContent = (p >= 99.95 && got < size ? 99.9 : p).toFixed(1) + "%";
    u.bar.style.width = p + "%";
    u.meta.textContent = text; u.meta.className = "meta" + (cls ? " " + cls : "");
  }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function getJSON(url, opts) {
    return fetch(url, opts).then(function (r) { return r.json().catch(function () { return {}; }).then(function (b) { b.__status = r.status; return b; }); });
  }
  async function sendFile(f, u) {
    var got = 0, wait = 1000, t0 = 0, b0 = 0, rate = 0;
    for (;;) {
      try {
        var st = await getJSON("/status" + q(f));
        if (st.__status === 403) { show(u, 0, f.size, "This link's key is wrong. Open the full link again.", "err"); return; }
        got = st.received || 0;
        if (!t0) { t0 = Date.now(); b0 = got; }
        if (got === 0 && f.size === 0) { /* empty file: send one empty piece */ }
        while (got < f.size || (f.size === 0 && got === 0)) {
          var end = Math.min(got + CHUNK, f.size);
          var r = await getJSON("/chunk" + q(f, "&offset=" + got), { method: "PUT", body: f.slice(got, end), headers: { "Content-Type": "application/octet-stream" } });
          if (r.__status === 507 || r.__status === 403) { show(u, got, f.size, r.error || "Refused.", "err"); return; }
          if (r.__status === 409) { got = r.received || 0; await sleep(r.error === "Busy" ? 2000 : 200); continue; }
          if (r.__status !== 200) throw new Error(r.error || ("Error " + r.__status));
          got = r.received; wait = 1000;
          var secs = (Date.now() - t0) / 1000; rate = secs > 0 ? (got - b0) / secs : 0;
          if (r.done) { show(u, f.size, f.size, "Saved as " + r.savedAs); u.li.classList.add("done"); return; }
          show(u, got, f.size, fmt(got) + " of " + fmt(f.size) + (rate ? " · " + fmt(rate) + "/s · about " + dur((f.size - got) / rate) + " left" : ""));
        }
        return;
      } catch (e) {
        show(u, got, f.size, "Connection lost. Retrying in " + Math.round(wait / 1000) + " s...", "err");
        await sleep(wait); wait = Math.min(wait * 2, 30000);
      }
    }
  }
  async function run() {
    if (running) return; running = true;
    while (queue.length) { var job = queue.shift(); await sendFile(job.f, job.u); }
    running = false;
  }
  function add(files) { for (var i = 0; i < files.length; i++) queue.push({ f: files[i], u: row(files[i]) }); run(); }
  window.addEventListener("beforeunload", function (e) { if (running) { e.preventDefault(); e.returnValue = ""; } });
  document.getElementById("pick").onclick = function () { input.click(); };
  input.onchange = function () { add(input.files); input.value = ""; };
  var depth = 0;
  function hasFiles(e) { return e.dataTransfer && [].indexOf.call(e.dataTransfer.types, "Files") >= 0; }
  document.addEventListener("dragenter", function (e) { if (hasFiles(e)) { depth++; document.body.classList.add("over"); } });
  document.addEventListener("dragleave", function (e) { if (hasFiles(e) && --depth <= 0) { depth = 0; document.body.classList.remove("over"); } });
  document.addEventListener("dragover", function (e) { if (hasFiles(e)) e.preventDefault(); });
  document.addEventListener("drop", function (e) { if (!hasFiles(e)) return; e.preventDefault(); depth = 0; document.body.classList.remove("over"); add(e.dataTransfer.files); });
})();
</script></body></html>`;
