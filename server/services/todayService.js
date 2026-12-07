/**
 * Shared Today Summary Service
 *
 * Single source of truth for both GET /api/today and daily digest notifications.
 * Excludes:
 * - retired problems (graduated or opted_out)
 * - archived trackers (status != 'active')
 * - trackers with notifications_enabled = false
 */

import { pool } from '../../db/pool.js';
import { dateInTz, isValidTimezone } from '../utils/dates.js';

/**
 * Computes today's revisions (overdue + dueToday) and active tracker assignments
 * for a given user at the given instant `now` in the user's configured timezone.
 *
 * @param {string} userId
 * @param {Date|string|number} [now=new Date()]
 * @returns {Promise<{
 *   today: string,
 *   timezone: string,
 *   revisions: { overdue: Array, dueToday: Array, extraCount: number },
 *   trackerItems: Array,
 *   summary: {
 *     overdueCount: number,
 *     dueTodayCount: number,
 *     revisionsTotal: number,
 *     trackerPendingCount: number,
 *     trackerCompletedTodayCount: number
 *   }
 * }>}
 */
export async function getTodaySummary(userId, now = new Date()) {
  const settingsRes = await pool.query(
    'SELECT timezone FROM user_settings WHERE user_id = $1',
    [userId]
  );
  const rawTz = settingsRes.rows[0]?.timezone;
  const userTz = isValidTimezone(rawTz) ? rawTz.trim() : 'UTC';
  const instant = now instanceof Date ? now : new Date(now);
  const userToday = dateInTz(instant, userTz);

  // Fetch active spaced-repetition revisions due today or overdue
  // Order: oldest overdue first, lowest stage, harder difficulty
  const { rows: revRows } = await pool.query(
    `SELECT p.id, p.title, p.platform, p.difficulty, p.solving_status,
            p.confidence_level as stage,
            to_char(p.next_revision_at, 'YYYY-MM-DD') as next_revision_at,
            p.problem_url, p.catalog_id,
            (
              SELECT r.result
              FROM revisions r
              WHERE r.problem_id = p.id AND r.completed_at IS NOT NULL
              ORDER BY r.scheduled_at DESC, r.completed_at DESC
              LIMIT 1
            ) as last_result
     FROM problems p
     WHERE p.user_id = $1
       AND p.revision_status = 'active'
       AND p.next_revision_at IS NOT NULL
       AND p.next_revision_at <= $2::date
     ORDER BY
       p.next_revision_at ASC,
       p.confidence_level ASC,
       CASE p.difficulty
         WHEN 'Hard' THEN 1
         WHEN 'Medium' THEN 2
         WHEN 'Easy' THEN 3
         ELSE 4
       END ASC,
       p.id ASC`,
    [userId, userToday]
  );

  const overdue = [];
  const dueToday = [];

  for (const r of revRows) {
    const item = {
      id: r.id,
      title: r.title,
      platform: r.platform,
      difficulty: r.difficulty,
      stage: r.stage,
      nextRevisionAt: r.next_revision_at,
      problemUrl: r.problem_url,
      catalogId: r.catalog_id,
      lastResult: r.last_result,
    };

    if (r.next_revision_at < userToday) {
      overdue.push(item);
    } else {
      dueToday.push(item);
    }
  }

  // Fetch active tracker assignments (excluding archived and notifications_enabled = false trackers)
  const { rows: trkRows } = await pool.query(
    `SELECT a.id as assignment_id, to_char(a.assign_date, 'YYYY-MM-DD') as assign_date,
            a.tracker_id, trk.name as tracker_name, trk.timezone as tracker_timezone,
            c.id as catalog_id, c.lc_number, c.title, c.slug, c.difficulty, c.topic_tags,
            s.id as submission_id, s.submitted_at,
            p.id as my_library_problem_id, p.confidence_level as my_library_stage,
            p.revision_status as my_library_revision_status,
            p.retired_reason as my_library_retired_reason,
            to_char(p.next_revision_at, 'YYYY-MM-DD') as my_library_next_revision_at
     FROM tracker_members tm
     JOIN trackers trk ON tm.tracker_id = trk.id
     JOIN tracker_assignments a ON a.tracker_id = trk.id
     JOIN catalog_problems c ON a.catalog_id = c.id
     LEFT JOIN tracker_sheet_items tsi ON tsi.tracker_id = trk.id AND tsi.catalog_id = c.id
     LEFT JOIN submissions s ON s.assignment_id = a.id AND s.user_id = $1
     LEFT JOIN problems p ON p.user_id = $1 AND p.catalog_id = c.id
     WHERE tm.user_id = $1
       AND trk.status = 'active'
       AND trk.notifications_enabled = true
       AND a.assign_date <= $2::date
       AND a.assign_date >= COALESCE(tm.counts_from, (tm.joined_at AT TIME ZONE COALESCE(NULLIF(trk.timezone, ''), 'Asia/Kolkata'))::date)
       AND (s.id IS NULL OR (s.is_catchup = false AND (s.submitted_at AT TIME ZONE $3)::date = $2::date))
     ORDER BY a.assign_date DESC, trk.name ASC, COALESCE(tsi.position, 2147483647) ASC, a.id ASC`,
    [userId, userToday, userTz]
  );

  const { rows: catchupCountRows } = await pool.query(
    `SELECT COUNT(*)::int AS catchup_count
     FROM tracker_members tm
     JOIN trackers trk ON tm.tracker_id = trk.id
     JOIN tracker_assignments a ON a.tracker_id = trk.id
     LEFT JOIN submissions s ON s.assignment_id = a.id AND s.user_id = $1
     WHERE tm.user_id = $1
       AND trk.status = 'active'
       AND trk.notifications_enabled = true
       AND a.assign_date <= $2::date
       AND a.assign_date < COALESCE(tm.counts_from, (tm.joined_at AT TIME ZONE COALESCE(NULLIF(trk.timezone, ''), 'Asia/Kolkata'))::date)
       AND s.id IS NULL`,
    [userId, userToday]
  );
  const catchupAvailableCount = catchupCountRows[0]?.catchup_count || 0;

  const trackerItems = trkRows.map((r) => ({
    assignmentId: r.assignment_id,
    assignDate: r.assign_date,
    trackerId: r.tracker_id,
    trackerName: r.tracker_name,
    catalogId: r.catalog_id,
    lcNumber: r.lc_number,
    title: r.title,
    slug: r.slug,
    difficulty: r.difficulty,
    topicTags: r.topic_tags,
    url: `https://leetcode.com/problems/${r.slug}/`,
    isDone: Boolean(r.submission_id),
    submittedAt: r.submitted_at,
    myLibrary: r.my_library_problem_id
      ? {
          problemId: r.my_library_problem_id,
          stage: r.my_library_stage,
          revisionStatus: r.my_library_revision_status || 'active',
          retiredReason: r.my_library_retired_reason || null,
          nextRevisionAt: r.my_library_next_revision_at,
        }
      : null,
  }));

  const trackerPendingCount = trackerItems.filter((t) => !t.isDone).length;
  const trackerCompletedTodayCount = trackerItems.filter((t) => t.isDone).length;

  return {
    today: userToday,
    timezone: userTz,
    revisions: {
      overdue,
      dueToday,
      extraCount: 0,
    },
    trackerItems,
    summary: {
      overdueCount: overdue.length,
      dueTodayCount: dueToday.length,
      revisionsTotal: overdue.length + dueToday.length,
      trackerPendingCount,
      trackerCompletedTodayCount,
      catchupAvailableCount,
    },
  };
}
