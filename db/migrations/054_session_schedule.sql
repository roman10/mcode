ALTER TABLE sessions ADD COLUMN schedule_at TEXT;
ALTER TABLE sessions ADD COLUMN schedule_prompt TEXT;
ALTER TABLE sessions ADD COLUMN schedule_note TEXT;
ALTER TABLE sessions ADD COLUMN schedule_set_by TEXT;
CREATE INDEX idx_sessions_schedule_at ON sessions(schedule_at) WHERE schedule_at IS NOT NULL;
-- Set on the task a fired schedule creates, so that a prompt which is never delivered can alert its session.
ALTER TABLE task_queue ADD COLUMN from_schedule INTEGER NOT NULL DEFAULT 0;
