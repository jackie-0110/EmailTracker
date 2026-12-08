CREATE TABLE IF NOT EXISTS emails (
  id TEXT PRIMARY KEY,
  subject TEXT,
  recipients TEXT,
  created_at INTEGER NOT NULL,
  sent_at INTEGER
);

CREATE TABLE IF NOT EXISTS opens (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email_id TEXT NOT NULL,
  at INTEGER NOT NULL,
  ua TEXT
);
CREATE INDEX IF NOT EXISTS opens_email ON opens(email_id, at);

-- ids the owner is looking at right now, so their own views don't count
CREATE TABLE IF NOT EXISTS quiet (
  email_id TEXT PRIMARY KEY,
  until INTEGER NOT NULL
);
