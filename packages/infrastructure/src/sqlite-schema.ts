export const SQLITE_SCHEMA_VERSION = 2;

export const SQLITE_MIGRATION_V1 = `
CREATE TABLE sequences (
  prefix TEXT PRIMARY KEY,
  value INTEGER NOT NULL
);
CREATE TABLE studies (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  code TEXT NOT NULL,
  status TEXT NOT NULL,
  version INTEGER NOT NULL,
  created_by TEXT NOT NULL,
  UNIQUE (tenant_id, code)
);
CREATE TABLE sites (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  study_id TEXT NOT NULL REFERENCES studies(id) ON DELETE RESTRICT,
  code TEXT NOT NULL,
  status TEXT NOT NULL,
  version INTEGER NOT NULL,
  UNIQUE (study_id, code)
);
CREATE TABLE protocols (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  study_id TEXT NOT NULL REFERENCES studies(id) ON DELETE RESTRICT,
  label TEXT NOT NULL,
  version INTEGER NOT NULL
);
CREATE TABLE amendments (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  study_id TEXT NOT NULL REFERENCES studies(id) ON DELETE RESTRICT,
  protocol_id TEXT NOT NULL REFERENCES protocols(id) ON DELETE RESTRICT,
  code TEXT NOT NULL,
  version INTEGER NOT NULL,
  UNIQUE (tenant_id, code)
);
CREATE TABLE plans (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  amendment_id TEXT NOT NULL UNIQUE REFERENCES amendments(id) ON DELETE RESTRICT,
  status TEXT NOT NULL,
  version INTEGER NOT NULL,
  approved_by TEXT
);
CREATE TABLE plan_obligations (
  plan_id TEXT NOT NULL REFERENCES plans(id) ON DELETE RESTRICT,
  position INTEGER NOT NULL,
  code TEXT NOT NULL,
  mandatory INTEGER NOT NULL,
  PRIMARY KEY (plan_id, code)
);
CREATE TABLE tasks (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  study_id TEXT NOT NULL REFERENCES studies(id) ON DELETE RESTRICT,
  site_id TEXT NOT NULL REFERENCES sites(id) ON DELETE RESTRICT,
  amendment_id TEXT NOT NULL REFERENCES amendments(id) ON DELETE RESTRICT,
  obligation_code TEXT NOT NULL,
  version INTEGER NOT NULL,
  UNIQUE (site_id, amendment_id, obligation_code)
);
CREATE TABLE evidence (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  site_id TEXT NOT NULL REFERENCES sites(id) ON DELETE RESTRICT,
  task_id TEXT NOT NULL UNIQUE REFERENCES tasks(id) ON DELETE RESTRICT,
  state TEXT NOT NULL,
  version INTEGER NOT NULL,
  submitted_by TEXT,
  reviewed_by TEXT,
  rejection_reason TEXT
);
CREATE TABLE activations (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  study_id TEXT NOT NULL REFERENCES studies(id) ON DELETE RESTRICT,
  site_id TEXT NOT NULL REFERENCES sites(id) ON DELETE RESTRICT,
  amendment_id TEXT NOT NULL REFERENCES amendments(id) ON DELETE RESTRICT,
  decision TEXT NOT NULL,
  readiness TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  reason_code TEXT NOT NULL,
  version INTEGER NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE idempotency (
  tenant_id TEXT NOT NULL,
  key TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  command_type TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  outcome TEXT NOT NULL,
  entity_id TEXT,
  correlation_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (tenant_id, key)
);
CREATE TABLE audits (
  position INTEGER PRIMARY KEY,
  event_id TEXT NOT NULL UNIQUE,
  tenant_id TEXT NOT NULL,
  site_id TEXT,
  actor_id TEXT NOT NULL,
  command_id TEXT NOT NULL,
  operation TEXT NOT NULL,
  target_entity TEXT NOT NULL,
  previous_version INTEGER,
  resulting_version INTEGER,
  outcome TEXT NOT NULL,
  reason_code TEXT NOT NULL,
  timestamp TEXT NOT NULL
);
CREATE TABLE audit_links (
  position INTEGER PRIMARY KEY,
  event_id TEXT NOT NULL UNIQUE,
  previous_hash TEXT NOT NULL,
  hash TEXT NOT NULL
);
CREATE TABLE audit_meta (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  algorithm TEXT NOT NULL,
  genesis TEXT NOT NULL
);
CREATE INDEX sites_tenant ON sites(tenant_id, study_id);
CREATE INDEX tasks_lookup ON tasks(tenant_id, site_id, amendment_id);
CREATE INDEX audits_tenant ON audits(tenant_id, timestamp, event_id);
`;
