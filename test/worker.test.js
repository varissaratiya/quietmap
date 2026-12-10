// Runs the Worker against an in-memory database. No Cloudflare account needed: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { gzipSync } from 'node:zlib';
import worker, { parse, parseChunk, reached, agent, language } from '../src/worker.js';

const PASSWORD = 'test-only-password';
const SITE = 'https://example.com';
const schema = readFileSync(new URL('../schema.sql', import.meta.url), 'utf8');

// The few D1 methods the Worker uses, on top of Node's own SQLite.
function database() {
  const db = new DatabaseSync(':memory:');
  db.exec(schema);
  const statement = (sql, args = []) => ({
    bind: (...next) => statement(sql, next),
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    first: async (column) => db.prepare(sql).get(...args)?.[column] ?? null,
  });
  return {
    prepare: (sql) => statement(sql),
    batch: async (list) => Promise.all(list.map((s) => s.all())),
    rows: () => db.prepare('SELECT * FROM events').all(),
    table: (name) => db.prepare(`SELECT * FROM ${name}`).all(),
  };
}

const environment = (extra = {}) => ({
  DB: database(),
  ASSETS: { fetch: async () => new Response('file') },
  ALLOWED_ORIGINS: SITE,
  VIEW_PASSWORD: PASSWORD,
  ...extra,
});

const batch = (extra = {}) => ({
  path: '/about?email=a@b.c#top',
  device: 'phone',
  w: 390,
  h: 2000,
  events: [{ k: 'click', x: 0.5, y: 0.25 }, { k: 'scroll', x: 0, y: 0.6 }],
  ...extra,
});

const send = (env, body, origin = SITE) => worker.fetch(new Request('https://map.test/collect', {
  method: 'POST',
  headers: origin ? { Origin: origin } : {},
  body: typeof body === 'string' ? body : JSON.stringify(body),
}), env);

const view = (env, path, password = PASSWORD) => worker.fetch(new Request(`https://map.test${path}`, {
  headers: password === null ? {} : { Authorization: `Basic ${btoa(`me:${password}`)}` },
}), env);

const fromCountry = (code) => (url, init) => {
  const req = new Request(url, init);
  Object.defineProperty(req, 'cf', { value: typeof code === 'object' ? code : { country: code } });
  return req;
};

test('stores the country and nothing finer', async () => {
  const env = environment();
  const req = fromCountry({ country: 'US', city: 'Austin', region: 'Texas', postalCode: '78701', latitude: '30.2', longitude: '-97.7' })(
    'https://map.test/collect', { method: 'POST', headers: { Origin: SITE }, body: JSON.stringify(batch()) });
  assert.equal((await worker.fetch(req, env)).status, 204);
  const rows = env.DB.rows();
  assert.ok(rows.every((r) => r.country === 'US'));
  assert.ok(rows.every((r) => r.region === 'Texas'));
  assert.doesNotMatch(JSON.stringify(rows), /Austin|78701|30\.2|97\.7/);
});

test('an unknown or odd country is stored as nothing', async () => {
  for (const code of [undefined, 'XX', 'T1', 'usa', '']) {
    const env = environment();
    const req = fromCountry(code)('https://map.test/collect', { method: 'POST', headers: { Origin: SITE }, body: JSON.stringify(batch()) });
    await worker.fetch(req, env);
    assert.ok(env.DB.rows().every((r) => r.country === null), String(code));
  }
});

test('saves a batch and drops the query string', async () => {
  const env = environment();
  assert.equal((await send(env, batch())).status, 204);
  const rows = env.DB.rows();
  assert.equal(rows.length, 2);
  assert.equal(rows[0].path, '/about');
});

test('refuses other sites and requests with no origin', async () => {
  const env = environment();
  assert.equal((await send(env, batch(), 'https://elsewhere.test')).status, 403);
  assert.equal((await send(env, batch(), null)).status, 403);
  assert.equal(env.DB.rows().length, 0);
});

