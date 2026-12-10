-- Run once on a database made before 09/12/2026: adds the visitor's country (two letters, nothing finer).
ALTER TABLE events ADD COLUMN country TEXT;
ALTER TABLE recordings ADD COLUMN country TEXT;
