-- Migration 018: Tracker, Library, and Revision Schedule Unification
-- 1. Add source with CHECK constraint (manual, tracker, import)
-- 2. Add source_tracker_id referencing trackers(id)
-- 3. Detect and report any duplicate (user_id, catalog_id) pairs, unlink duplicates, and create partial UNIQUE index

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

    -- Update chk_problems_solving_status to include 'Reviewed The Solution'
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
            'Attempted'
        ));
END $$;

-- Report any existing duplicate pairs in problems table
DO $$
DECLARE
    r RECORD;
BEGIN
    FOR r IN (
        SELECT user_id, catalog_id, COUNT(*) as cnt
        FROM problems
        WHERE catalog_id IS NOT NULL
        GROUP BY user_id, catalog_id
        HAVING COUNT(*) > 1
    ) LOOP
        RAISE NOTICE 'Existing duplicate found for user % and catalog_id %: count %', r.user_id, r.catalog_id, r.cnt;
    END LOOP;
END $$;

-- Preserve earliest problem row per (user_id, catalog_id) and unlink catalog_id on duplicates so unique index succeeds
WITH duplicates AS (
    SELECT id,
           ROW_NUMBER() OVER (PARTITION BY user_id, catalog_id ORDER BY created_at ASC, id ASC) as rn
    FROM problems
    WHERE catalog_id IS NOT NULL
)
UPDATE problems
SET catalog_id = NULL
WHERE id IN (
    SELECT id FROM duplicates WHERE rn > 1
);

-- Create partial unique index on (user_id, catalog_id) WHERE catalog_id IS NOT NULL
CREATE UNIQUE INDEX IF NOT EXISTS idx_problems_user_catalog_unique
    ON problems (user_id, catalog_id)
    WHERE catalog_id IS NOT NULL;
