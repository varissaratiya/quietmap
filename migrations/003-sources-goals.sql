-- Run once on a database made before this was added: browser, system, language, where visits came from, and goals.
ALTER TABLE events ADD COLUMN system TEXT;
ALTER TABLE events ADD COLUMN browser TEXT;
ALTER TABLE events ADD COLUMN lang TEXT;
ALTER TABLE events ADD COLUMN ref TEXT;      -- site name only; empty means the visitor came direct; null means not recorded
ALTER TABLE events ADD COLUMN src TEXT;      -- utm_source, if the link carried one
ALTER TABLE events ADD COLUMN cmp TEXT;      -- utm_campaign, if the link carried one
ALTER TABLE recordings ADD COLUMN system TEXT;
ALTER TABLE recordings ADD COLUMN browser TEXT;
CREATE TABLE IF NOT EXISTS goals (
  id      INTEGER PRIMARY KEY,
  day     TEXT NOT NULL,
  path    TEXT NOT NULL,
  device  TEXT NOT NULL CHECK (device IN ('phone', 'desktop')),
  name    TEXT NOT NULL,
  country TEXT
);
CREATE INDEX IF NOT EXISTS goals_day ON goals (day, name);
