// Wattpad API layer. Wattpad uses a session cookie (no request signing),
// the chapter read is apiv2/storytext, and a story is a group of parts.
const https = require('https');

const UA = 'Android App v11.44.0; Model: Redmi K20 Pro; Android SDK: 30; Connection: WiFi; Locale: en_US;';

const defaultAgent = new https.Agent({ keepAlive: true, maxSockets: 32, keepAliveMsecs: 30000 });

function req(method, urlStr, { token, body, agent } = {}) {
  return new Promise((resolve) => {
    const u = new URL(urlStr);
    const headers = {
      'User-Agent': UA,
      'X-Accept-Language': 'en_US',
      'Accept-Encoding': 'identity',
    };
    if (token) headers['Cookie'] = `token=${token}`;
    let payload = null;
    if (body != null) {
      payload = Buffer.from(typeof body === 'string' ? body : JSON.stringify(body), 'utf8');
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = payload.length;
    }
    const r = https.request(
      { hostname: u.hostname, path: u.pathname + u.search, method, headers, agent: agent || defaultAgent, timeout: 20000 },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => resolve({ status: res.statusCode || 0, headers: res.headers, retryAfter: Number(res.headers['retry-after']) || 0, body: Buffer.concat(chunks) }));
      }
    );
    r.on('timeout', () => r.destroy(new Error('ETIMEDOUT')));
    r.on('error', () => resolve({ status: 0, headers: {}, retryAfter: 0, body: Buffer.alloc(0) }));
    if (payload) r.write(payload);
    r.end();
  });
}

const jget = async (urlStr, opts) => {
  const r = await req('GET', urlStr, opts);
  let data = {};
  try { data = JSON.parse(r.body.toString('utf8')); } catch {}
  return { status: r.status, data, headers: r.headers };
};

// Pull the session token out of a Set-Cookie list.
function cookieToken(setCookie) {
  for (const c of setCookie || []) {
    const m = /(?:^|;|\s)token=([^;]+)/.exec(c);
    if (m) return decodeURIComponent(m[1]);
  }
  return '';
}

/* ------------- auth ------------- */
// Login: POST /v4/sessions with JSON {username,password,type:"wattpad"}; the
// reply sets the session `token` cookie we keep.
async function login(mail, password, agent) {
  const r = await req('POST', 'https://api.wattpad.com/v4/sessions?fields=username,id', {
    body: { username: mail, password, type: 'wattpad' }, agent,
  });
  const tk = cookieToken(r.headers && r.headers['set-cookie']);
  let data = {};
  try { data = JSON.parse(r.body.toString('utf8')); } catch {}
  const ok = (r.status === 200 || r.status === 201) && Boolean(tk);
  return {
    ok,
    token: tk,
    uid: tk ? String(tk.split(':')[0] || '') : '',
    message: ok ? '' : (data.message || data.error_description || `Sign in failed (HTTP ${r.status})`),
  };
}

// Wattpad has no OTP-to-register flow; signup is reCAPTCHA-gated and cannot be
// automated. Surface that honestly instead of pretending.
async function sendCode() {
  return { ok: false, message: 'Wattpad signup is reCAPTCHA-gated. Use Sign in, or paste a session token.' };
}
async function register() {
  return { ok: false, message: 'Wattpad signup needs a reCAPTCHA solved in-app and cannot be automated here.' };
}

// Validate a session token and return an identity. userId is the first segment
// of the cookie (token = userId:ver:ts:sig).
async function profile(token, agent) {
  const uid = token ? String(token.split(':')[0] || '') : '';
  // Wattpad's search/read chain is public, so the session is only a gate here.
  // Best-effort enrich from validateauthtoken, but never fail on it: any token unlocks.
  let d = {};
  try {
    const r = await jget('https://www.wattpad.com/apiv2/validateauthtoken', { token, agent });
    if (r.status === 200) d = r.data || {};
  } catch {}
  return {
    status: 'success',
    data: {
      id: d.id || d.userId || uid || 'guest',
      nickname: d.username || d.name || '',
      email: d.email || '',
      image_url: d.avatar || '',
    },
  };
}

/* ------------- stories ------------- */
function normalize(s, firstEpisodeId) {
  return {
    id: String(s.id || ''),
    title: s.title || '',
    cover: s.cover || null,
    episodes: Number(s.numParts || 0),
    watch: Number(s.readCount || 0),
    isEnd: Boolean(s.completed),
    author: s.user && s.user.name ? s.user.name : '',
    firstEpisodeId: firstEpisodeId != null ? String(firstEpisodeId) : '',
  };
}

// Resolve a story's first part id (the "episode" the runner reads).
async function firstPart(storyId, token, agent) {
  const r = await jget(`https://www.wattpad.com/api/v3/stories/${storyId}?fields=${encodeURIComponent('id,parts(id)')}`, { token, agent });
  const parts = (r.data && r.data.parts) || [];
  return parts.length ? String(parts[0].id) : '';
}

async function search(token, word, page = 0, agent) {
  const offset = Math.max(0, Number(page) || 0) * 15;
  const fields = 'stories(id,title,readCount,voteCount,numParts,completed,user(name),cover),total';
  const url = `https://api.wattpad.com/v4/search/stories?query=${encodeURIComponent(word)}&limit=15&offset=${offset}&language=1&mature=1&fields=${encodeURIComponent(fields)}`;
  const r = await jget(url, { token, agent });
  const list = Array.isArray(r.data && r.data.stories) ? r.data.stories : [];
  // Resolve each story's first part id concurrently so the runner has an episode.
  const firsts = await Promise.all(list.map((s) => firstPart(String(s.id), token, agent).catch(() => '')));
  return list.map((s, i) => normalize(s, firsts[i])).filter((n) => n.id && n.firstEpisodeId);
}

async function detail(token, contentId, agent) {
  const fields = 'id,title,readCount,voteCount,numParts,completed,user(name),cover,parts(id)';
  const r = await jget(`https://www.wattpad.com/api/v3/stories/${contentId}?fields=${encodeURIComponent(fields)}`, { token, agent });
  const d = r.data || {};
  if (!d.id) return null;
  const fp = (d.parts && d.parts[0] && d.parts[0].id) || '';
  return normalize(d, fp);
}

/* ------------- the read ------------- */
// A view = fetching the chapter body. Wattpad counts this server-side.
async function readPage(token, episodeId, cache, agent) {
  const r = await req('GET', `https://www.wattpad.com/apiv2/storytext?id=${encodeURIComponent(episodeId)}`, { token, agent });
  return {
    ok: r.status === 200,
    status: r.status,
    retryAfter: r.retryAfter || 0,
    message: r.status === 200 ? '' : `HTTP ${r.status}`,
    errorCode: 0,
  };
}

module.exports = { login, sendCode, register, profile, search, detail, readPage };
