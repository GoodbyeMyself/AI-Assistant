/** Platform-owned tables. Official LangGraph tables live in a separate schema. */
export const POSTGRES_SCHEMA_V1 = `
CREATE SCHEMA IF NOT EXISTS assistant;
CREATE TABLE IF NOT EXISTS assistant.schema_migrations (
  version integer PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS assistant.sessions (
  id uuid PRIMARY KEY, owner_id text NOT NULL, tenant_id text NOT NULL,
  record jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS sessions_owner_idx ON assistant.sessions(tenant_id, owner_id, created_at);
CREATE INDEX IF NOT EXISTS sessions_active_page_idx ON assistant.sessions(tenant_id, owner_id, created_at DESC, id DESC)
  WHERE record->>'status'='active';
CREATE TABLE IF NOT EXISTS assistant.context_snapshots (
  id uuid PRIMARY KEY, owner_id text NOT NULL, tenant_id text NOT NULL,
  record jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS assistant.runs (
  id uuid PRIMARY KEY, session_id uuid NOT NULL REFERENCES assistant.sessions(id),
  owner_id text NOT NULL, tenant_id text NOT NULL,
  request_key text NOT NULL, status text NOT NULL CHECK
    (status IN ('queued','running','interrupted','completed','failed','cancelled')),
  record jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(), UNIQUE(session_id, request_key)
);
CREATE UNIQUE INDEX IF NOT EXISTS runs_one_active_idx ON assistant.runs(session_id)
  WHERE status IN ('queued','running');
CREATE INDEX IF NOT EXISTS runs_owner_idx ON assistant.runs(tenant_id, owner_id, session_id);
CREATE INDEX IF NOT EXISTS runs_history_page_idx ON assistant.runs(session_id, created_at DESC, id DESC);
CREATE TABLE IF NOT EXISTS assistant.run_feedback (
  run_id uuid PRIMARY KEY REFERENCES assistant.runs(id) ON DELETE CASCADE,
  rating text NOT NULL CHECK (rating IN ('up','down')),
  note text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS run_feedback_expiry_idx ON assistant.run_feedback(created_at);
CREATE TABLE IF NOT EXISTS assistant.messages (
  id uuid PRIMARY KEY, session_id uuid NOT NULL REFERENCES assistant.sessions(id),
  run_id uuid NOT NULL REFERENCES assistant.runs(id), record jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS messages_session_idx ON assistant.messages(session_id, created_at, id);
CREATE INDEX IF NOT EXISTS messages_run_idx ON assistant.messages(run_id);
CREATE TABLE IF NOT EXISTS assistant.events (
  event_id text PRIMARY KEY, run_id uuid NOT NULL REFERENCES assistant.runs(id),
  sequence integer NOT NULL CHECK(sequence > 0), record jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(run_id, sequence)
);
CREATE TABLE IF NOT EXISTS assistant.interrupts (
  id text NOT NULL, run_id uuid NOT NULL REFERENCES assistant.runs(id),
  session_id uuid NOT NULL REFERENCES assistant.sessions(id), status text NOT NULL,
  record jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(run_id, id)
);
CREATE INDEX IF NOT EXISTS interrupts_session_idx ON assistant.interrupts(session_id, status);
CREATE TABLE IF NOT EXISTS assistant.evidence (
  reference_id text PRIMARY KEY, run_id uuid NOT NULL REFERENCES assistant.runs(id),
  owner_id text NOT NULL, tenant_id text NOT NULL, record jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS assistant.audit_events (
  id uuid PRIMARY KEY, owner_id text NOT NULL, tenant_id text NOT NULL,
  action text NOT NULL, resource_id text NOT NULL, outcome text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS audit_resource_idx ON assistant.audit_events(tenant_id, resource_id, created_at);
CREATE TABLE IF NOT EXISTS assistant.evaluation_cases (
    id uuid PRIMARY KEY, tenant_id text NOT NULL, source_run_id uuid NOT NULL,
    span_id uuid, creator text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
    revision integer NOT NULL DEFAULT 0, status text NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending','ready','closed')),
    close_reason text, UNIQUE(tenant_id, source_run_id)
);
CREATE INDEX IF NOT EXISTS evaluation_cases_tenant_idx ON assistant.evaluation_cases(tenant_id, id);
CREATE INDEX IF NOT EXISTS evaluation_cases_expiry_idx ON assistant.evaluation_cases(created_at);
CREATE TABLE IF NOT EXISTS assistant.evaluation_versions (
    case_id uuid NOT NULL REFERENCES assistant.evaluation_cases(id) ON DELETE CASCADE,
    version integer NOT NULL, material jsonb NOT NULL, PRIMARY KEY(case_id, version)
);
CREATE TABLE IF NOT EXISTS assistant.evaluation_results (
    case_id uuid NOT NULL, version integer NOT NULL, request_id uuid NOT NULL,
    run_id uuid NOT NULL, actor text NOT NULL, findings jsonb NOT NULL,
    verdict text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY(case_id, request_id),
    FOREIGN KEY(case_id, version) REFERENCES assistant.evaluation_versions(case_id, version)
        ON DELETE CASCADE
);
ALTER TABLE assistant.evaluation_results ADD COLUMN IF NOT EXISTS position bigint GENERATED ALWAYS AS IDENTITY;
CREATE UNIQUE INDEX IF NOT EXISTS evaluation_results_position_idx ON assistant.evaluation_results(position);
CREATE INDEX IF NOT EXISTS evaluation_results_version_idx ON assistant.evaluation_results(case_id, version);
CREATE INDEX IF NOT EXISTS evaluation_results_case_page_idx ON assistant.evaluation_results(case_id, position DESC);
CREATE TABLE IF NOT EXISTS assistant.evaluation_sets (
    id uuid PRIMARY KEY, tenant_id text NOT NULL, creator text NOT NULL,
    name text NOT NULL, revision integer NOT NULL DEFAULT 0,
    published_version integer NOT NULL DEFAULT 0,
    members jsonb NOT NULL DEFAULT '[]'::jsonb,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS evaluation_sets_tenant_idx ON assistant.evaluation_sets(tenant_id, id);
CREATE INDEX IF NOT EXISTS evaluation_sets_expiry_idx ON assistant.evaluation_sets(created_at);
CREATE TABLE IF NOT EXISTS assistant.evaluation_set_versions (
    set_id uuid NOT NULL REFERENCES assistant.evaluation_sets(id) ON DELETE CASCADE,
    version integer NOT NULL, members jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY(set_id, version)
);
CREATE TABLE IF NOT EXISTS assistant.evaluation_experiments (
    id uuid PRIMARY KEY, tenant_id text NOT NULL, actor text NOT NULL, request_id uuid NOT NULL,
    set_id uuid NOT NULL, set_version integer NOT NULL CHECK (set_version > 0),
    model_version text NOT NULL,
    status text NOT NULL DEFAULT 'queued' CHECK (status IN
        ('queued','running','authorization_required','completed','failed','cancelled')),
    model_calls integer NOT NULL DEFAULT 0 CHECK (model_calls BETWEEN 0 AND 100),
    created_at timestamptz NOT NULL DEFAULT now(), deadline_at timestamptz NOT NULL,
    UNIQUE (tenant_id, actor, request_id)
);
CREATE INDEX IF NOT EXISTS evaluation_experiments_tenant_idx ON assistant.evaluation_experiments(tenant_id, id);
CREATE INDEX IF NOT EXISTS evaluation_experiments_expiry_idx ON assistant.evaluation_experiments(created_at);
CREATE TABLE IF NOT EXISTS assistant.evaluation_experiment_entries (
    experiment_id uuid NOT NULL REFERENCES assistant.evaluation_experiments(id) ON DELETE CASCADE,
    position integer NOT NULL CHECK (position BETWEEN 1 AND 20),
    case_id uuid NOT NULL, case_version integer NOT NULL CHECK (case_version > 0),
    request_id uuid NOT NULL UNIQUE, session_id uuid, run_id uuid UNIQUE,
    status text NOT NULL DEFAULT 'queued' CHECK (status IN
        ('queued','dispatching','running','completed','failed','cancelled','unknown')),
    PRIMARY KEY (experiment_id, position), UNIQUE (experiment_id, case_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS evaluation_experiment_one_active_entry_idx
    ON assistant.evaluation_experiment_entries(experiment_id) WHERE status IN ('dispatching','running');
INSERT INTO assistant.schema_migrations(version) VALUES (1) ON CONFLICT DO NOTHING;
`;