test('refuses bad or oversized data', async () => {
  const env = environment();
  assert.equal((await send(env, 'not json')).status, 400);
  assert.equal((await send(env, batch({ events: [{ k: 'click', x: 7, y: 0 }] }))).status, 400);
  assert.equal((await send(env, batch({ device: 'fridge' }))).status, 400);
  assert.equal((await send(env, 'x'.repeat(5000))).status, 413);
  assert.equal(env.DB.rows().length, 0);
});

test('stops saving at the hourly and daily limits', async () => {
  const env = environment({ DAILY_LIMIT: '12' }); // so 2 an hour
  assert.equal((await send(env, batch())).status, 204);
  assert.equal((await send(env, batch())).status, 429);
  assert.equal(env.DB.rows().length, 2);
});

test('a correct password is refused once the attempt limit is hit', async () => {
  const env = environment({ LOGIN_LIMIT: { limit: async () => ({ success: false }) } });
  assert.equal((await view(env, '/api/pages')).status, 429);
});

test('scrolling further later moves the same visit down', async () => {
  const env = environment();
  await send(env, batch({ events: [{ k: 'scroll', x: 0, y: 0.3 }] }));
  await send(env, batch({ events: [{ k: 'scroll', x: 0, y: 0.9, from: 0.3 }] }));
  const rows = env.DB.rows();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].y, 0.9);
  assert.equal((await send(env, batch({ events: [{ k: 'scroll', x: 0, y: 0.2, from: 0.9 }] }))).status, 400);
});

test('keeps the maps behind the password', async () => {
  const env = environment();
  for (const path of ['/', '/index.html', '/api/pages', '/api/map?path=/about&device=phone', '/demo.html']) {
    assert.equal((await view(env, path, null)).status, 401, path);
    assert.equal((await view(env, path, 'wrong')).status, 401, path);
  }
  assert.equal((await view(env, '/api/pages')).status, 200);
});

test('shows nothing if the password is missing or short', async () => {
  assert.equal((await view(environment({ VIEW_PASSWORD: '' }), '/api/pages', '')).status, 503);
  assert.equal((await view(environment({ VIEW_PASSWORD: 'short' }), '/api/pages', 'short')).status, 503);
});

test('returns clicks and scroll depth for one page and screen type', async () => {
  const env = environment();
  await send(env, batch());
  await send(env, batch({ device: 'desktop' }));
  const body = await (await view(env, '/api/map?path=/about&device=phone')).json();
  assert.deepEqual({ ...body.clicks[0] }, { x: 0.5, y: 0.25, w: 390, h: 2000 });
  assert.equal(body.total, 1);
  assert.deepEqual({ ...body.size }, { w: 390, h: 2000 });
  assert.equal(body.scroll.views, 1);
  assert.equal(body.scroll.bands[0], 1);
  assert.equal(body.scroll.bands[19], 0);
});

test('turns stopping points into share of visits reached', () => {
  const { views, bands } = reached([{ band: 4, n: 1 }, { band: 20, n: 1 }]);
  assert.equal(views, 2);
  assert.equal(bands[4], 1);
  assert.equal(bands[5], 0.5);
  assert.equal(bands[19], 0.5);
});

test('parse keeps only the path', () => {
  assert.equal(parse(JSON.stringify(batch())).path, '/about');
});

test('keeps rage and dead clicks apart from ordinary clicks', async () => {
  const env = environment();
  const events = [{ k: 'click', x: 0.4, y: 0.4 }, { k: 'rage', x: 0.4, y: 0.4 }, { k: 'dead', x: 0.1, y: 0.2 }];
  assert.equal((await send(env, batch({ events }))).status, 204);
  assert.equal(env.DB.rows().length, 1);
  assert.deepEqual(env.DB.table('signals').map((r) => r.kind), ['rage', 'dead']);
  const map = await (await view(env, '/api/map?path=/about&device=phone')).json();
  assert.equal(map.stuck.length, 2);
  assert.equal((await send(env, batch({ events: [{ k: 'zoom', x: 0, y: 0 }] }))).status, 400);
});

