/**
 * CLI script to run the one-time idempotent backfill for unscheduled tracker problems.
 *
 * Usage:
 *   node --env-file=.env scripts/backfill-tracker-revisions.js
 */

import { pool } from '../db/pool.js';
import { backfillTrackerRevisions } from '../server/services/trackerBackfillService.js';

async function main() {
  console.log('Running idempotent tracker revision backfill...');
  const result = await backfillTrackerRevisions(pool);
  console.log(`Total updated rows: ${result.totalUpdated}`);
  if (result.users.length === 0) {
    console.log('Per-user changes: none (0 unscheduled active tracker rows found).');
  } else {
    for (const u of result.users) {
      console.log(`  - ${u.username} (${u.userId}): ${u.updatedCount} row(s) updated`);
    }
  }
}

main()
  .then(async () => {
    await pool.end();
    process.exit(0);
  })
  .catch(async (err) => {
    console.error('Backfill failed:', err);
    await pool.end();
    process.exit(1);
  });
