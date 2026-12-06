-- Migration 020: Adaptive Scheduler and Daily Planning
-- 1. user_settings.scheduler_version TEXT NOT NULL DEFAULT 'classic' CHECK IN ('classic','adaptive')
-- 2. user_settings.daily_revision_minutes INT NOT NULL DEFAULT 30 CHECK 5..240
-- 3. problems.ease NUMERIC(3,2) NOT NULL DEFAULT 1.00 CHECK 0.80..1.40
-- 4. problems.lapse_count INT NOT NULL DEFAULT 0
-- 5. problems.revision_status TEXT NOT NULL DEFAULT 'active' CHECK IN ('active','retired')
-- 6. revisions.schedule_reason TEXT NULL

ALTER TABLE user_settings
    ADD COLUMN IF NOT EXISTS scheduler_version TEXT NOT NULL DEFAULT 'classic',
    ADD COLUMN IF NOT EXISTS daily_revision_minutes INT NOT NULL DEFAULT 30;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_user_settings_scheduler_version') THEN
        ALTER TABLE user_settings ADD CONSTRAINT chk_user_settings_scheduler_version
            CHECK (scheduler_version IN ('classic', 'adaptive'));
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_user_settings_daily_revision_minutes') THEN
        ALTER TABLE user_settings ADD CONSTRAINT chk_user_settings_daily_revision_minutes
            CHECK (daily_revision_minutes >= 5 AND daily_revision_minutes <= 240);
    END IF;
END $$;

ALTER TABLE problems
    ADD COLUMN IF NOT EXISTS ease NUMERIC(3,2) NOT NULL DEFAULT 1.00,
    ADD COLUMN IF NOT EXISTS lapse_count INT NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS revision_status TEXT NOT NULL DEFAULT 'active';

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_problems_ease') THEN
        ALTER TABLE problems ADD CONSTRAINT chk_problems_ease
            CHECK (ease >= 0.80 AND ease <= 1.40);
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_problems_revision_status') THEN
        ALTER TABLE problems ADD CONSTRAINT chk_problems_revision_status
            CHECK (revision_status IN ('active', 'retired'));
    END IF;
END $$;

ALTER TABLE revisions
    ADD COLUMN IF NOT EXISTS schedule_reason TEXT NULL;
