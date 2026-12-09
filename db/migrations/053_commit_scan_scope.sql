-- Commit scope (Settings > "Commits counted": main branch vs all branches).
--
-- commits.on_default_branch: whether the commit is reachable from the repo's
-- default branch. Main-branch stats count only these rows; all-branches stats
-- count every row. Existing rows default to 1 and are reclassified by the
-- first scan after this migration (scan_mode is NULL, which forces a full
-- rescan of the backfill window).
--
-- tracked_repos.scan_key replaces last_head: the skip-if-unchanged key now
-- tracks the scanned refs (default-branch tip, or every ref tip when scanning
-- all branches) instead of the checked-out HEAD. scan_mode records which
-- scope that key and last_scanned_at belong to.
ALTER TABLE commits ADD COLUMN on_default_branch INTEGER NOT NULL DEFAULT 1;
ALTER TABLE tracked_repos RENAME COLUMN last_head TO scan_key;
ALTER TABLE tracked_repos ADD COLUMN scan_mode TEXT;
