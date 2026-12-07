-- Older watermarks acquire parser state the next time their transcript grows.
ALTER TABLE tracked_jsonl_files ADD COLUMN codex_model TEXT;
ALTER TABLE tracked_jsonl_files ADD COLUMN codex_file_id TEXT;
ALTER TABLE tracked_jsonl_files ADD COLUMN codex_mtime_ms REAL;
ALTER TABLE tracked_jsonl_files ADD COLUMN codex_boundary_hash TEXT;
