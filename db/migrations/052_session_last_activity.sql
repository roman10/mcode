-- Activity line: a bounded, redacted summary of the session's latest tool call,
-- stored as JSON {"verb","target","state"} (see src/shared/tool-activity.ts).
-- Never the raw tool input. NULL for existing rows; the UI falls back to last_tool.
ALTER TABLE sessions ADD COLUMN last_activity TEXT;
