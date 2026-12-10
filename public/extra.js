// Tabs, the overview and the replay player. Page addresses come from visitors, so
// they are only ever written with textContent.
(() => {
  const $ = (id) => document.getElementById(id);
  const el = (tag, text) => {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const plural = (n, word) => `${n.toLocaleString('en')} ${word}${n === 1 ? '' : 's'}`;
  const tabs = document.querySelectorAll('input[name="tab"]');
  const panels = { overview: $('tab-overview'), maps: $('tab-maps'), replays: $('tab-replays') };
  const loaded = {};
  let player = null;
  let ticker = null;
  let opening = 0; // which visit the player is being opened for
  let dragging = false;
  let overviewCall = 0;

  async function get(url) {
    const response = await fetch(url);
    if (!response.ok) throw new Error(String(response.status));
    return response.json();
  }

  function show(name, remember = true) {
    if (!panels[name]) name = 'overview';
    for (const [key, panel] of Object.entries(panels)) panel.hidden = key !== name;
    for (const input of tabs) input.checked = input.value === name;
    if (remember && name !== 'maps') history.replaceState(null, '', `?tab=${name}`);
    if (name === 'maps' && !loaded.maps) { loaded.maps = true; window.quietmapMaps.start(); }
    if (name === 'overview') overview();
    if (name === 'replays') replays();
    if (name !== 'replays') stopPlayer();
  }

  for (const input of tabs) input.addEventListener('change', () => show(input.value));

  // ---- Overview
  // "/" is how a computer says the front page; people say "Home page".
  const pageName = (path) => (path === '/' ? 'Home page' : path);
  // Two letters from Cloudflare, shown as a name. Nothing finer than a country is ever stored.
  const names = typeof Intl.DisplayNames === 'function' ? new Intl.DisplayNames(['en'], { type: 'region' }) : null;
  const countryName = (code) => {
    if (!code) return 'Unknown';
    try { return names ? names.of(code) : code; } catch { return code; }
  };
  const clock = (ms) => new Date(ms).toLocaleString('en', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
  const when = (day) => new Date(`${day}T00:00:00Z`).toLocaleDateString('en', { day: 'numeric', month: 'short', timeZone: 'UTC' });

  async function overview() {
    const days = Number($('overviewDays').value);
    const mine = ++overviewCall;
    $('overviewMessage').hidden = false;
    $('overviewMessage').textContent = 'Loading…';
    let data;
    try {
      data = await get(`/api/overview?days=${days}`);
    } catch {
      $('overviewMessage').textContent = 'Couldn’t load your data. Check your connection, then reload.';
      return;
    }
    if (mine !== overviewCall) return;
    if (!data.visits && !data.clicks) {
      $('overviewMessage').textContent = 'No visits yet. Add the tracker line to your site, then open a page.';
      $('overviewBody').hidden = true;
      return;
    }
    $('overviewMessage').hidden = true;
    $('overviewBody').hidden = false;

    const screens = Object.fromEntries(data.screens.map((s) => [s.device, s.visits]));
    const total = (screens.desktop || 0) + (screens.phone || 0);
    const phone = total ? Math.round(((screens.phone || 0) / total) * 100) : 0;
    const span = days === 7 ? 'the last 7 days' : `the last ${days} days`;
    const lead = [`${plural(data.visits, 'visit')} in ${span}.`];
    if (data.halfway !== null && data.visits > 2) lead.push(`Half of them scrolled at least ${Math.round(data.halfway * 100)}% down the page.`);
    if (data.topPage) lead.push(`Most visited: ${pageName(data.topPage.path)}.`);
    $('lead').textContent = lead.join(' ');

    // Zero is not news: only say what there is. Each fact is a [big value, small label] pair.
    const stat = (n, word) => [n.toLocaleString('en'), n === 1 ? word : `${word}s`];
    const facts = [stat(data.clicks, 'click')];
    facts.push(total && !phone ? ['Computer', 'all visits'] : [`${phone}%`, 'on a phone', false, phone]);
    const known = (data.countries || []).reduce((n, c) => n + c.visits, 0);
    if (known) {
      const [first, second] = data.countries;
      const share = Math.round((first.visits / known) * 100);
      const inside = (data.regions || []).find((r) => r.country === first.country);
      const area = inside && inside.visits > 1 ? `, mainly ${inside.region}` : '';
      facts.push([countryName(first.country), second ? `${share}% of visits${area}` : `all visits${area}`, true, share]);
    }
    if (data.rage) facts.push(stat(data.rage, 'rage click'));
    if (data.dead) facts.push(stat(data.dead, 'dead click'));
    if (data.recorded) facts.push(stat(data.recorded, 'recorded visit'));
    $('overviewFacts').replaceChildren(...facts.map(([value, label, wide, pct]) => {
      const li = el('li');
      if (wide) li.className = 'wide';
      li.append(el('b', value), el('span', label));
      if (pct !== undefined) {
        const viz = el('i');
        viz.className = 'share';
        viz.style.setProperty('--p', `${Math.max(0, Math.min(100, pct))}`);
        viz.setAttribute('aria-hidden', 'true');
        li.append(viz);
      }
      return li;
    }));

    drawChart(data.days, days);
    drawStuck(data.stuck);
    drawSources(data.sources || []);
    drawGoals(data.goals || []);
    drawWho(data);
    latestVisits();
  }

  function drawChart(rows, days) {
    const byDay = new Map(rows.map((r) => [r.day, r.visits]));
    const series = [];
    // Start at the first day with visits (at least a week), so a new site is not a flat line.
    const first = rows.length ? Math.floor((Date.now() - new Date(`${rows[0].day}T00:00:00Z`)) / 86400000) + 1 : 7;
    days = Math.min(days, Math.max(7, first));
    $('chartNote').textContent = 'Only one day of data so far. The chart fills in as days go by.';
    $('chartNote').hidden = rows.length !== 1;
    for (let i = days - 1; i >= 0; i -= 1) {
      const day = new Date(Date.now() - i * 86400000).toISOString().slice(0, 10);
      series.push({ day, visits: byDay.get(day) || 0 });
    }
    const peak = Math.max(1, ...series.map((d) => d.visits));
    const top = series.find((d) => d.visits === peak);
    $('chart').setAttribute('aria-label', `Visits per day, busiest day ${when(top.day)} with ${peak}. The same numbers are in the table below.`);
    $('chart').replaceChildren(...series.map((d) => {
      const bar = el('i');
      bar.style.height = `${Math.max(d.visits ? 3 : 1, (d.visits / peak) * 100)}%`;
      bar.title = `${when(d.day)}: ${plural(d.visits, 'visit')}`;
      if (d === top) bar.dataset.peak = '';
      return bar;
    }));
    $('chartAxis').replaceChildren(el('span', when(series[0].day)), el('span', `Busiest: ${when(top.day)}, ${plural(peak, 'visit')}`), el('span', when(series[series.length - 1].day)));
    $('chartRows').replaceChildren(...series.slice().reverse().map((d) => {
      const row = el('tr');
      row.append(el('td', when(d.day)), el('td', String(d.visits)));
      return row;
    }));
  }

  function drawStuck(rows) {
    $('stuckNone').hidden = rows.length > 0;
    $('stuckTable').hidden = !rows.length;
    $('stuckRows').replaceChildren(...rows.map((r) => {
      const row = el('tr');
      const cell = el('td');
      const link = el('a', pageName(r.path));
      link.title = r.path;
      link.href = `?${new URLSearchParams({ tab: 'maps', path: r.path, view: 'stuck' })}`;
      link.addEventListener('click', (event) => {
        event.preventDefault();
        history.replaceState(null, '', link.getAttribute('href'));
        loaded.maps = false;
        show('maps', false);
      });
      cell.append(link);
      row.append(cell, el('td', String(r.rage)), el('td', String(r.dead)));
      return row;
    }));
  }

  function drawSources(rows) {
    $('sourcesNone').hidden = rows.length > 0;
    $('sourcesTable').hidden = !rows.length;
    const topSource = Math.max(1, ...rows.map((r) => r.visits));
    $('sourcesRows').replaceChildren(...rows.map((r) => {
      const row = el('tr');
      row.style.setProperty('--w', `${Math.round((r.visits / topSource) * 100)}%`);
      row.append(el('td', r.source), el('td', r.cmp || ''), el('td', String(r.visits)));
      return row;
    }));
  }

  function drawGoals(rows) {
    $('goalsNone').hidden = rows.length > 0;
    $('goalsTable').hidden = !rows.length;
    const topGoal = Math.max(1, ...rows.map((r) => r.clicks));
    $('goalsRows').replaceChildren(...rows.map((r) => {
      const row = el('tr');
      row.style.setProperty('--w', `${Math.round((r.clicks / topGoal) * 100)}%`);
      row.append(el('td', r.name), el('td', String(r.clicks)));
      return row;
    }));
  }

  // Three short lists. Labels are broad on purpose: no versions, nothing that picks out one visitor.
  function drawWho(data) {
    const language = typeof Intl.DisplayNames === 'function' ? new Intl.DisplayNames(['en'], { type: 'language' }) : null;
    const nameOf = (code) => { try { return language ? language.of(code) : code; } catch { return code; } };
    const groups = [['System', data.systems], ['Browser', data.browsers], ['Language', (data.languages || []).map((l) => ({ ...l, label: nameOf(l.label) }))]];
    $('who').replaceChildren(...groups.map(([title, list]) => {
      const box = el('div');
      box.append(el('h3', title));
      const known = (list || []).reduce((n, r) => n + r.visits, 0);
      if (!known) {
        box.append(el('p', 'Nothing recorded yet.'));
        box.lastChild.className = 'note';
        return box;
      }
      const ul = el('ul');
      ul.className = 'latest';
      for (const r of list) ul.append(el('li', `${r.label}, ${Math.round((r.visits / known) * 100)}%`));
      box.append(ul);
      return box;
    }));
  }

  // The newest recorded visits, so a replay is one click from the front page.
  async function latestVisits() {
    let list = [];
    try {
      ({ sessions: list } = await get('/api/sessions?days=30'));
    } catch {
      list = [];
    }
    $('latestBox').hidden = !list.length;
    $('latest').replaceChildren(...list.slice(0, 3).map((s) => {
      const item = el('li');
      const watchIt = el('button', clock(s.start));
      watchIt.type = 'button';
      watchIt.className = 'link';
      watchIt.addEventListener('click', () => { show('replays'); watch(s); });
      item.append(watchIt, el('span', `${s.device === 'phone' ? 'Phone' : 'Computer'}, ${pageName(s.path)}, ${length(s.end - s.start)}`));
      return item;
    }));
  }

  $('overviewDays').addEventListener('change', overview);

  // ---- Replays
  const length = (ms) => {
    const s = Math.max(1, Math.round(ms / 1000));
    return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`;
  };

  async function replays() {
    $('replayMessage').hidden = false;
    $('replayMessage').textContent = 'Loading…';
    let list;
    try {
      ({ sessions: list } = await get(`/api/sessions?days=${$('replayDays').value}`));
    } catch {
      $('replayMessage').textContent = 'Couldn’t load your data. Check your connection, then reload.';
      return;
    }
    $('sessionTable').hidden = !list.length;
    if (!list.length) {
      $('replayMessage').replaceChildren(
        el('p', 'No recorded visits in this period. Replays are off until you add data-record="on" to the tracker line, and they skip visitors in Europe.'),
      );
      return;
    }
    $('replayMessage').hidden = true;
    $('sessionRows').replaceChildren(...list.map((s) => {
      const row = el('tr');
      const first = el('td');
      const open = el('button', clock(s.start));
      open.type = 'button';
      open.className = 'link';
      open.addEventListener('click', () => watch(s));
      first.append(open);
      row.append(first, el('td', s.device === 'phone' ? 'Phone' : 'Desktop'), el('td', [s.system, s.browser].filter(Boolean).join(' ') || 'Unknown'), el('td', countryName(s.country)), el('td', pageName(s.path)), el('td', length(s.end - s.start)));
      return row;
    }));
  }

  // Shrink the recorded window to fit the page, never beyond its real size.
  function fit() {
    if (!player || !player.iframe) return;
    const width = Number(player.iframe.getAttribute('width')) || player.iframe.offsetWidth;
    const height = Number(player.iframe.getAttribute('height')) || player.iframe.offsetHeight;
    if (!width || !height) return;
    const scale = Math.min(1, $('player').clientWidth / width);
    player.wrapper.style.transformOrigin = 'top left';
    player.wrapper.style.transform = `scale(${scale})`;
    $('player').style.height = `${Math.round(height * scale)}px`;
  }

  // A stored piece is untrusted, so it is only opened up to a size limit.
  const LIMIT = 12 * 1024 * 1024;
  const unpack = async (text) => {
    const bytes = Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
    const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip')).getReader();
    const parts = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > LIMIT) { await reader.cancel(); throw new Error('too large'); }
      parts.push(value);
    }
    return JSON.parse(await new Blob(parts).text());
  };

  function stopPlayer() {
    opening += 1; // anything still loading is cancelled
    clearInterval(ticker);
    if (player) {
      player.pause();
      try { player.destroy(); } catch { /* already gone */ }
    }
    player = null;
    $('player').replaceChildren();
    $('playerBox').hidden = true;
  }

  $('closePlayer').addEventListener('click', stopPlayer);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('playerBox').hidden) stopPlayer(); });

  async function watch(session) {
    stopPlayer();
    const mine = opening;
    $('playerBox').hidden = false;
    $('playerTitle').textContent = `${session.path} on ${session.device === 'phone' ? 'a phone' : 'a computer'}`;
    $('player').textContent = 'Loading the visit…';
    let events;
    try {
      const { chunks } = await get(`/api/replay?sid=${encodeURIComponent(session.sid)}`);
      events = [];
      for (const chunk of chunks) {
        events.push(...(await unpack(chunk)));
        if (mine !== opening) return;
      }
      events.sort((a, b) => a.timestamp - b.timestamp);
    } catch {
      if (mine === opening) $('player').textContent = 'Couldn’t open this visit. It may be incomplete.';
      return;
    }
    if (mine !== opening) return;
    if (events.length < 2 || !window.rrwebReplay) {
      $('player').textContent = 'This visit has nothing to play.';
      return;
    }
    $('player').replaceChildren();
    $('playerBox').scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    try {
      player = new window.rrwebReplay.Replayer(events, {
        root: $('player'),
        skipInactive: $('quiet').checked,
        speed: Number($('speed').value),
        showWarning: false,
        mouseTail: { duration: 600, lineWidth: 2, strokeStyle: '#2a78d6' },
      });
    } catch {
      player = null;
      $('player').textContent = 'This visit is incomplete and cannot be played.';
      return;
    }
    const total = player.getMetaData().totalTime || 1;
    fit();
    player.on('resize', fit);
    player.on('finish', () => { $('play').textContent = 'Replay'; });
    $('play').textContent = 'Pause';
    player.play(0);
    clearInterval(ticker);
    ticker = setInterval(() => {
      if (!player || dragging) return;
      const now = player.getCurrentTime();
      $('scrub').value = String(Math.round((now / total) * 1000));
      $('clock').textContent = `${Math.floor(now / 60000)}:${String(Math.floor(now / 1000) % 60).padStart(2, '0')}`;
    }, 250);
    $('player').dataset.total = String(total);
  }

  $('play').addEventListener('click', () => {
    if (!player) return;
    if ($('play').textContent === 'Pause') {
      player.pause();
      $('play').textContent = 'Play';
    } else {
      player.play($('play').textContent === 'Replay' ? 0 : player.getCurrentTime());
      $('play').textContent = 'Pause';
    }
  });
  $('scrub').addEventListener('pointerdown', () => { dragging = true; });
  addEventListener('pointerup', () => { dragging = false; });
  $('scrub').addEventListener('change', () => {
    if (!player) return;
    const at = (Number($('scrub').value) / 1000) * Number($('player').dataset.total);
    const playing = $('play').textContent === 'Pause';
    if (playing) player.play(at); else player.pause(at);
  });
  $('speed').addEventListener('change', () => player && player.setConfig({ speed: Number($('speed').value) }));
  $('quiet').addEventListener('change', () => player && player.setConfig({ skipInactive: $('quiet').checked }));
  $('replayDays').addEventListener('change', () => { stopPlayer(); replays(); });
  addEventListener('resize', fit);

  const wanted = new URLSearchParams(location.search);
  // Old links to a map (no tab) still open the maps.
  show(wanted.get('tab') || (wanted.has('path') ? 'maps' : 'overview'), false);
})();
