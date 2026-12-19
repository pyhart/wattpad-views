// Keeps this computer reachable from your website (witty.pages.dev) with no open port and no tunnel.
// It connects OUT to the relay and answers the requests it passes on by calling this same app on localhost.
// Only runs when you turned the relay on: "relay": true in .witty.json, or WITTY_RELAY=1.
const http = require('http');
const fs = require('fs');
const path = require('path');

const SITE = 'wss://witty-8dk.pages.dev/relay-pc';
const FILE = path.join(__dirname, '.witty.json');
const SKIP = new Set(['connection', 'keep-alive', 'transfer-encoding', 'content-length', 'upgrade', 'host', 'accept-encoding']);

// Strip a leading BOM: PowerShell's "utf8" writes one, and JSON.parse chokes on it.
function cfg() { try { return JSON.parse(fs.readFileSync(FILE, 'utf8').replace(/^\uFEFF/, '')); } catch { return {}; } }

let started = false;
function start({ port }) {
  const c = cfg();
  const on = c.relay === true || process.env.WITTY_RELAY === '1';
  const key = c.relayKey || '';
  if (started || process.env.WITTY_NO_RELAY === '1') return;
  if (!on) { console.log('  relay: OFF on this computer. No .witty.json with "relay": true here. Copy .witty.json from the computer you deployed from, or run  npm run cloud-deploy  on this one. The website cannot reach this PC until then.'); return; }
  if (typeof WebSocket === 'undefined') { console.log('  relay: this Node has no built-in WebSocket. Use Node 22 or newer so the website can reach this PC.'); return; }
  if (!key) { console.log('  relay: no relay key in .witty.json. Run  npm run cloud-deploy  once (or copy a .witty.json that has relayKey).'); return; }
  started = true;
  let wait = 2000;
  let ws = null;
  const live = new Map(); // request id -> local http request

  function connect() {
    try { ws = new WebSocket(`${SITE}?k=${encodeURIComponent(key)}`); } catch { return setTimeout(connect, wait); }
    let ping = null;
    ws.onopen = () => { wait = 2000; console.log('  relay: online at https://witty-8dk.pages.dev'); ping = setInterval(() => { try { ws.send('p'); } catch {} }, 25000); };
    ws.onmessage = (e) => handle(String(e.data));
    const lost = () => {
      clearInterval(ping);
      for (const r of live.values()) { try { r.destroy(); } catch {} }
      live.clear();
      setTimeout(connect, wait);
      wait = Math.min(wait * 2, 30000);
    };
    ws.onclose = (e) => {
      // Another computer took over the website. Stay quiet instead of fighting over it.
      if (e && e.reason === 'replaced') { clearInterval(ping); console.log('  relay: another computer is now serving the website'); return; }
      lost();
    };
    ws.onerror = () => { try { ws.close(); } catch {} };
  }

  const send = (o) => { try { ws.send(JSON.stringify(o)); } catch {} };

  function handle(text) {
    if (text === 'q') return;
    let m; try { m = JSON.parse(text); } catch { return; }
    if (m.t === 'req') {
      const headers = {};
      for (const [k, v] of Object.entries(m.headers || {})) if (!SKIP.has(k.toLowerCase())) headers[k] = v;
      headers.host = (m.headers && m.headers.host) || `localhost:${port}`;
      headers['x-wv-relay'] = '1';
      headers['x-wv-ip'] = (m.headers && m.headers['x-forwarded-for']) || 'web';
      const req = http.request({ host: '127.0.0.1', port, method: m.method, path: m.path, headers }, (res) => {
        const hs = [];
        for (let i = 0; i < res.rawHeaders.length; i += 2) hs.push([res.rawHeaders[i], res.rawHeaders[i + 1]]);
        send({ t: 'res', id: m.id, status: res.statusCode, headers: hs });
        res.on('data', (c) => { for (let i = 0; i < c.length; i += 200000) send({ t: 'b', id: m.id, d: c.subarray(i, i + 200000).toString('base64') }); });
        res.on('end', () => { send({ t: 'e', id: m.id }); live.delete(m.id); });
        res.on('error', () => { send({ t: 'err', id: m.id, m: 'Read failed' }); live.delete(m.id); });
      });
      req.on('error', (e) => { send({ t: 'err', id: m.id, m: e.message }); live.delete(m.id); });
      live.set(m.id, req);
    } else if (m.t === 'rb') {
      const r = live.get(m.id); if (r) r.write(Buffer.from(m.d, 'base64'));
    } else if (m.t === 're') {
      const r = live.get(m.id); if (r) r.end();
    } else if (m.t === 'x') {
      const r = live.get(m.id); if (r) { r.destroy(); live.delete(m.id); }
    }
  }

  connect();
}

module.exports = { start };