const NOW = Date.now();
const chunkUrl = (extra = {}) => `https://map.test/rec?${new URLSearchParams({
  s: 'abcdef123456abcd', n: '0', p: '/about?x=1', d: 'desktop', w: '1280', h: '3000', a: String(NOW), z: String(NOW + 9000), ...extra,
})}`;
const piece = (url, body = gzipSync('[{"type":4}]'), origin = SITE) => worker.fetch(new Request(url, {
  method: 'POST', headers: origin ? { Origin: origin } : {}, body,
}), environment.last);

test('stores a replay piece and lists it for the owner only', async () => {
  const env = environment();
  environment.last = env;
  assert.equal((await piece(chunkUrl())).status, 204);
  assert.equal((await piece(chunkUrl({ n: '1', a: String(NOW + 9000), z: String(NOW + 19000) }))).status, 204);
  assert.equal((await piece(chunkUrl())).status, 204); // a repeat is ignored, not doubled
  assert.equal(env.DB.table('recordings').length, 2);
  assert.equal(env.DB.table('recordings')[0].path, '/about');

  const list = await (await view(env, '/api/sessions?days=7')).json();
  assert.equal(list.sessions.length, 1);
  assert.equal(list.sessions[0].chunks, 2);
  const one = await (await view(env, '/api/replay?sid=abcdef123456abcd')).json();
  assert.equal(one.chunks.length, 2);
  assert.equal((await view(env, '/api/replay?sid=abcdef123456abcd', null)).status, 401);
  assert.equal((await view(env, '/api/replay?sid=nope')).status, 400);
});

const pieceFrom = (code, url, env) => {
  const req = fromCountry(code)(url, { method: 'POST', headers: { Origin: SITE }, body: gzipSync('[{"type":4}]') });
  return worker.fetch(req, env);
};

test('never records a visitor from Europe, and labels the others by country', async () => {
  const env = environment();
  for (const code of ['DE', 'GB', 'FR', 'CH', 'NO']) {
    assert.equal((await pieceFrom(code, chunkUrl({ s: `eu${code}abcdef123456` }), env)).status, 204);
  }
  assert.equal(env.DB.table('recordings').length, 0);
  assert.equal((await pieceFrom('US', chunkUrl(), env)).status, 204);
  assert.equal((await pieceFrom('TH', chunkUrl({ s: 'thaiabcdef123456' }), env)).status, 204);
  assert.deepEqual(env.DB.table('recordings').map((r) => r.country).sort(), ['TH', 'US']);
  const list = await (await view(env, '/api/sessions?days=7')).json();
  assert.deepEqual(list.sessions.map((x) => x.country).sort(), ['TH', 'US']);
});

test('region is kept for counts only: never Europe, never replays', async () => {
  const env = environment();
  const visit = (cf) => worker.fetch(fromCountry(cf)('https://map.test/collect', { method: 'POST', headers: { Origin: SITE }, body: JSON.stringify(batch()) }), env);
  await visit({ country: 'DE', region: 'Bavaria' });
  assert.ok(env.DB.rows().every((r) => r.country === 'DE' && r.region === null));
  await visit({ country: 'US', region: 'New York<script>' });
  assert.ok(env.DB.rows().some((r) => r.region === 'New Yorkscript'));
  const rec = fromCountry({ country: 'US', region: 'Texas' })(chunkUrl(), { method: 'POST', headers: { Origin: SITE }, body: gzipSync('[{"type":4}]') });
  await worker.fetch(rec, env);
  assert.deepEqual(Object.keys(env.DB.table('recordings')[0]).includes('region'), false);
});

const UA = {
  iphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
  pixel: 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
  linkedin: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [LinkedInApp]/9.30',
  edge: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0',
  firefox: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:133.0) Gecko/20100101 Firefox/133.0',
  chromeIos: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1',
};
const withHeaders = (headers) => new Request('https://map.test/collect', { headers });

