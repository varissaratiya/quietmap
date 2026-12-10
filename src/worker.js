// quietmap: collects clicks and scroll depth, and shows them only to you.
// Public: /t.js, the recorder, POST /collect and POST /rec. Everything else needs your password.

const MAX_BODY = 4000;
const MAX_EVENTS = 12;
const MAX_POINTS = 5000;
const MAX_CHUNK = 700000; // one compressed replay chunk, bytes
const MAX_SESSIONS = 100;
const MIN_PASSWORD = 12;

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === '/collect') return collect(request, env);
    if (url.pathname === '/rec') return record(request, env);
    if (url.pathname === '/t.js' || url.pathname === '/vendor/rrweb-record.min.js') return env.ASSETS.fetch(request);
    if (env.DEMO === 'on' && url.pathname === '/demo.html') return env.ASSETS.fetch(request);

    const refused = await checkPassword(request, env);
    if (refused) return refused;

    if (url.pathname === '/api/pages') return json(await pages(url, env));
    if (url.pathname === '/api/map') return map(url, env);
    if (url.pathname === '/api/overview') return json(await overview(url, env));
    if (url.pathname === '/api/sessions') return json(await sessions(url, env));
    if (url.pathname === '/api/replay') return replay(url, env);

    if (url.pathname === '/') url.pathname = '/index.html';
    const page = await env.ASSETS.fetch(new Request(url, request));
    const copy = new Response(page.body, page);
    copy.headers.set('Cache-Control', 'no-store');
    // Nothing from other sites runs here, and no site may put this page in a frame.
    copy.headers.set('Content-Security-Policy', "default-src 'self'; img-src 'self' blob: data: https:; style-src 'self' 'unsafe-inline'; font-src https: data:; media-src https:; frame-ancestors 'none'");
    copy.headers.set('X-Content-Type-Options', 'nosniff');
    return copy;
  },

  // Runs daily: throws away anything older than RETENTION_DAYS.
  async scheduled(_event, env) {
    const cutoff = daysAgo(number(env.RETENTION_DAYS, 90));
    const replays = daysAgo(number(env.REC_RETENTION_DAYS, 30));
    await env.DB.batch([
      env.DB.prepare('DELETE FROM events WHERE day < ?').bind(cutoff),
      env.DB.prepare('DELETE FROM signals WHERE day < ?').bind(cutoff),
      env.DB.prepare('DELETE FROM goals WHERE day < ?').bind(cutoff),
      env.DB.prepare('DELETE FROM recordings WHERE day < ?').bind(replays),
      // Count slots are YYYY-MM-DD, YYYY-MM-DDTHH, or r:/b: plus a day; all sort by the date.
      env.DB.prepare('DELETE FROM counts WHERE substr(slot, instr(slot, \':\') + 1) < ?').bind(cutoff),
    ]);
  },
};

// Countries where a visitor should agree before being recorded (EU, EEA, UK, Switzerland).
const EUROPE = new Set('AT BE BG HR CY CZ DK EE FI FR DE GR HU IE IT LV LT LU MT NL PL PT RO SK SI ES SE IS LI NO GB CH GG JE IM'.split(' '));

// The country Cloudflare sees for this request, two letters. Nothing finer is read, and the address is not kept.
export function country(request) {
  const c = request.cf && request.cf.country;
  return typeof c === 'string' && /^[A-Z]{2}$/.test(c) && c !== 'XX' ? c : null;
}

