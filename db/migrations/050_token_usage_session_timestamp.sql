-- Seek directly to the most recent response before a user's next message.
CREATE INDEX idx_token_usage_session_timestamp ON token_usage(agent_session_id, message_timestamp);
-- The composite index also covers existing lookups by session alone.
DROP INDEX idx_token_usage_session;
