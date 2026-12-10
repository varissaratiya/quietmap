// quietmap tracker: where people click, how far they scroll, where clicks go nowhere.
// No cookies and no stored IDs. Nothing typed is read.
// Session replays are off unless the script tag says data-record="on".
(() => {
  const script = document.currentScript;
  if (!script) return;
  const endpoint = new URL('/collect', script.src).href;
  const OFF = 'quietmap-off';

  // Visit any page with ?quietmap=off to stop counting yourself in this browser.
  const choice = new URLSearchParams(location.search).get('quietmap');
  try {
    if (choice === 'off') localStorage.setItem(OFF, '1');
    if (choice === 'on') localStorage.removeItem(OFF);
    if (localStorage.getItem(OFF)) return;
  } catch {
    // Storage blocked: carry on, there is just no opt-out to remember.
  }
  if (navigator.globalPrivacyControl || navigator.doNotTrack === '1') return;
  if (navigator.webdriver) return;

  const root = document.documentElement;
  const size = () => ({
    w: Math.max(root.scrollWidth, 1),
    h: Math.max(root.scrollHeight, 1),
  });
  const share = (n) => Math.round(Math.min(Math.max(n, 0), 1) * 10000) / 10000;

  // Where the visit came from: the site's name only (never its address), plus a utm_source and
  // utm_campaign tag if the link you shared carried them. Nothing else from the query is read.
  const tag = (v) => (typeof v === 'string' && /^[a-z0-9._-]{1,40}$/i.test(v) ? v.toLowerCase() : undefined);
  const params = new URLSearchParams(location.search);
  let from = '';
  try {
    const url = new URL(document.referrer);
    const own = location.hostname.replace(/^www\./, '');
    const name = url.hostname.replace(/^www\./, '');
    if (/^https?:$/.test(url.protocol) && name !== own && name.length <= 80) from = name;
  } catch {
    // No referrer, or a blocked one: that counts as a direct visit.
  }
  const source = { ref: from, src: tag(params.get('utm_source')), cmp: tag(params.get('utm_campaign')) };

  let queue = [];
  let path = location.pathname;
  let device = window.innerWidth < 768 ? 'phone' : 'desktop';
  let deepest = 0; // lowest point seen, in pixels; turned into a share when sent
  let sent = null; // scroll depth already reported for this page
  let seen = size(); // page size while it was still on screen

  // Pop-ups often freeze the page by pinning the body, which makes it look short.
  const frozen = () => !!document.body && getComputedStyle(document.body).position === 'fixed';

  const look = () => {
    if (frozen()) return;
    if (location.pathname !== path) return; // the address changed; this is another page
    seen = size();
    deepest = Math.max(deepest, window.scrollY + window.innerHeight);
  };

  const flush = () => {
    if (!queue.length) return;
    const { w, h } = seen;
    // A plain string body is sent without a CORS preflight. The Worker takes 12 at a time.
    while (queue.length) {
      navigator.sendBeacon(endpoint, JSON.stringify({ path, device, w, h, ...source, events: queue.splice(0, 12) }));
    }
  };

  const finish = () => {
    look();
    // Divide by the latest height, so a page that was still loading is not "100% read".
    const depth = share(deepest / seen.h);
    if (depth && sent === null) queue.push({ k: 'scroll', x: 0, y: depth });
    else if (depth > sent && sent !== null) queue.push({ k: 'scroll', x: 0, y: depth, from: sent });
    if (depth > (sent || 0)) sent = depth;
    flush();
  };

  // A pinned menu or bar sits on the screen, not at a fixed spot on the page.
  const pinned = (node) => {
    for (; node instanceof Element && node !== document.body && node !== root; node = node.parentElement) {
      const { position, top, bottom } = getComputedStyle(node);
      if (position === 'fixed') return node;
      if (position !== 'sticky' || !window.scrollY) continue;
      // Stuck means sitting exactly at its offset. "auto" is not a number, so never matches.
      const box = node.getBoundingClientRect();
      if (Math.abs(box.top - parseFloat(top)) <= 1) return node;
      if (Math.abs(window.innerHeight - box.bottom - parseFloat(bottom)) <= 1) return node;
    }
    return null;
  };

  // Rage clicks: three or more clicks close together within a second.
  // Dead clicks: a click on something that is not a control, after which nothing changed.
  const changes = new MutationObserver(() => { changed += 1; });
  let changed = 0;
  let taps = [];
  let lastRage = 0;
  const control = 'a[href],button,input,select,textarea,label,summary,video,audio,[role=button],[role=link],[role=tab],[role=menuitem],[role=option],[onclick],[tabindex]';
  const watch = () => document.documentElement && changes.observe(document.documentElement, {
    subtree: true, childList: true, attributes: true, characterData: true,
  });
  watch();

  const signals = (e, spot) => {
    const now = Date.now();
    taps = taps.filter((t) => now - t.at < 1000 && Math.hypot(t.x - e.clientX, t.y - e.clientY) < 40);
    taps.push({ at: now, x: e.clientX, y: e.clientY });
    if (taps.length >= 3) {
      taps = [];
      lastRage = now;
      queue.push({ k: 'rage', ...spot });
      return; // a rage click is not also a dead one
    }
    if (e.target instanceof Element && e.target.closest(control)) return;
    if (String(window.getSelection && window.getSelection()).length) return; // selecting text is not a dead click
    const before = changed;
    const there = location.href;
    const scrolled = window.scrollY;
    setTimeout(() => {
      if (Date.now() - lastRage > 2000 && changed === before && location.href === there && window.scrollY === scrolled && location.pathname === path) {
        queue.push({ k: 'dead', ...spot });
      }
    }, 600);
  };

  // Goals: a click on anything you marked data-qm-goal="name". Counted once with its name, nothing about who clicked.
  addEventListener('click', (e) => {
    if (!e.isTrusted || !(e.target instanceof Element)) return;
    const mark = e.target.closest('[data-qm-goal]');
    const name = mark && tag(mark.getAttribute('data-qm-goal'));
    if (!name) return;
    queue.push({ k: 'goal', name });
    flush(); // sent now, so a link that leaves the page still counts
  }, true);

  addEventListener('click', (e) => {
    if (!e.isTrusted || e.detail === 0 || frozen()) return; // keyboard and scripted clicks have no position
    moved(); // in case the address changed without us hearing about it
    seen = size();
    const { w, h } = seen;
    let y = e.pageY;
    const bar = pinned(e.target);
    if (bar) {
      // Once scrolled, only a slim top menu has a true spot on the page: where it
      // sits at the top. Bottom bars, side panels and pop-ups are left out.
      const box = bar.getBoundingClientRect();
      if (window.scrollY > 0 && (box.top > 80 || box.height > window.innerHeight / 4)) return;
      y = e.clientY;
    }
    const spot = { x: share(e.pageX / w), y: share(y / h) };
    queue.push({ k: 'click', ...spot });
    signals(e, spot);
    if (queue.length >= 10) flush();
  }, true);

  addEventListener('scroll', look, { passive: true });
  addEventListener('load', look);
  addEventListener('pagehide', finish);
  addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') finish();
  });

  // Single-page sites change the address without reloading.
  const moved = () => {
    if (location.pathname === path) return;
    finish();
    path = location.pathname;
    device = window.innerWidth < 768 ? 'phone' : 'desktop';
    deepest = 0;
    sent = null;
    seen = size();
    setTimeout(look, 500); // measure the new page once it has drawn
  };
  for (const name of ['pushState', 'replaceState']) {
    const original = history[name];
    history[name] = function (...args) {
      const result = original.apply(this, args);
      moved();
      return result;
    };
  }
  addEventListener('popstate', moved);
  setInterval(() => {
    look();
    flush();
  }, 10000);
  setTimeout(look, 500);

  // ---- Session replays: off unless data-record="on". Never in Europe, where visitors
  // would need to agree first. Typed text is always hidden; mark any part of a page
  // data-qm-block to keep it out of replays altogether.
  const zone = (() => {
    try { return Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch { return ''; }
  })();
  if (script.dataset.record === 'on' && !/^(Europe\/|Atlantic\/(Canary|Madeira|Azores|Faroe|Reykjavik)|Africa\/Ceuta|Asia\/Nicosia|Arctic\/Longyearbyen)/.test(zone) && typeof CompressionStream === 'function') {
    const begin = () => {
      const lib = document.createElement('script');
      lib.src = new URL('/vendor/rrweb-record.min.js', script.src).href;
      lib.onload = () => {
        const record = window.rrwebRecord && window.rrwebRecord.record;
        if (typeof record === 'function') recordVisit(record);
      };
      document.head.append(lib);
    };
    if (document.readyState === 'complete') setTimeout(begin, 1000);
    else addEventListener('load', () => setTimeout(begin, 1000));
  }

  function recordVisit(rrwebRecord) {
    const sid = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => (b % 36).toString(36)).join('');
    const address = new URL('/rec', script.src);
    const limits = { seconds: 300, bytes: 600000 };
    const started = Date.now();
    let events = [];
    let seq = 0;
    let stop = null;

    // Before anything leaves the browser: no query strings or #fragments in addresses,
    // no hidden-field values, and no big embedded pictures (they would make the piece too large).
    const slim = (value) => {
      if (typeof value === 'string') return value.length > 4000 ? value.replace(/data:[^"')\s]{3000,}/g, '') : value;
      if (value && typeof value === 'object') {
        const attrs = value.attributes;
        if (attrs && typeof attrs === 'object') {
          for (const key of ['href', 'src', 'action', 'srcset', 'poster', 'data-href']) {
            if (typeof attrs[key] === 'string' && !attrs[key].startsWith('data:')) attrs[key] = attrs[key].replace(/[?#].*$/, '');
          }
          if (['hidden', 'checkbox', 'radio', 'file'].includes(String(attrs.type).toLowerCase())) delete attrs.value;
          if (value.tagName === 'meta' && /url|title|description/i.test(String(attrs.property || attrs.name))) delete attrs.content;
        }
        for (const key of Object.keys(value)) value[key] = slim(value[key]);
      }
      return value;
    };

    const send = async () => {
      if (!events.length) return;
      const batch = events;
      events = [];
      const mine = seq; // taken now, so pieces keep their order
      seq += 1;
      const start = batch[0].timestamp;
      const end = batch[batch.length - 1].timestamp;
      const zipped = await new Response(new Blob([JSON.stringify(batch)]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer();
      if (zipped.byteLength > limits.bytes) return stop && stop(); // too heavy to keep; give up quietly
      const { w, h } = size();
      const link = new URL(address);
      link.search = new URLSearchParams({ s: sid, n: String(mine), p: path, d: device, w: String(w), h: String(h), a: String(start), z: String(end) });
      const body = new Blob([zipped], { type: 'text/plain' });
      if (!navigator.sendBeacon(link, body)) fetch(link, { method: 'POST', body, mode: 'no-cors', keepalive: zipped.byteLength < 60000 }).catch(() => {});
    };

    stop = rrwebRecord({
      emit(event) {
        if (event.type === 4 && event.data && event.data.href) {
          event.data.href = location.origin + location.pathname; // never the query string
        }
        events.push(slim(event));
      },
      maskAllInputs: true,
      maskInputOptions: { checkbox: true, radio: true, password: true, text: true, textarea: true, select: true, email: true, search: true, tel: true, url: true, number: true, date: true },
      maskTextSelector: '[contenteditable],[contenteditable] *,[role=textbox],[role=textbox] *',
      blockSelector: '[data-qm-block]',
      sampling: { mousemove: 150, scroll: 200, input: 'last' },
    });

    const timer = setInterval(() => {
      send();
      if (Date.now() - started > limits.seconds * 1000 && stop) { stop(); stop = null; clearInterval(timer); send(); }
    }, 10000);
    addEventListener('pagehide', send);
    addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && send());
    send();
  }
})();
