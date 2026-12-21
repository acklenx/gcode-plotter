-- Pen plotter logs and tests (Cloudflare D1). Paste into the database's Console and run once.
CREATE TABLE IF NOT EXISTS reports (
  id INTEGER PRIMARY KEY,
  at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  plotter TEXT NOT NULL,          -- the plotter's chip id (the same one it shows as "id")
  source TEXT NOT NULL,           -- plotter | app
  kind TEXT NOT NULL,             -- log | selftest | result
  fw TEXT,                        -- firmware id
  task INTEGER,                   -- for a result: the task it answers
  body TEXT NOT NULL              -- the lines, as sent
);
CREATE INDEX IF NOT EXISTS reports_plotter_at ON reports (plotter, at);
CREATE TABLE IF NOT EXISTS tasks (
  id INTEGER PRIMARY KEY,
  at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  plotter TEXT NOT NULL,          -- which plotter, or * for any
  test TEXT NOT NULL,             -- one of the plotter's built-in tests
  args TEXT NOT NULL DEFAULT '',
  state TEXT NOT NULL DEFAULT 'queued',   -- queued | taken | done | cancelled
  taken_at TEXT,
  done_at TEXT
);
CREATE INDEX IF NOT EXISTS tasks_plotter_state ON tasks (plotter, state);
