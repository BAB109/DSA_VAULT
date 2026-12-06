import express from 'express';
import { pool } from '../../db/pool.js';
import { authenticateToken } from '../middleware/auth.js';
import { getUserToday } from './problems.js';

const router = express.Router();

/**
 * GET /api/today
 * Unified view for user's day:
 * - Spaced-repetition revisions (overdue first, lowest stage, harder difficulty)
 * - Active tracker assignments (omitting archived trackers)
 * - Summary counts
 */
router.get('/today', authenticateToken, async (req, res) => {
  const userId = req.user.id;

  try {
    const userToday = await getUserToday(userId);

    // Fetch revisions:
    // Overdue: next_revision_at < userToday
    // Due Today: next_revision_at = userToday
    // Order: oldest overdue first (next_revision_at ASC), lowest stage (confidence_level ASC), harder difficulty (Hard > Medium > Easy)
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

    // Fetch active tracker assignments
    // Active trackers only (trk.status != 'archived')
    // Tracker's today or user's today assignments
    const { rows: trkRows } = await pool.query(
      `SELECT a.id as assignment_id, to_char(a.assign_date, 'YYYY-MM-DD') as assign_date,
              a.tracker_id, trk.name as tracker_name, trk.timezone as tracker_timezone,
              c.id as catalog_id, c.title, c.slug, c.difficulty, c.topic_tags,
              s.id as submission_id, s.submitted_at,
              p.id as my_library_problem_id, p.confidence_level as my_library_stage,
              to_char(p.next_revision_at, 'YYYY-MM-DD') as my_library_next_revision_at
       FROM tracker_members tm
       JOIN trackers trk ON tm.tracker_id = trk.id
       JOIN tracker_assignments a ON a.tracker_id = trk.id
       JOIN catalog_problems c ON a.catalog_id = c.id
       LEFT JOIN submissions s ON s.assignment_id = a.id AND s.user_id = $1
       LEFT JOIN problems p ON p.user_id = $1 AND p.catalog_id = c.id
       WHERE tm.user_id = $1
         AND trk.status = 'active'
         AND a.assign_date <= $2::date
         AND (s.id IS NULL OR to_char(s.submitted_at, 'YYYY-MM-DD') = $2::text)
       ORDER BY a.assign_date DESC, trk.name ASC, a.id ASC`,
      [userId, userToday]
    );

    const trackerItems = trkRows.map((r) => ({
      assignmentId: r.assignment_id,
      assignDate: r.assign_date,
      trackerId: r.tracker_id,
      trackerName: r.tracker_name,
      catalogId: r.catalog_id,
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
            nextRevisionAt: r.my_library_next_revision_at,
          }
        : null,
    }));

    return res.json({
      today: userToday,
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
        trackerPendingCount: trackerItems.filter((t) => !t.isDone).length,
        trackerCompletedTodayCount: trackerItems.filter((t) => t.isDone).length,
      },
    });
  } catch (err) {
    console.error('Error fetching today summary:', err);
    return res.status(500).json({ error: 'SERVER_ERROR', message: err.message });
  }
});

export default router;
