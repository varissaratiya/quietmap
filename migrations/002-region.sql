-- Run once on a database made before this was added: adds the visitor's state or province, for counts only (never replays).
ALTER TABLE events ADD COLUMN region TEXT;