// State or province, for the counts only. Never read for visitors in Europe, never stored with a replay, and never anything finer.
export function region(request) {
  const c = country(request);
  const r = request.cf && request.cf.region;
  if (!c || EUROPE.has(c) || typeof r !== 'string') return null;
  const clean = r.replace(/[^\p{L}\p{N} .'-]/gu, '').trim().slice(0, 60);
  return clean || null;
}

// Two short labels from the browser's self-description. The original text is never kept, and no version is read:
// the exact version is the part that helps tell one visitor from another.
export function agent(request) {
  const ua = request.headers.get('User-Agent') || '';
  const system = /iPhone|iPad|iPod/.test(ua) ? 'iOS'
    : /Android/.test(ua) ? 'Android'
    : /CrOS/.test(ua) ? 'ChromeOS'
    : /Windows/.test(ua) ? 'Windows'
    : /Macintosh|Mac OS X/.test(ua) ? 'macOS'
    : /Linux/.test(ua) ? 'Linux' : 'Other';
  const browser = /FBAN|FBAV|Instagram|LinkedInApp|Snapchat|Line\/|Twitter/.test(ua) ? 'In-app'
    : /Edg(e|A|iOS)?\//.test(ua) ? 'Edge'
    : /OPR\/|Opera/.test(ua) ? 'Opera'
    : /SamsungBrowser/.test(ua) ? 'Samsung Internet'
    : /Firefox|FxiOS/.test(ua) ? 'Firefox'
    : /Chrome|CriOS/.test(ua) ? 'Chrome'
    : /Safari/.test(ua) ? 'Safari' : 'Other';
  return { system, browser };
}

// The main language tag only (en, th, es). Never the full list a browser sends.
export function language(request) {
  const first = String(request.headers.get('Accept-Language') || '').split(',')[0].trim().toLowerCase();
  const main = first.split(/[-_;]/)[0];
  return /^[a-z]{2,3}$/.test(main) ? main : null;
}

async function collect(request, env) {
  if (request.method !== 'POST') return empty(405);

  // Browsers set Origin themselves. A script outside a browser can fake it,
  // which is why the limits below exist as well.
  const own = new URL(request.url).origin;
  const origin = request.headers.get('Origin');
  const allowed = String(env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
  if (!origin || (origin !== own && !allowed.includes(origin))) return empty(403);

  // The address is used for this check only and is never saved.
  if (env.COLLECT_LIMIT) {
    const { success } = await env.COLLECT_LIMIT.limit({ key: visitorKey(request) });
    if (!success) return empty(429);
  }

  if (Number(request.headers.get('Content-Length')) > MAX_BODY) return empty(413);
  const text = await request.text();
  if (text.length > MAX_BODY) return empty(413);

  const batch = parse(text);
  if (!batch) return empty(400);

  const where = country(request);
  const area = region(request);
  const label = agent(request);
  const tongue = language(request);
  const day = daysAgo(0);
  const hour = new Date().toISOString().slice(0, 13);
  const daily = number(env.DAILY_LIMIT, 10000);
  const hourly = Math.ceil(daily / 6); // a burst of spam costs an hour, not the day

  // Read first, so refused requests cost no database writes.
  const { results } = await env.DB.prepare('SELECT slot, n FROM counts WHERE slot IN (?, ?)').bind(day, hour).all();
  const used = Object.fromEntries(results.map((r) => [r.slot, r.n]));
  if ((used[day] || 0) >= daily || (used[hour] || 0) >= hourly) return empty(429);

  const count = env.DB.prepare('INSERT INTO counts (slot, n) VALUES (?, ?) ON CONFLICT (slot) DO UPDATE SET n = n + excluded.n');
  const insert = env.DB.prepare(
    'INSERT INTO events (day, path, device, kind, x, y, page_w, page_h, country, region, system, browser, lang, ref, src, cmp) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  );
  // A visitor who scrolls further after switching tabs moves one matching row down.
  // No ID is needed: any visit that had stopped at the same depth will do.
  const deepen = env.DB.prepare(
    `UPDATE events SET y = ? WHERE id = (SELECT id FROM events INDEXED BY events_depth
       WHERE kind = 'scroll' AND path = ? AND device = ? AND y = ? AND day >= ? LIMIT 1)`,
  );
  const goal = env.DB.prepare('INSERT INTO goals (day, path, device, name, country) VALUES (?, ?, ?, ?, ?)');
  const signal = env.DB.prepare(
    'INSERT INTO signals (day, path, device, kind, x, y, page_w, page_h) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
  );
  await env.DB.batch([
    count.bind(day, batch.events.length),
    count.bind(hour, batch.events.length),
    ...batch.events.map((e) => {
      if (e.from !== undefined) return deepen.bind(e.y, batch.path, batch.device, e.from, daysAgo(1));
      if (e.k === 'goal') return goal.bind(day, batch.path, batch.device, e.name, where);
      const save = e.k === 'rage' || e.k === 'dead' ? signal : insert;
      return save === signal
        ? save.bind(day, batch.path, batch.device, e.k, e.x, e.y, batch.w, batch.h)
        : save.bind(day, batch.path, batch.device, e.k, e.x, e.y, batch.w, batch.h, where, area, label.system, label.browser, tongue, batch.ref, batch.src, batch.cmp);
    }),
  ]);

  return empty(204);
}

// Accepts only the exact shape the tracker sends; anything else is dropped.
export function parse(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return null;
  }
  const { path, device, w, h, events } = data || {};
  const word = (v, max) => (typeof v === 'string' && v.length <= max && /^[a-z0-9._-]+$/i.test(v) ? v.toLowerCase() : null);
  const size = (n) => Number.isInteger(n) && n > 0 && n <= 200000;
  const share = (n) => typeof n === 'number' && n >= 0 && n <= 1;

  if (typeof path !== 'string' || !path.startsWith('/') || path.length > 300) return null;
  if (device !== 'phone' && device !== 'desktop') return null;
  if (!size(w) || !size(h)) return null;
  if (!Array.isArray(events) || !events.length || events.length > MAX_EVENTS) return null;
  if (!events.every((e) => e && ((e.k === 'goal' && word(e.name, 32)) || ((e.k === 'click' || e.k === 'scroll' || e.k === 'rage' || e.k === 'dead') && share(e.x) && share(e.y))))) return null;
  if (!events.every((e) => e.from === undefined || (e.k === 'scroll' && share(e.from) && e.from < e.y))) return null;

  // Where the visit came from: a site name and, if the link carried them, a source and campaign tag. Nothing else.
  const host = typeof data.ref === 'string' && data.ref.length <= 80 && /^[a-z0-9.-]+$/i.test(data.ref) ? data.ref.toLowerCase().replace(/^www\./, '') : '';
  return {
    path: path.split(/[?#]/)[0], device, w, h,
    events: events.map((e) => (e.k === 'goal' ? { k: 'goal', name: word(e.name, 32) } : e)),
    ref: host, src: word(data.src, 40), cmp: word(data.cmp, 40),
  };
}

// One compressed piece of a replay. Only a gzip body of the right size is kept, and it
// is never opened here: it is shown, as it is, to you alone.
async function record(request, env) {
  if (request.method !== 'POST') return empty(405);
  const own = new URL(request.url).origin;
  const origin = request.headers.get('Origin');
  const allowed = String(env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
  if (!origin || (origin !== own && !allowed.includes(origin))) return empty(403);

  if (env.COLLECT_LIMIT) {
    const { success } = await env.COLLECT_LIMIT.limit({ key: visitorKey(request) });
    if (!success) return empty(429);
  }

  // Never record a visitor from Europe, whatever their browser's time zone says.
  const where = country(request);
  if (where && EUROPE.has(where)) return empty(204);

  const meta = parseChunk(new URL(request.url).searchParams);
  if (!meta) return empty(400);
  // Clock skew is fine; a time far from now is a forgery and would crowd real visits out of the list.
  if (Math.abs(Date.now() - meta.t0) > 2 * 86400000) return empty(400);
  if (Number(request.headers.get('Content-Length')) > MAX_CHUNK) return empty(413);
  const body = await readCapped(request, MAX_CHUNK);
  if (!body) return empty(413);
  if (body.length < 20 || body[0] !== 0x1f || body[1] !== 0x8b) return empty(400);

  // A piece we already hold costs nothing: no write, no quota.
  const known = await env.DB.prepare('SELECT 1 AS yes FROM recordings WHERE sid = ? AND seq = ?').bind(meta.sid, meta.seq).all();
  if (known.results.length) return empty(204);

  const day = daysAgo(0);
  const hour = `h:${new Date().toISOString().slice(0, 13)}`;
  const chunks = number(env.REC_DAILY_CHUNKS, 4000);
  const bytes = number(env.REC_DAILY_BYTES, 30000000);
  const { results } = await env.DB.prepare('SELECT slot, n FROM counts WHERE slot IN (?, ?, ?)').bind(`r:${day}`, `b:${day}`, hour).all();
  const used = Object.fromEntries(results.map((r) => [r.slot, r.n]));
  // A burst of forged pieces costs an hour of replays, not the day.
  if ((used[`r:${day}`] || 0) >= chunks || (used[`b:${day}`] || 0) >= bytes || (used[hour] || 0) >= Math.ceil(chunks / 6)) return empty(429);

  const count = env.DB.prepare('INSERT INTO counts (slot, n) VALUES (?, ?) ON CONFLICT (slot) DO UPDATE SET n = n + excluded.n');
  await env.DB.batch([
    count.bind(`r:${day}`, 1),
    count.bind(`b:${day}`, body.length),
    count.bind(hour, 1),
    env.DB.prepare(
      `INSERT OR IGNORE INTO recordings (sid, seq, day, path, device, page_w, page_h, t0, t1, data, country, system, browser)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(meta.sid, meta.seq, day, meta.path, meta.device, meta.w, meta.h, meta.t0, meta.t1, toBase64(body), where, agent(request).system, agent(request).browser),
  ]);
  return empty(204);
}

export function parseChunk(q) {
  const sid = q.get('s');
  const seq = Number(q.get('n'));
  const [w, h, t0, t1] = ['w', 'h', 'a', 'z'].map((k) => Number(q.get(k)));
  const path = q.get('p');
  const device = q.get('d');
  const size = (n) => Number.isInteger(n) && n > 0 && n <= 200000;
  const time = (n) => Number.isInteger(n) && n > 1e12 && n < 4e12;

  if (!/^[a-z0-9]{12,32}$/.test(sid || '')) return null;
  if (!Number.isInteger(seq) || seq < 0 || seq > 200) return null;
  if (typeof path !== 'string' || !path.startsWith('/') || path.length > 300) return null;
  if (device !== 'phone' && device !== 'desktop') return null;
  if (!size(w) || !size(h) || !time(t0) || !time(t1) || Math.abs(t1 - t0) > 3600000) return null;
  // Browser timestamps can come out slightly out of order; keep the piece either way.
  return { sid, seq, path: path.split(/[?#]/)[0], device, w, h, t0: Math.min(t0, t1), t1: Math.max(t0, t1) };
}

// Reads a request body, giving up as soon as it passes the limit.
async function readCapped(request, limit) {
  const reader = request.body && request.body.getReader();
  if (!reader) return null;
  const parts = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > limit) { await reader.cancel(); return null; }
    parts.push(value);
  }
  const all = new Uint8Array(total);
  let at = 0;
  for (const part of parts) { all.set(part, at); at += part.length; }
  return all;
}

function toBase64(bytes) {
  let text = '';
  for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(text);
}

async function sessions(url, env) {
  const path = url.searchParams.get('path');
  const { results } = await env.DB
    .prepare(`SELECT sid, MAX(CASE WHEN seq = 0 THEN path END) AS path, MAX(CASE WHEN seq = 0 THEN device END) AS device, MAX(CASE WHEN seq = 0 THEN country END) AS country,
                     MAX(CASE WHEN seq = 0 THEN system END) AS system, MAX(CASE WHEN seq = 0 THEN browser END) AS browser,
                     MIN(t0) AS start, MAX(t1) AS end, COUNT(*) AS chunks,
                     MAX(CASE WHEN seq = 0 THEN page_w END) AS w, MAX(CASE WHEN seq = 0 THEN page_h END) AS h
              FROM recordings WHERE day >= ? ${path ? 'AND path = ?' : ''}
              GROUP BY sid HAVING MAX(seq = 0) = 1 ORDER BY start DESC LIMIT ${MAX_SESSIONS}`)
    .bind(...[since(url), ...(path ? [path] : [])])
    .all();
  return { sessions: results };
}

async function replay(url, env) {
  const sid = url.searchParams.get('sid') || '';
  if (!/^[a-z0-9]{12,32}$/.test(sid)) return json({ error: 'Needs sid.' }, 400);
  const { results } = await env.DB
    .prepare('SELECT seq, path, device, page_w AS w, page_h AS h, data FROM recordings WHERE sid = ? ORDER BY seq LIMIT 40')
    .bind(sid)
    .all();
  if (!results.length) return json({ error: 'No such visit.' }, 404);
  const { path, device, w, h } = results[0];
  return json({ path, device, w, h, chunks: results.map((r) => r.data) });
}

// The front page: totals, a line per day, and where people got stuck.
async function overview(url, env) {
  const from = since(url);
  const [totals, perDay, perScreen, sessions, signals, middle, top, places, areas, systems, browsers, tongues, sources, goals] = await env.DB.batch([
    env.DB.prepare(`SELECT SUM(kind = 'scroll') AS visits, SUM(kind = 'click') AS clicks FROM events WHERE day >= ?`).bind(from),
    env.DB.prepare(`SELECT day, COUNT(*) AS visits FROM events WHERE kind = 'scroll' AND day >= ? GROUP BY day ORDER BY day`).bind(from),
    env.DB.prepare(`SELECT device, COUNT(*) AS visits FROM events WHERE kind = 'scroll' AND day >= ? GROUP BY device`).bind(from),
    env.DB.prepare('SELECT COUNT(DISTINCT sid) AS n FROM recordings WHERE day >= ?').bind(from),
    env.DB.prepare(`SELECT SUM(kind = 'rage') AS rage, SUM(kind = 'dead') AS dead FROM signals WHERE day >= ?`).bind(from),
    // The depth that half of visits reached or passed: the median of how far each got.
    env.DB.prepare(`SELECT y FROM events WHERE kind = 'scroll' AND day >= ?
                    ORDER BY y DESC LIMIT 1 OFFSET (SELECT COUNT(*) / 2 FROM events WHERE kind = 'scroll' AND day >= ?)`).bind(from, from),
    env.DB.prepare(`SELECT path, COUNT(*) AS visits FROM events WHERE kind = 'scroll' AND day >= ?
                    GROUP BY path ORDER BY visits DESC LIMIT 1`).bind(from),
    env.DB.prepare(`SELECT country, COUNT(*) AS visits FROM events WHERE kind = 'scroll' AND country IS NOT NULL AND day >= ?
                    GROUP BY country ORDER BY visits DESC LIMIT 5`).bind(from),
    env.DB.prepare(`SELECT country, region, COUNT(*) AS visits FROM events WHERE kind = 'scroll' AND region IS NOT NULL AND day >= ?
                    GROUP BY country, region ORDER BY visits DESC LIMIT 5`).bind(from),
    env.DB.prepare(`SELECT system AS label, COUNT(*) AS visits FROM events WHERE kind = 'scroll' AND system IS NOT NULL AND day >= ? GROUP BY system ORDER BY visits DESC LIMIT 6`).bind(from),
    env.DB.prepare(`SELECT browser AS label, COUNT(*) AS visits FROM events WHERE kind = 'scroll' AND browser IS NOT NULL AND day >= ? GROUP BY browser ORDER BY visits DESC LIMIT 6`).bind(from),
    env.DB.prepare(`SELECT lang AS label, COUNT(*) AS visits FROM events WHERE kind = 'scroll' AND lang IS NOT NULL AND day >= ? GROUP BY lang ORDER BY visits DESC LIMIT 6`).bind(from),
    // One row per source and campaign: a utm_source wins over the referring site's name.
    env.DB.prepare(`SELECT CASE WHEN src IS NOT NULL THEN src WHEN ref = '' THEN 'Direct' ELSE ref END AS source, cmp, COUNT(*) AS visits
                    FROM events WHERE kind = 'scroll' AND ref IS NOT NULL AND day >= ?
                    GROUP BY source, cmp ORDER BY visits DESC LIMIT 8`).bind(from),
    env.DB.prepare(`SELECT name, COUNT(*) AS clicks FROM goals WHERE day >= ? GROUP BY name ORDER BY clicks DESC LIMIT 8`).bind(from),
  ]);
  const stuck = await env.DB
    .prepare(`SELECT path, SUM(kind = 'rage') AS rage, SUM(kind = 'dead') AS dead
              FROM signals WHERE day >= ? GROUP BY path ORDER BY rage * 3 + dead DESC LIMIT 5`)
    .bind(from)
    .all();
  const t = totals.results[0];
  return {
    visits: t.visits || 0,
    clicks: t.clicks || 0,
    days: perDay.results,
    screens: perScreen.results,
    recorded: sessions.results[0].n,
    halfway: middle.results[0] ? middle.results[0].y : null,
    topPage: top.results[0] || null,
    countries: places.results,
    regions: areas.results,
    systems: systems.results,
    browsers: browsers.results,
    languages: tongues.results,
    sources: sources.results,
    goals: goals.results,
    rage: signals.results[0].rage || 0,
    dead: signals.results[0].dead || 0,
    stuck: stuck.results,
  };
}

async function checkPassword(request, env) {
  const password = env.VIEW_PASSWORD || '';
  if (password.length < MIN_PASSWORD) {
    return new Response(`Set VIEW_PASSWORD (at least ${MIN_PASSWORD} characters). See the README.`, { status: 503 });
  }

  const ask = new Response('Password needed.', {
    status: 401,
    headers: { 'WWW-Authenticate': 'Basic realm="quietmap", charset="UTF-8"' },
  });

  const header = request.headers.get('Authorization') || '';
  if (!header.startsWith('Basic ')) return ask;

  let given;
  try {
    const bytes = Uint8Array.from(atob(header.slice(6)), (c) => c.charCodeAt(0));
    const pair = new TextDecoder().decode(bytes);
    given = pair.slice(pair.indexOf(':') + 1); // any user name will do
  } catch {
    return ask;
  }

  // Every attempt counts, right or wrong, and is checked first. Otherwise a
  // correct guess would still get in after "too many tries".
  if (env.LOGIN_LIMIT) {
    const { success } = await env.LOGIN_LIMIT.limit({ key: visitorKey(request) });
    if (!success) return new Response('Too many requests. Wait a minute.', { status: 429 });
  }
  return (await sameText(given, password)) ? null : ask;
}

// Compares fingerprints so the timing says nothing about the password.
async function sameText(a, b) {
  const hash = async (s) => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
  const [x, y] = await Promise.all([hash(a), hash(b)]);
  return x.reduce((diff, byte, i) => diff | (byte ^ y[i]), 0) === 0;
}

async function pages(url, env) {
  const { results } = await env.DB
    .prepare(`SELECT path, device,
                     SUM(kind = 'click') AS clicks,
                     SUM(kind = 'scroll') AS views
              FROM events WHERE day >= ?
              GROUP BY path, device ORDER BY views DESC, clicks DESC LIMIT 200`)
    .bind(since(url))
    .all();
  return { pages: results };
}

async function map(url, env) {
  const path = url.searchParams.get('path');
  const device = url.searchParams.get('device');
  if (!path || (device !== 'phone' && device !== 'desktop')) {
    return json({ error: 'Needs path and device=phone or desktop.' }, 400);
  }
  const where = [path, device, since(url)];

  const [clicks, depths, size, total, trouble] = await env.DB.batch([
    env.DB.prepare(`SELECT x, y, page_w AS w, page_h AS h FROM events
                    WHERE path = ? AND device = ? AND kind = 'click' AND day >= ?
                    ORDER BY id DESC LIMIT ${MAX_POINTS}`).bind(...where),
    env.DB.prepare(`SELECT CAST(y * 20 AS INTEGER) AS band, COUNT(*) AS n FROM events
                    WHERE path = ? AND device = ? AND kind = 'scroll' AND day >= ?
                    GROUP BY band`).bind(...where),
    // The most common page size, which is what a screenshot should match.
    env.DB.prepare(`SELECT page_w AS w, page_h AS h FROM events WHERE path = ? AND device = ? AND day >= ?
                    GROUP BY page_w, page_h ORDER BY COUNT(*) DESC, page_w LIMIT 1`).bind(...where),
    env.DB.prepare(`SELECT COUNT(*) AS n FROM events
                    WHERE path = ? AND device = ? AND kind = 'click' AND day >= ?`).bind(...where),
    env.DB.prepare(`SELECT kind, x, y, page_w AS w, page_h AS h FROM signals
                    WHERE path = ? AND device = ? AND day >= ?
                    ORDER BY id DESC LIMIT ${MAX_POINTS}`).bind(...where),
  ]);

  return json({
    size: size.results[0] || null,
    total: total.results[0].n,
    clicks: clicks.results,
    scroll: reached(depths.results),
    stuck: trouble.results,
  });
}

// From "how far each visit got" to "share of visits that saw each 5% band".
export function reached(rows) {
  const stopped = Array(20).fill(0);
  for (const { band, n } of rows) stopped[Math.min(band, 19)] += n;
  const views = stopped.reduce((a, b) => a + b, 0);
  let left = views;
  const bands = stopped.map((n) => {
    const seen = views ? left / views : 0;
    left -= n;
    return Math.round(seen * 1000) / 1000;
  });
  return { views, bands };
}

const visitorKey = (request) => request.headers.get('CF-Connecting-IP') || 'local';
const number = (value, fallback) => (Number(value) > 0 ? Number(value) : fallback);
const daysAgo = (n) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
const since = (url) => daysAgo(Math.min(number(url.searchParams.get('days'), 30), 365) - 1);
const empty = (status) => new Response(null, { status });
const json = (body, status = 200) =>
  Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
