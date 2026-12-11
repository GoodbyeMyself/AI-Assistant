/** 用户记忆的增量平台存储。历史正文仍由会话存储持有。 */
export const MEMORY_SCHEMA = `
CREATE TABLE IF NOT EXISTS assistant.memory_settings (
    tenant_id text NOT NULL,
    owner_id text NOT NULL,
    learning boolean NOT NULL DEFAULT true,
    recall boolean NOT NULL DEFAULT true,
    generation integer NOT NULL DEFAULT 0,
    learning_since timestamptz NOT NULL DEFAULT '-infinity',
    PRIMARY KEY (tenant_id, owner_id)
);
ALTER TABLE assistant.memory_settings ADD COLUMN IF NOT EXISTS learning_since timestamptz NOT NULL DEFAULT '-infinity';
CREATE TABLE IF NOT EXISTS assistant.user_memories (
    id uuid PRIMARY KEY,
    tenant_id text NOT NULL,
    owner_id text NOT NULL,
    category text NOT NULL CHECK (category IN ('expression', 'workflow', 'project', 'goal')),
    topic_key text NOT NULL,
    topic text,
    content text,
    manual boolean NOT NULL,
    source_session_id uuid REFERENCES assistant.sessions(id),
    source_run_id uuid REFERENCES assistant.runs(id),
    vector double precision[],
    vector_version text,
    vector_attempted_at timestamptz,
    updated_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, owner_id, category, topic_key)
);
CREATE TABLE IF NOT EXISTS assistant.memory_tasks (
    run_id uuid PRIMARY KEY REFERENCES assistant.runs(id),
    session_id uuid NOT NULL REFERENCES assistant.sessions(id),
    tenant_id text NOT NULL,
    owner_id text NOT NULL,
    generation integer NOT NULL,
    ready_at timestamptz NOT NULL DEFAULT (now() + interval '5 minutes'),
    state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'running', 'done')),
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS memory_tasks_pending_idx ON assistant.memory_tasks(ready_at, session_id)
    WHERE state = 'pending';
CREATE INDEX IF NOT EXISTS user_memories_source_idx ON assistant.user_memories(source_session_id)
    WHERE source_session_id IS NOT NULL;
`;
