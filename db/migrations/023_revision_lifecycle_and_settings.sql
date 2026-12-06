-- Migration 023: Revision Lifecycle (retired_reason) & User Settings Defaults
-- 1. Ensure problems.revision_status exists ('active', 'retired')
-- 2. Add problems.retired_reason TEXT NULL CHECK IN ('opted_out', 'graduated')
-- 3. Add user_settings.auto_add_tracker_to_revision BOOLEAN NOT NULL DEFAULT true
-- 4. Add user_settings.auto_graduate BOOLEAN NOT NULL DEFAULT true

ALTER TABLE problems
    ADD COLUMN IF NOT EXISTS revision_status TEXT NOT NULL DEFAULT 'active',
    ADD COLUMN IF NOT EXISTS retired_reason TEXT NULL;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_problems_revision_status') THEN
        ALTER TABLE problems ADD CONSTRAINT chk_problems_revision_status
            CHECK (revision_status IN ('active', 'retired'));
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_problems_retired_reason') THEN
        ALTER TABLE problems ADD CONSTRAINT chk_problems_retired_reason
            CHECK (retired_reason IN ('opted_out', 'graduated'));
    END IF;
END $$;

ALTER TABLE user_settings
    ADD COLUMN IF NOT EXISTS auto_add_tracker_to_revision BOOLEAN NOT NULL DEFAULT true,
    ADD COLUMN IF NOT EXISTS auto_graduate BOOLEAN NOT NULL DEFAULT true;
