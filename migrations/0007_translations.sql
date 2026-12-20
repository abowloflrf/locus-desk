CREATE TABLE translation_settings (
  workspace_id         INTEGER NOT NULL,
  user_id              INTEGER NOT NULL,
  base_url             TEXT NOT NULL,
  model                TEXT NOT NULL,
  api_key              TEXT NOT NULL DEFAULT '',
  prompt_template      TEXT NOT NULL,
  max_concurrency      INTEGER NOT NULL,
  max_input_characters INTEGER NOT NULL,
  max_output_tokens    INTEGER NOT NULL,
  timeout_seconds      INTEGER NOT NULL,
  temperature          REAL NOT NULL,
  top_p                REAL NOT NULL,
  top_k                INTEGER,
  repeat_penalty       REAL,
  PRIMARY KEY (workspace_id, user_id),
  FOREIGN KEY (workspace_id, user_id)
    REFERENCES workspace_members(workspace_id, user_id) ON DELETE CASCADE
);

CREATE TABLE article_translations (
  workspace_id    INTEGER NOT NULL,
  user_id         INTEGER NOT NULL,
  object_id       INTEGER NOT NULL,
  created_at      INTEGER NOT NULL,
  source_hash     TEXT NOT NULL,
  target_language TEXT NOT NULL CHECK (target_language IN ('en', 'zh-CN')),
  profile_hash    TEXT NOT NULL,
  context_hash    TEXT NOT NULL,
  translation     TEXT NOT NULL,
  FOREIGN KEY (object_id, workspace_id)
    REFERENCES objects(id, workspace_id) ON DELETE CASCADE,
  FOREIGN KEY (workspace_id, user_id)
    REFERENCES workspace_members(workspace_id, user_id) ON DELETE CASCADE
);

CREATE UNIQUE INDEX article_translations_key ON article_translations (
  workspace_id, user_id, object_id, source_hash,
  target_language, profile_hash, context_hash
);
