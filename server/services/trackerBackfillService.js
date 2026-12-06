/**
 * Backfill Service for Unscheduled Tracker Problems
 *
 * One-time idempotent backfill for existing rows that match:
 *   source = 'tracker' AND revision_status = 'active' AND next_revision_at IS NULL
 *
 * For each user with such rows:
 * - Resolves their timezone, custom intervals, and daily_revision_goal (fallback 2).
 * - Assigns START_STAGE[difficulty] and ideal first date = todayInTz + intervalForStage(stage, intervals).
 * - Caps how many active reviews land on one day by spreading extras onto following days
 *   at the user's daily_revision_goal (accounting for problems already scheduled on those days).
 * - Strictly idempotent: once next_revision_at is populated, subsequent runs update 0 rows.
 */

import { pool as defaultPool } from '../../db/pool.js';
import { addDays, isValidTimezone, todayInTz } from '../utils/dates.js';
import { DEFAULT_INTERVALS } from './scheduler.js';
import { getStartStage, intervalForStage } from './revisionProfile.js';

/**
 * Run idempotent backfill for all users (or an optionally scoped userId).
 *
 * @param {import('pg').Pool} [dbPool]
 * @param {{ userId?: string }} [options]
 * @returns {Promise<{ totalUpdated: number, users: Array<{ userId: string, username: string, updatedCount: number }> }>}
 */
export async function backfillTrackerRevisions(dbPool = defaultPool, options = {}) {
  const client = await dbPool.connect();
  const userReports = [];
  let totalUpdated = 0;

  try {
    await client.query('BEGIN');

    // Find distinct users having unscheduled active tracker problems
    const scopeSql = options.userId ? 'AND p.user_id = $1' : '';
    const scopeParams = options.userId ? [options.userId] : [];

    const { rows: targetUsers } = await client.query(
      `SELECT DISTINCT p.user_id, u.username
       FROM problems p
       JOIN users u ON u.id = p.user_id
       WHERE p.source = 'tracker'
         AND p.revision_status = 'active'
         AND p.next_revision_at IS NULL
         ${scopeSql}
       ORDER BY u.username ASC`,
      scopeParams
    );

    for (const userRow of targetUsers) {
      const userId = userRow.user_id;

      // Load user settings
      const { rows: settingsRows } = await client.query(
        `SELECT timezone, daily_revision_goal,
                interval_stage_1, interval_stage_2, interval_stage_3,
                interval_stage_4, interval_stage_5
         FROM user_settings
         WHERE user_id = $1`,
        [userId]
      );
      const settings = settingsRows[0] || {};
      const userTz = isValidTimezone(settings.timezone) ? settings.timezone : 'UTC';
      const userToday = todayInTz(userTz);
      const dailyGoal = Math.max(1, parseInt(settings.daily_revision_goal, 10) || 2);
      const userIntervals = [
        settings.interval_stage_1 ?? DEFAULT_INTERVALS[0],
        settings.interval_stage_2 ?? DEFAULT_INTERVALS[1],
        settings.interval_stage_3 ?? DEFAULT_INTERVALS[2],
        settings.interval_stage_4 ?? DEFAULT_INTERVALS[3],
        settings.interval_stage_5 ?? DEFAULT_INTERVALS[4],
      ];

      // Fetch current scheduled counts per date >= userToday
      const { rows: loadRows } = await client.query(
        `SELECT to_char(next_revision_at, 'YYYY-MM-DD') as rev_date, COUNT(*)::int as cnt
         FROM problems
         WHERE user_id = $1
           AND revision_status = 'active'
           AND next_revision_at IS NOT NULL
           AND next_revision_at >= $2::date
         GROUP BY rev_date`,
        [userId, userToday]
      );
      const dayLoad = {};
      for (const lr of loadRows) {
        dayLoad[lr.rev_date] = lr.cnt;
      }

      // Fetch the user's unscheduled tracker rows in deterministic order
      const { rows: pendingRows } = await client.query(
        `SELECT id, difficulty
         FROM problems
         WHERE user_id = $1
           AND source = 'tracker'
           AND revision_status = 'active'
           AND next_revision_at IS NULL
         ORDER BY solved_at ASC NULLS LAST, created_at ASC, id ASC
         FOR UPDATE`,
        [userId]
      );

      let updatedForUser = 0;
      for (const prob of pendingRows) {
        const startStage = getStartStage(prob.difficulty);
        const daysOffset = intervalForStage(startStage, userIntervals);
        let candidateDate = addDays(userToday, daysOffset);

        while ((dayLoad[candidateDate] || 0) >= dailyGoal) {
          candidateDate = addDays(candidateDate, 1);
        }

        dayLoad[candidateDate] = (dayLoad[candidateDate] || 0) + 1;

        await client.query(
          `UPDATE problems
           SET confidence_level = $1,
               next_revision_at = $2,
               updated_at = CURRENT_TIMESTAMP
           WHERE id = $3`,
          [startStage, candidateDate, prob.id]
        );
        updatedForUser++;
      }

      totalUpdated += updatedForUser;
      userReports.push({
        userId,
        username: userRow.username,
        updatedCount: updatedForUser,
      });
    }

    await client.query('COMMIT');
    return { totalUpdated, users: userReports };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}
