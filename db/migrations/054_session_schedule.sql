ALTER TABLE sessions ADD COLUMN schedule_at TEXT;
ALTER TABLE sessions ADD COLUMN schedule_prompt TEXT;
ALTER TABLE sessions ADD COLUMN schedule_note TEXT;
ALTER TABLE sessions ADD COLUMN schedule_set_by TEXT;
CREATE INDEX idx_sessions_schedule_at ON sessions(schedule_at) WHERE schedule_at IS NOT NULL;
