-- One row per click, one row per page view (deepest scroll). Nothing that identifies a visitor.
CREATE TABLE IF NOT EXISTS events (
  id     INTEGER PRIMARY KEY,
  day    TEXT    NOT NULL,               -- YYYY-MM-DD, UTC
  path   TEXT    NOT NULL,               -- no query string, no #fragment
  device TEXT    NOT NULL CHECK (device IN ('phone', 'desktop')),
  kind   TEXT    NOT NULL CHECK (kind IN ('click', 'scroll')),
  x      REAL    NOT NULL,               -- click: share of page width, 0 to 1. scroll: 0
  y      REAL    NOT NULL,               -- click: share of page height. scroll: deepest point seen
  page_w INTEGER NOT NULL,
  page_h INTEGER NOT NULL,
  country TEXT,                          -- two-letter country from Cloudflare; null if unknown
  region  TEXT,                          -- state or province, counts only (never replays, never Europe); no city, ever
  system  TEXT,                          -- iOS, Android, macOS, Windows, Linux, ChromeOS or Other. No version.
  browser TEXT,                          -- Chrome, Safari, Firefox, Edge, Samsung Internet, Opera, In-app or Other. No version.
  lang    TEXT,                          -- main browser language only, for example en
  ref     TEXT,                          -- the site that sent the visit (name only); empty = direct; null = not recorded
  src     TEXT,                          -- utm_source, if the link carried one
  cmp     TEXT                           -- utm_campaign, if the link carried one
);

CREATE INDEX IF NOT EXISTS events_lookup ON events (path, device, kind, day);
CREATE INDEX IF NOT EXISTS events_day ON events (day);
CREATE INDEX IF NOT EXISTS events_depth ON events (path, device, y) WHERE kind = 'scroll';

-- Running totals per day and per hour, so each limit costs one row to check.
CREATE TABLE IF NOT EXISTS counts (
  slot TEXT PRIMARY KEY,                 -- YYYY-MM-DD or YYYY-MM-DDTHH
  n    INTEGER NOT NULL
);

-- Rage clicks (a burst of clicks in one spot) and dead clicks (a click that did nothing).
CREATE TABLE IF NOT EXISTS signals (
  id     INTEGER PRIMARY KEY,
  day    TEXT    NOT NULL,
  path   TEXT    NOT NULL,
  device TEXT    NOT NULL CHECK (device IN ('phone', 'desktop')),
  kind   TEXT    NOT NULL CHECK (kind IN ('rage', 'dead')),
  x      REAL    NOT NULL,
  y      REAL    NOT NULL,
  page_w INTEGER NOT NULL,
  page_h INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS signals_lookup ON signals (path, device, day);

-- Session replays, only if you switch them on (data-record="on"). Each row is about
-- ten seconds of one visit, compressed. The random session ID exists for that visit only.
CREATE TABLE IF NOT EXISTS recordings (
  id     INTEGER PRIMARY KEY,
  sid    TEXT    NOT NULL,
  seq    INTEGER NOT NULL,
  day    TEXT    NOT NULL,
  path   TEXT    NOT NULL,
  device TEXT    NOT NULL CHECK (device IN ('phone', 'desktop')),
  page_w INTEGER NOT NULL,
  page_h INTEGER NOT NULL,
  t0     INTEGER NOT NULL,               -- start, milliseconds
  t1     INTEGER NOT NULL,               -- end, milliseconds
  country TEXT,
  system  TEXT,
  browser TEXT,
  data   TEXT    NOT NULL,               -- gzip, as base64
  UNIQUE (sid, seq)
);
CREATE INDEX IF NOT EXISTS recordings_day ON recordings (day);

-- Goals: clicks on links or buttons you marked with data-qm-goal="name". Just a name and a day.
CREATE TABLE IF NOT EXISTS goals (
  id      INTEGER PRIMARY KEY,
  day     TEXT NOT NULL,
  path    TEXT NOT NULL,
  device  TEXT NOT NULL CHECK (device IN ('phone', 'desktop')),
  name    TEXT NOT NULL,
  country TEXT
);
CREATE INDEX IF NOT EXISTS goals_day ON goals (day, name);
