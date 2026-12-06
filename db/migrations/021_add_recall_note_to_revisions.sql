-- 021_add_recall_note_to_revisions.sql
-- Add recall_note column to revisions table for active recall notes in session mode
ALTER TABLE revisions
  ADD COLUMN IF NOT EXISTS recall_note TEXT NULL;
