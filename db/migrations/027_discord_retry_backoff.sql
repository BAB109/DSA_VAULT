-- Migration 027: Discord Rate-Limit Backoff & Error Tracking
-- Adds retry_after_at (job skip-until timestamp) and last_error (short sanitized code, never URL/body)

ALTER TABLE tracker_discord
    ADD COLUMN IF NOT EXISTS retry_after_at TIMESTAMPTZ NULL,
    ADD COLUMN IF NOT EXISTS last_error TEXT NULL;
