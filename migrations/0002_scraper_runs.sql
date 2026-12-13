CREATE TABLE IF NOT EXISTS scraper_runs (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	ran_at TEXT NOT NULL,
	status TEXT NOT NULL CHECK (status IN ('OK', 'ERROR')),
	error_message TEXT
);

CREATE INDEX IF NOT EXISTS scraper_runs_ran_at_idx ON scraper_runs(ran_at);
