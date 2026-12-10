// The private map page. Page addresses come from visitors, so they are only ever
// written with textContent.
(() => {
  const $ = (id) => document.getElementById(id);
  const form = $('controls');
  const shots = new Map(); // screenshots, kept in this tab only
  let pages = [];
  let latest = null;
  let request = 0;

  const el = (tag, text) => {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const plural = (n, word) => `${n.toLocaleString('en')} ${word}${n === 1 ? '' : 's'}`;
  const choice = () => Object.fromEntries(new FormData(form));
  const shotKey = () => `${choice().path} ${choice().device}`;

  const say = (...nodes) => {
    $('message').replaceChildren(...nodes);
    $('message').hidden = !nodes.length;
  };

  async function get(url) {
    const response = await fetch(url);
    if (!response.ok) throw new Error(String(response.status));
    return response.json();
  }

  const failed = (retry) => {
    $('result').hidden = true;
    const button = el('button', 'Try again');
    button.type = 'button';
    button.className = 'button';
    button.addEventListener('click', retry);
    say(el('p', 'Couldn’t load your data. Check your connection, then try again.'), button);
  };

  const nothingYet = () => {
    const tag = `<script src="${location.origin}/t.js" defer></scr` + 'ipt>';
    say(el('p', 'No visits yet. Add this line to your site, then open a page.'), el('code', tag));
  };

  async function start() {
    say(el('p', 'Loading your pages…'));
    const wanted = new URLSearchParams(location.search);
    if (wanted.has('days')) form.elements.days.value = wanted.get('days');
    try {
      ({ pages } = await get(`/api/pages?days=${form.elements.days.value || 30}`));
    } catch {
      return failed(start);
    }
    form.hidden = false;
    if (wanted.get('layout')) form.elements.layout.value = wanted.get('layout');
    listPages(wanted.get('path'));
    for (const name of ['device', 'view']) {
      if (wanted.get(name)) form.elements[name].value = wanted.get(name);
    }
    // Open on a screen type that has data.
    const { path, device } = choice();
    if (!wanted.has('device') && !pages.some((p) => p.path === path && p.device === device)) {
      form.elements.device.value = device === 'desktop' ? 'phone' : 'desktop';
    }
    load();
  }

  function listPages(selected) {
    const paths = [...new Set(pages.map((p) => p.path))];
    form.elements.path.replaceChildren(...paths.map((path) => new Option(path === '/' ? 'Home page' : path, path)));
    if (paths.includes(selected)) form.elements.path.value = selected;
  }

  async function load() {
    const now = choice();
    const mine = ++request;
    if (!now.path) {
      $('result').hidden = true;
      return nothingYet();
    }
    history.replaceState(null, '', `?${new URLSearchParams({ tab: 'maps', ...now })}`);
    latest = null; // never redraw an earlier selection's data under this one
    try {
      const data = await get(`/api/map?${new URLSearchParams(now)}`);
      if (mine !== request) return;
      latest = data;
    } catch {
      if (mine === request) failed(load);
      return;
    }
    draw();
  }

  function draw() {
    if (!latest) return;
    const { view, device, layout } = choice();
    const { scroll, size, total } = latest;
    const stuck = view === 'stuck';
    const points = stuck ? latest.stuck : latest.clicks;

    if (!size || !size.w) {
      $('result').hidden = true;
      return say(el('p', `No ${device} visits to this page in this period.`));
    }
    say();
    $('result').hidden = false;

    const shot = shots.get(shotKey());
    $('backdrop')?.remove();
    if (shot) {
      const picture = el('img');
      picture.id = 'backdrop';
      picture.alt = '';
      picture.src = shot;
      $('stage').prepend(picture);
    }
    $('shotLabel').textContent = shot ? 'Change screenshot' : 'Add screenshot';

    const stage = $('stage');
    stage.dataset.device = device;
    stage.style.aspectRatio = `${size.w} / ${size.h}`;

    $('shotHint').textContent = `Screenshot it ${size.w.toLocaleString('en')} px wide.`;
    const clicks = place(points, size, device === 'desktop' && layout === 'centred');

    // Band 0 is the top 5%, so the last band most visits saw starts one step earlier.
    const reachedHalf = scroll.bands.filter((share) => share >= 0.5).length;
    const half = reachedHalf === 20 ? 100 : Math.max(0, reachedHalf - 1) * 5;
    const rage = latest.stuck.filter((c) => c.kind === 'rage').length;
    const facts = stuck
      ? [plural(rage, 'rage click'), plural(latest.stuck.length - rage, 'dead click')]
      : [plural(scroll.views, 'visit'), plural(total, 'click')];
    if (scroll.views && !stuck) facts.push(`Half of visits get ${half}% down`);

    const older = stuck ? 0 : total - latest.clicks.length; // beyond the newest 5,000
    const outside = points.length - clicks.length;
    if (older) facts.push(`Map uses the latest ${latest.clicks.length.toLocaleString('en')}`);
    if (outside) facts.push(`${plural(outside, 'click')} off this page size`);
    $('facts').replaceChildren(...facts.map((fact) => el('li', fact)));
    // Only ask about layout when it changes anything: desktop windows of different widths.
    form.elements.layout.closest('label').hidden = device !== 'desktop' || !points.some((c) => c.w !== size.w);

    const clicking = view !== 'scroll';
    $('heat').hidden = !clicking;
    $('bands').hidden = clicking;
    $('low').textContent = clicking ? (stuck ? 'Fewer stuck clicks' : 'Fewer clicks') : 'Seen by few';
    $('high').textContent = clicking ? (stuck ? 'More stuck clicks' : 'More clicks') : 'Seen by all';
    if (clicking) drawClicks(clicks, size);
    else drawScroll(scroll.bands);
    drawTable(clicking, clicks, scroll.bands, stuck);
  }

  // Move each click to where it would sit on a page of the shown size. A centred
  // column keeps its distance from the middle; a stretching page keeps its share.
  function place(clicks, size, centred) {
    if (!centred) return clicks;
    // Clicks that would fall off the shown page are left out, not piled on its edge.
    return clicks
      .map((c) => ({ x: 0.5 + ((c.x - 0.5) * c.w) / size.w, y: (c.y * c.h) / size.h }))
      .filter((c) => c.x >= 0 && c.x <= 1 && c.y >= 0 && c.y <= 1);
  }

  const rgb = (token) => {
    const hex = getComputedStyle(document.documentElement).getPropertyValue(token).trim().slice(1);
    return [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16));
  };

  // Add up soft dots, then colour each pixel by how much piled up there.
  // Summed as numbers, so busy spots keep their shape instead of maxing out.
  function drawClicks(clicks, size) {
    const canvas = $('heat');
    const width = Math.min($('stage').clientWidth, 1000);
    const height = Math.min(Math.round((width * size.h) / size.w), 8000);
    canvas.width = width;
    canvas.height = height;
    canvas.setAttribute('aria-label', `${choice().view === 'stuck' ? 'Stuck click' : 'Click'} heatmap of ${choice().path}. The same numbers are in the table below.`);
    if (!clicks.length) return;

    const radius = Math.max(16, Math.round(width * 0.03));
    const sum = new Float32Array(width * height);
    let peak = 0;
    for (const click of clicks) {
      const cx = Math.round(click.x * width);
      const cy = Math.round(click.y * height);
      for (let y = Math.max(0, cy - radius); y < Math.min(height, cy + radius); y += 1) {
        for (let x = Math.max(0, cx - radius); x < Math.min(width, cx + radius); x += 1) {
          const near = 1 - ((x - cx) ** 2 + (y - cy) ** 2) / radius ** 2;
          if (near <= 0) continue;
          const i = y * width + x;
          sum[i] += near * near;
          if (sum[i] > peak) peak = sum[i];
        }
      }
    }

    const pen = canvas.getContext('2d');
    const image = pen.createImageData(width, height);
    const stops = ['--heat-1', '--heat-2', '--heat-3'].map(rgb);
    for (let i = 0; i < sum.length; i += 1) {
      if (!sum[i]) continue;
      const heat = Math.sqrt(sum[i] / peak); // lets single clicks still show
      const step = heat < 0.5 ? 0 : 1;
      const t = heat * 2 - step;
      for (let c = 0; c < 3; c += 1) {
        image.data[i * 4 + c] = stops[step][c] + (stops[step + 1][c] - stops[step][c]) * t;
      }
      image.data[i * 4 + 3] = Math.round(Math.min(1, heat * 3) * 225);
    }
    pen.putImageData(image, 0, 0);
  }

  function drawScroll(bands) {
    $('bands').replaceChildren(...bands.map((share, i) => {
      const band = el('div');
      band.className = 'band';
      band.title = `${i * 5} to ${i * 5 + 5}% down: seen by ${Math.round(share * 100)}% of visits`;
      const tint = el('i');
      tint.style.opacity = String(share * 0.5);
      band.append(tint);
      if (i % 2 === 0) band.append(el('b', `${Math.round(share * 100)}%`));
      return band;
    }));
  }

  function drawTable(clicking, clicks, bands, stuck) {
    const tenths = Array.from({ length: 10 }, (_, i) => i);
    const values = clicking
      ? tenths.map((i) => clicks.filter((c) => Math.min(Math.floor(c.y * 10), 9) === i).length)
      : tenths.map((i) => `${Math.round(bands[i * 2] * 100)}%`);
    $('column').textContent = clicking ? (stuck ? 'Stuck clicks' : 'Clicks') : 'Visits that got there';
    $('caption').textContent = clicking ? 'Clicks by height on the page' : 'How far down visits got';
    $('rows').replaceChildren(...tenths.map((i) => {
      const row = el('tr');
      row.append(el('td', `${i * 10} to ${i * 10 + 10}% down`), el('td', String(values[i])));
      return row;
    }));
  }

  form.addEventListener('submit', (event) => event.preventDefault());
  form.addEventListener('change', async (event) => {
    if (event.target.name === 'view' || event.target.name === 'layout') {
      history.replaceState(null, '', `?${new URLSearchParams({ tab: 'maps', ...choice() })}`);
      return draw();
    }
    if (event.target.name === 'days') {
      const { path } = choice();
      try {
        ({ pages } = await get(`/api/pages?days=${choice().days}`));
      } catch {
        return failed(start);
      }
      listPages(path);
    }
    load();
  });

  $('shot').addEventListener('change', (event) => {
    const [file] = event.target.files;
    if (!file) return;
    shots.set(shotKey(), URL.createObjectURL(file));
    event.target.value = '';
    draw();
  });

  let timer;
  addEventListener('resize', () => {
    clearTimeout(timer);
    timer = setTimeout(() => latest && !$('result').hidden && draw(), 150);
  });

  window.quietmapMaps = { start, load, form, get };
})();
