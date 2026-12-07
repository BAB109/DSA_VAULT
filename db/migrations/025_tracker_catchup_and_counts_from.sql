-- Migration 025: Late-joiner catch-up & per-member counts_from
-- 1. tracker_members.counts_from DATE NULL (NULL means the join date in the tracker timezone)
-- 2. submissions.is_catchup BOOLEAN NOT NULL DEFAULT false

ALTER TABLE tracker_members
    ADD COLUMN IF NOT EXISTS counts_from DATE NULL;

ALTER TABLE submissions
    ADD COLUMN IF NOT EXISTS is_catchup BOOLEAN NOT NULL DEFAULT false;

-- Backfill any historical submissions whose assign_date was before join date in tracker tz?
-- Wait: late joiners couldn't submit earlier assignments previously, so default false is accurate.