test('turns the browser string into two broad labels, with no versions', () => {
  assert.deepEqual(agent(withHeaders({ 'User-Agent': UA.iphone })), { system: 'iOS', browser: 'Safari' });
  assert.deepEqual(agent(withHeaders({ 'User-Agent': UA.pixel })), { system: 'Android', browser: 'Chrome' });
  assert.deepEqual(agent(withHeaders({ 'User-Agent': UA.linkedin })), { system: 'iOS', browser: 'In-app' });
  assert.deepEqual(agent(withHeaders({ 'User-Agent': UA.edge })), { system: 'Windows', browser: 'Edge' });
  assert.deepEqual(agent(withHeaders({ 'User-Agent': UA.firefox })), { system: 'macOS', browser: 'Firefox' });
  assert.deepEqual(agent(withHeaders({ 'User-Agent': UA.chromeIos })), { system: 'iOS', browser: 'Chrome' });
  assert.deepEqual(agent(withHeaders({})), { system: 'Other', browser: 'Other' });
  assert.doesNotMatch(JSON.stringify(agent(withHeaders({ 'User-Agent': UA.pixel }))), /\d/);
});

test('keeps only the main language', () => {
  assert.equal(language(withHeaders({ 'Accept-Language': 'th-TH,th;q=0.9,en;q=0.8' })), 'th');
  assert.equal(language(withHeaders({ 'Accept-Language': 'EN-us' })), 'en');
  assert.equal(language(withHeaders({ 'Accept-Language': '*' })), null);
  assert.equal(language(withHeaders({})), null);
});

test('saves browser, system, language and where the visit came from', async () => {
  const env = environment();
  const req = new Request('https://map.test/collect', {
    method: 'POST',
    headers: { Origin: SITE, 'User-Agent': UA.linkedin, 'Accept-Language': 'en-US,en;q=0.9' },
    body: JSON.stringify(batch({ ref: 'www.LinkedIn.com', src: 'Email', cmp: 'spring-launch' })),
  });
  assert.equal((await worker.fetch(req, env)).status, 204);
  const rows = env.DB.rows();
  assert.ok(rows.every((r) => r.system === 'iOS' && r.browser === 'In-app' && r.lang === 'en'));
  assert.ok(rows.every((r) => r.ref === 'linkedin.com' && r.src === 'email' && r.cmp === 'spring-launch'));
});

test('a visit with no referrer is direct, and odd tags are dropped', async () => {
  const env = environment();
  await send(env, batch());
  assert.ok(env.DB.rows().every((r) => r.ref === '' && r.src === null && r.cmp === null));
  await send(env, batch({ ref: 'https://evil.example/path?email=a@b.c', src: 'a b<c>', cmp: 'x'.repeat(60) }));
  const last = env.DB.rows().slice(-2);
  assert.ok(last.every((r) => r.ref === '' && r.src === null && r.cmp === null));
});

test('counts goal clicks by name and refuses odd names', async () => {
  const env = environment();
  assert.equal((await send(env, batch({ events: [{ k: 'goal', name: 'Book' }, { k: 'goal', name: 'book' }, { k: 'goal', name: 'email' }] }))).status, 204);
  assert.equal(env.DB.table('goals').length, 3);
  assert.equal(env.DB.rows().length, 0); // a goal is not a click or a visit
  assert.equal((await send(env, batch({ events: [{ k: 'goal', name: '<script>' }] }))).status, 400);
  assert.equal((await send(env, batch({ events: [{ k: 'goal' }] }))).status, 400);
  const data = await (await view(env, '/api/overview?days=7')).json();
  assert.deepEqual(data.goals, [{ name: 'book', clicks: 2 }, { name: 'email', clicks: 1 }]);
});

