-- Made-up clicks and scrolls for a page called /example, so you can see the maps
-- before your own data arrives. Run with: npm run db:demo
DELETE FROM events WHERE path = '/example';

-- 300 clicks around four spots, on each screen type.
WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 600),
spot(s, x, y) AS (VALUES (0, 0.30, 0.09), (1, 0.30, 0.09), (2, 0.70, 0.03), (3, 0.50, 0.42), (4, 0.35, 0.78))
INSERT INTO events (day, path, device, kind, x, y, page_w, page_h)
SELECT date('now', '-' || ((abs(random()) % 14) * (abs(random()) % 14) / 14) || ' day'), '/example',
       CASE WHEN i <= 300 THEN 'desktop' ELSE 'phone' END,
       'click',
       min(1, max(0, spot.x + (abs(random()) % 100 - 50) / 700.0)),
       min(1, max(0, spot.y + (abs(random()) % 100 - 50) / 2000.0)),
       CASE WHEN i <= 300 THEN 1280 ELSE 390 END,
       CASE WHEN i <= 300 THEN 2400 ELSE 3200 END
FROM n JOIN spot ON spot.s = i % 5;

-- 200 visits per screen type; most stop part of the way down.
WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 400)
INSERT INTO events (day, path, device, kind, x, y, page_w, page_h)
SELECT date('now', '-' || ((abs(random()) % 14) * (abs(random()) % 14) / 14) || ' day'), '/example',
       CASE WHEN i <= 200 THEN 'desktop' ELSE 'phone' END,
       'scroll', 0,
       min(1, 0.25 + (abs(random()) % 100) * (abs(random()) % 100) / 9000.0),
       CASE WHEN i <= 200 THEN 1280 ELSE 390 END,
       CASE WHEN i <= 200 THEN 2400 ELSE 3200 END
FROM n;

-- A few frustrated clicks, so the Overview and the Stuck map have something to show.
DELETE FROM signals WHERE path = '/example';
WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 30)
INSERT INTO signals (day, path, device, kind, x, y, page_w, page_h)
SELECT date('now', '-' || (i % 6) || ' day'), '/example', CASE WHEN i % 3 = 0 THEN 'phone' ELSE 'desktop' END,
       CASE WHEN i % 4 = 0 THEN 'rage' ELSE 'dead' END,
       CASE WHEN i % 2 = 0 THEN 0.50 + (i % 5) * 0.004 ELSE 0.26 + (i % 4) * 0.004 END,
       CASE WHEN i % 2 = 0 THEN 0.30 + (i % 3) * 0.004 ELSE 0.12 + (i % 5) * 0.003 END,
       CASE WHEN i % 3 = 0 THEN 390 ELSE 1280 END, CASE WHEN i % 3 = 0 THEN 3400 ELSE 3000 END
FROM n;

-- Made-up labels for who visits and where they came from, so the Overview lists are not empty.
UPDATE events SET
  country = CASE id % 5 WHEN 0 THEN 'US' WHEN 1 THEN 'US' WHEN 2 THEN 'TH' WHEN 3 THEN 'SG' ELSE 'US' END,
  region = CASE id % 5 WHEN 0 THEN 'New York' WHEN 1 THEN 'Texas' WHEN 4 THEN 'New York' ELSE NULL END,
  system = CASE id % 4 WHEN 0 THEN 'iOS' WHEN 1 THEN 'macOS' WHEN 2 THEN 'Android' ELSE 'Windows' END,
  browser = CASE id % 4 WHEN 0 THEN 'Safari' WHEN 1 THEN 'Chrome' WHEN 2 THEN 'Chrome' ELSE 'Edge' END,
  lang = CASE id % 6 WHEN 0 THEN 'th' ELSE 'en' END,
  ref = CASE id % 5 WHEN 0 THEN 'linkedin.com' WHEN 1 THEN 'google.com' WHEN 2 THEN '' WHEN 3 THEN 'newsletter.example' ELSE '' END,
  src = CASE WHEN id % 11 = 0 THEN 'email' END,
  cmp = CASE WHEN id % 11 = 0 THEN 'spring-launch' END
WHERE path = '/example';

DELETE FROM goals WHERE path = '/example';
INSERT INTO goals (day, path, device, name, country)
  SELECT day, path, device, CASE (id / 9) % 3 WHEN 0 THEN 'email' WHEN 1 THEN 'linkedin' ELSE 'book' END, country
  FROM events WHERE path = '/example' AND kind = 'click' AND id % 9 = 0;

