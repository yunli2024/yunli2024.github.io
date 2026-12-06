CREATE TABLE IF NOT EXISTS homepage_visits (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  receipt TEXT NOT NULL UNIQUE,
  browser_hash TEXT NOT NULL,
  page TEXT NOT NULL CHECK (page IN ('/', '/zh/')),
  visited_at INTEGER NOT NULL,
  ip_ref TEXT
);
CREATE INDEX IF NOT EXISTS homepage_visits_time ON homepage_visits (visited_at);

CREATE TABLE IF NOT EXISTS homepage_visit_details (
  visit_id INTEGER PRIMARY KEY REFERENCES homepage_visits (id) ON DELETE CASCADE,
  country TEXT,
  region TEXT,
  city TEXT,
  asn INTEGER,
  network TEXT,
  visible_ms INTEGER CHECK (visible_ms >= 0)
);

CREATE TABLE IF NOT EXISTS homepage_owner_browsers (
  account TEXT NOT NULL,
  browser_hash TEXT NOT NULL,
  PRIMARY KEY (account, browser_hash)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS homepage_seen (
  period TEXT NOT NULL,
  browser_hash TEXT NOT NULL,
  PRIMARY KEY (period, browser_hash)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS homepage_counts (
  period TEXT PRIMARY KEY,
  visitors INTEGER NOT NULL DEFAULT 0,
  en_views INTEGER NOT NULL DEFAULT 0,
  zh_views INTEGER NOT NULL DEFAULT 0
);

-- A browser counts once in each Beijing calendar day and once in the lifetime total.
CREATE TRIGGER IF NOT EXISTS homepage_first_visit AFTER INSERT ON homepage_seen
BEGIN
  INSERT INTO homepage_counts (period, visitors) VALUES (NEW.period, 1)
  ON CONFLICT (period) DO UPDATE SET visitors = visitors + 1;
END;

-- Only a newly inserted receipt fires this trigger. A retry changes no counters.
CREATE TRIGGER IF NOT EXISTS homepage_count_visit AFTER INSERT ON homepage_visits
BEGIN
  INSERT INTO homepage_seen (period, browser_hash)
  VALUES ('all', NEW.browser_hash), (date(NEW.visited_at, 'unixepoch', '+8 hours'), NEW.browser_hash)
  ON CONFLICT DO NOTHING;

  INSERT INTO homepage_counts (period, en_views, zh_views)
  VALUES ('all', NEW.page = '/', NEW.page = '/zh/'),
         (date(NEW.visited_at, 'unixepoch', '+8 hours'), NEW.page = '/', NEW.page = '/zh/')
  ON CONFLICT (period) DO UPDATE SET en_views = en_views + excluded.en_views,
                                    zh_views = zh_views + excluded.zh_views;
END;
