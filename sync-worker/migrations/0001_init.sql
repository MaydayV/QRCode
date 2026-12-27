-- D1 schema for lightweight multi-user label deduplication & batch sync (v2.0)

CREATE TABLE IF NOT EXISTS batches (
  batch_id TEXT PRIMARY KEY,
  parent_batch_id TEXT NOT NULL DEFAULT '',
  chunk_index INTEGER NOT NULL DEFAULT 0,
  chunk_total INTEGER NOT NULL DEFAULT 1,
  label_type TEXT NOT NULL CHECK(label_type IN ('box', 'p2', 'mini')),
  source_mode TEXT NOT NULL CHECK(source_mode IN ('manual', 'rule')),
  operator_name TEXT NOT NULL DEFAULT '',
  vendor_code TEXT NOT NULL DEFAULT '',
  date_code TEXT NOT NULL DEFAULT '',
  msd_level TEXT NOT NULL DEFAULT '',
  rohs_level TEXT NOT NULL DEFAULT '',
  row_count INTEGER NOT NULL,
  payload_hash TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'voided')),
  created_at TEXT NOT NULL,
  voided_at TEXT,
  voided_by TEXT
);

CREATE INDEX IF NOT EXISTS idx_batches_parent ON batches(parent_batch_id);

CREATE TABLE IF NOT EXISTS items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  batch_id TEXT NOT NULL,
  row_index INTEGER NOT NULL,
  label_type TEXT NOT NULL CHECK(label_type IN ('box', 'p2', 'mini')),
  full_code TEXT NOT NULL,
  vendor_code TEXT NOT NULL DEFAULT '',
  date_code TEXT NOT NULL DEFAULT '',
  serial_prefix TEXT,
  serial_number INTEGER,
  serial_width INTEGER,
  payload_json TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'voided')),
  created_at TEXT NOT NULL,
  UNIQUE(batch_id, row_index)
);

-- Concurrency-safe active code uniqueness for BOX & P2; voided batches release locks while keeping audit history.
CREATE UNIQUE INDEX IF NOT EXISTS uq_active_code
  ON items(label_type, full_code)
  WHERE status = 'active' AND label_type IN ('box', 'p2');

CREATE INDEX IF NOT EXISTS idx_items_batch ON items(batch_id, row_index);

CREATE INDEX IF NOT EXISTS idx_items_seq
  ON items(label_type, vendor_code, date_code, serial_prefix, serial_number);

-- Strictly monotonic event log so incremental pull sees both commits and voids.
CREATE TABLE IF NOT EXISTS sync_events (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  batch_id TEXT NOT NULL,
  event_type TEXT NOT NULL CHECK(event_type IN ('commit', 'void')),
  created_at TEXT NOT NULL
);
