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

const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * Formats a 'YYYY-MM-DD' calendar date as 'Mon D' (e.g. 'Dec 9') deterministically
 * without host-timezone conversion.
 *
 * @param {string} dateStr - 'YYYY-MM-DD'
 * @returns {string}
 */
export function formatShortMonthDay(dateStr) {
  const [, mStr, dStr] = String(dateStr).slice(0, 10).split('-');
  const m = parseInt(mStr, 10);
  const d = parseInt(dStr, 10);
  return `${SHORT_MONTHS[m - 1] || mStr} ${d}`;
}

/**
 * Loads counts of a user's active scheduled reviews per calendar date >= fromDate.
 * Only active (non-retired) problems belonging to `userId` are counted.
 *
 * @param {import('pg').PoolClient|import('pg').Pool} client
 * @param {string} userId
 * @param {string} fromDate - 'YYYY-MM-DD'
 * @returns {Promise<Record<string, number>>}
 */
export async function loadDailyRevisionLoad(client, userId, fromDate) {
  const { rows: loadRows } = await client.query(
    `SELECT to_char(next_revision_at, 'YYYY-MM-DD') as rev_date, COUNT(*)::int as cnt
     FROM problems
     WHERE user_id = $1
       AND revision_status = 'active'
       AND next_revision_at IS NOT NULL
       AND next_revision_at >= $2::date
     GROUP BY rev_date`,
    [userId, fromDate]
  );
  const dayLoad = {};
  for (const lr of loadRows) {
    dayLoad[lr.rev_date] = lr.cnt;
  }
  return dayLoad;
}

/**
 * Finds the first date >= `baseDate` (up to `maxAheadDays` ahead) whose active review load
 * in `dayLoad` is below `dailyGoal`, increments `dayLoad[scheduledDate]`, and builds a short
 * explanation reason when moved. Never moves earlier than `baseDate`.
 *
 * @param {{ baseDate: string, dayLoad: Record<string, number>, dailyGoal: number, maxAheadDays?: number }} params
 * @returns {{ scheduledDate: string, idealDate: string, moved: boolean, dueOnIdeal: number, reason: string | null }}
 */
export function pickCappedRevisionDate({ baseDate, dayLoad, dailyGoal, maxAheadDays = Infinity }) {
  const safeGoal = Math.max(1, parseInt(dailyGoal, 10) || 2);
  const dueOnIdeal = dayLoad[baseDate] || 0;
  let candidateDate = baseDate;
  let offset = 0;

  while ((dayLoad[candidateDate] || 0) >= safeGoal && offset < maxAheadDays) {
    offset++;
    candidateDate = addDays(baseDate, offset);
  }

  dayLoad[candidateDate] = (dayLoad[candidateDate] || 0) + 1;
  const moved = candidateDate !== baseDate;
  const reason = moved
    ? `moved from ${formatShortMonthDay(baseDate)} to ${formatShortMonthDay(candidateDate)}: ${dueOnIdeal} ${dueOnIdeal === 1 ? 'review' : 'reviews'} already due`
    : null;

  return {
    scheduledDate: candidateDate,
    idealDate: baseDate,
    moved,
    dueOnIdeal,
    reason,
  };
}

/**
 * DB-backed helper for transactional callers (e.g. catch-up submit):
 * acquires a per-user advisory xact lock, loads the user's active review load from `baseDate`,
 * and picks the capped review date (up to `maxAheadDays` ahead, default 14).
 *
 * @param {import('pg').PoolClient} client
 * @param {{ userId: string, baseDate: string, dailyGoal: number, maxAheadDays?: number }} params
 */
export async function resolveCappedFirstRevisionDate(client, { userId, baseDate, dailyGoal, maxAheadDays = 14 }) {
  await client.query('SELECT pg_advisory_xact_lock(hashtext($1::text))', [userId]);
  const dayLoad = await loadDailyRevisionLoad(client, userId, baseDate);
  return pickCappedRevisionDate({ baseDate, dayLoad, dailyGoal, maxAheadDays });
}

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
      const dayLoad = await loadDailyRevisionLoad(client, userId, userToday);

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
        const idealDate = addDays(userToday, daysOffset);
        const { scheduledDate } = pickCappedRevisionDate({
          baseDate: idealDate,
          dayLoad,
          dailyGoal,
          maxAheadDays: Infinity,
        });

        await client.query(
          `UPDATE problems
           SET confidence_level = $1,
               next_revision_at = $2,
               updated_at = CURRENT_TIMESTAMP
           WHERE id = $3`,
          [startStage, scheduledDate, prob.id]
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
