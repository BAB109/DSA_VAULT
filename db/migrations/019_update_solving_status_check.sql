-- Migration 019: Update chk_problems_solving_status to include 'Reviewed The Solution'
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