test('the overview groups sources, systems, browsers and languages', async () => {
  const env = environment();
  const visit = (ua, extra) => worker.fetch(new Request('https://map.test/collect', {
    method: 'POST', headers: { Origin: SITE, 'User-Agent': ua, 'Accept-Language': 'en' }, body: JSON.stringify(batch(extra)),
  }), env);
  await visit(UA.iphone, { ref: 'linkedin.com' });
  await visit(UA.iphone, { ref: 'linkedin.com' });
  await visit(UA.edge, {});
  const data = await (await view(env, '/api/overview?days=7')).json();
  assert.deepEqual(data.sources.map((r) => [r.source, r.visits]), [['linkedin.com', 2], ['Direct', 1]]);
  assert.deepEqual(data.systems, [{ label: 'iOS', visits: 2 }, { label: 'Windows', visits: 1 }]);
  assert.deepEqual(data.languages, [{ label: 'en', visits: 3 }]);
});

test('the overview lists where visits come from', async () => {
  const env = environment();
  for (const code of ['US', 'US', 'TH']) {
    await worker.fetch(fromCountry(code)('https://map.test/collect', { method: 'POST', headers: { Origin: SITE }, body: JSON.stringify(batch()) }), env);
  }
  const data = await (await view(env, '/api/overview?days=7')).json();
  assert.deepEqual(data.countries, [{ country: 'US', visits: 2 }, { country: 'TH', visits: 1 }]);
});

test('refuses replay pieces that are not what the recorder sends', async () => {
  const env = environment();
  environment.last = env;
  assert.equal((await piece(chunkUrl(), gzipSync('x'), 'https://evil.test')).status, 403);
  assert.equal((await piece(chunkUrl(), gzipSync('x'), null)).status, 403);
  assert.equal((await piece(chunkUrl(), new TextEncoder().encode('this is not compressed data at all'))).status, 400);
  assert.equal((await piece(chunkUrl({ s: 'short' }))).status, 400);
  assert.equal((await piece(chunkUrl({ d: 'tablet' }))).status, 400);
  assert.equal((await piece(chunkUrl({ z: String(NOW + 4000000) }))).status, 400); // longer than an hour
  assert.equal((await piece(chunkUrl({ a: String(NOW + 5 * 86400000), z: String(NOW + 5 * 86400000 + 10) }))).status, 400); // far-future forgery
  assert.equal((await piece(chunkUrl(), new Uint8Array(1100000).fill(0))).status, 413);
  assert.equal(env.DB.table('recordings').length, 0);
});

test('stops taking replay pieces when the daily limit is reached', async () => {
  const env = environment({ REC_DAILY_CHUNKS: '1' });
  environment.last = env;
  assert.equal((await piece(chunkUrl())).status, 204);
  assert.equal((await piece(chunkUrl({ n: '1' }))).status, 429);
});

test('checks replay piece details', () => {
  const ok = new URLSearchParams({ s: 'abcdef123456abcd', n: '3', p: '/a#b', d: 'phone', w: '390', h: '2000', a: String(NOW), z: String(NOW + 10) });
  assert.equal(parseChunk(ok).path, '/a');
  ok.set('n', '999');
  assert.equal(parseChunk(ok), null);
});

test('overview adds up visits, stuck clicks and recorded visits', async () => {
  const env = environment();
  environment.last = env;
  await send(env, batch({ events: [{ k: 'scroll', x: 0, y: 0.5 }, { k: 'rage', x: 0.1, y: 0.1 }, { k: 'dead', x: 0.2, y: 0.2 }] }));
  await piece(chunkUrl());
  const data = await (await view(env, '/api/overview?days=7')).json();
  assert.deepEqual([data.visits, data.rage, data.dead, data.recorded], [1, 1, 1, 1]);
  assert.equal(data.stuck[0].path, '/about');
});

test('a repeated replay piece costs no quota', async () => {
  const env = environment({ REC_DAILY_CHUNKS: '12' }); // so an hour allows 2
  environment.last = env;
  for (let i = 0; i < 5; i += 1) assert.equal((await piece(chunkUrl())).status, 204);
  assert.equal((await piece(chunkUrl({ n: '1' }))).status, 204); // second piece, still inside the hour's 2
  assert.equal((await piece(chunkUrl({ n: '2' }))).status, 429); // a burst costs the hour, not the day
  assert.equal(env.DB.table('recordings').length, 2);
});
