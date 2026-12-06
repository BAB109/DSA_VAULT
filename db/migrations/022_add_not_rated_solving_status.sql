-- Migration 022: Allow 'Not Rated' solving_status and ensure tracker columns + unique index

ALTER TABLE problems
    ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'manual',
    ADD COLUMN IF NOT EXISTS source_tracker_id UUID NULL REFERENCES trackers(id) ON DELETE SET NULL;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'chk_problems_source'
    ) THEN
        ALTER TABLE problems ADD CONSTRAINT chk_problems_source
            CHECK (source IN ('manual', 'tracker', 'import'));
    END IF;

    -- Extend solving_status CHECK constraint to allow 'Not Rated'
    ALTER TABLE problems DROP CONSTRAINT IF EXISTS chk_problems_solving_status;
    ALTER TABLE problems ADD CONSTRAINT chk_problems_solving_status
        CHECK (solving_status IN (
            'Solved Independently',
            'Solved With Hint',
            'Solved with Hints',
            'Solved With Help',
            'Reviewed Solution',
            'Reviewed The Solution',
            'Unable To Solve',
            'Unsolved',
            'Attempted',
            'Not Rated'
        ));
END $$;

-- Report any existing duplicate (user_id, catalog_id) pairs if present
DO $$
DECLARE
    r RECORD;
BEGIN
    FOR r IN (
        SELECT user_id, catalog_id, COUNT(*) AS cnt
        FROM problems
        WHERE catalog_id IS NOT NULL
        GROUP BY user_id, catalog_id
        HAVING COUNT(*) > 1
    ) LOOP
        RAISE NOTICE 'Existing duplicate found for user % and catalog_id %: count %', r.user_id, r.catalog_id, r.cnt;
    END LOOP;
END $$;

-- Ensure partial UNIQUE index exists on (user_id, catalog_id) WHERE catalog_id IS NOT NULL
CREATE UNIQUE INDEX IF NOT EXISTS idx_problems_user_catalog_unique
    ON problems (user_id, catalog_id)
    WHERE catalog_id IS NOT NULL;
