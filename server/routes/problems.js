import express from 'express';
import { authenticateToken } from '../middleware/auth.js';
import { pool } from '../../db/pool.js';
import {
  calculateNextRevision,
  DEFAULT_INTERVALS,
  DEFAULT_PERIODIC_INTERVAL,
  REVISION_OUTCOMES,
} from '../services/scheduler.js';
import { calculateNextRevisionAdaptive } from '../services/schedulerAdaptive.js';
import {
  todayInTz,
  addDays,
  isValidTimezone,
} from '../utils/dates.js';
import { getGraduateThreshold, intervalForStage } from '../services/revisionProfile.js';
import { autoLinkProblemsForUser } from '../services/autoLinkService.js';
import { isSolvedProblem, computeUserAnalytics } from '../services/analyticsService.js';

const router = express.Router();

// ------------------------------------------------------------------------------
// In-memory store for problems, problem_topics, revisions, problem_mistakes
// (Seamless persistence fallback if PostgreSQL credentials are not yet configured)
// ------------------------------------------------------------------------------
const memoryProblems = new Map();
const memoryProblemTopics = new Map(); // problem_id -> Set of topic strings
const memoryRevisions = new Map();      // id -> revision object
const memoryMistakes = new Map();       // problem_id -> Set of mistake strings
const memoryUserSettings = new Map();

/**
 * Helper to fetch a user's configured timezone and determine "today" in their timezone.
 * Invalid stored values fall back safely to 'UTC'.
 */
export async function getUserTimezone(userId) {
  try {
    const { rows } = await pool.query(
      'SELECT timezone, timezone_source FROM user_settings WHERE user_id = $1',
      [userId]
    );
    if (rows.length > 0 && rows[0].timezone) {
      const tz = rows[0].timezone.trim();
      return isValidTimezone(tz) ? tz : 'UTC';
    }
  } catch {}

  const mem = memoryUserSettings.get(userId);
  if (mem && mem.timezone) {
    const tz = String(mem.timezone).trim();
    return isValidTimezone(tz) ? tz : 'UTC';
  }

  return 'UTC';
}

/**
 * Returns today's 'YYYY-MM-DD' formatted date in the user's configured timezone.
 */
export async function getUserToday(userId) {
  const tz = await getUserTimezone(userId);
  return todayInTz(tz);
}

/**
 * Predefined standard topics list
 */
export const PREDEFINED_TOPICS = [
  'Array', 'String', 'Hash Map', 'Two Pointers', 'Sliding Window',
  'Stack', 'Queue', 'Linked List', 'Tree', 'Binary Search Tree',
  'BFS', 'DFS', 'Backtracking', 'Dynamic Programming', 'Greedy',
  'Binary Search', 'Heap', 'Graph', 'Trie', 'Divide & Conquer',
  'Union Find', 'Segment Tree', 'Bit Manipulation', 'Math',
  'Design', 'Recursion', 'Matrix', 'Sorting', 'Monotonic Stack',
  'Prefix Sum', 'Kadane\'s Algorithm', 'Doubly Linked List'
];

export const VALID_DIFFICULTIES = ['Easy', 'Medium', 'Hard'];
export const VALID_STATUSES = [
  'Solved Independently',
  'Solved with Hints',
  'Solved With Hint',
  'Solved With Help',
  'Reviewed Solution',
  'Reviewed The Solution',
  'Unsolved',
  'Attempted',
  'Unable To Solve',
  'Not Rated',
];

const ALLOWED_GDRIVE_HOSTS = ['drive.google.com', 'docs.google.com'];

export function validateWebUrl(raw, fieldName, required = true) {
  if (!raw || !raw.trim()) {
    if (required) return `${fieldName} is required.`;
    return null;
  }
  const trimmed = raw.trim();
  const lc = trimmed.toLowerCase();
  if (
    lc.startsWith('javascript:') ||
    lc.startsWith('data:') ||
    lc.startsWith('vbscript:') ||
    lc.startsWith('file:')
  ) {
    return `Unsafe URL scheme in ${fieldName} is not allowed.`;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return `${fieldName} must use http or https protocol.`;
    }
  } catch {
    return `${fieldName} must be a valid URL.`;
  }
  return null;
}

export function validateDriveUrl(raw, fieldName) {
  if (!raw || !raw.trim()) return null;
  const trimmed = raw.trim();
  const lc = trimmed.toLowerCase();
  if (
    lc.startsWith('javascript:') ||
    lc.startsWith('data:') ||
    lc.startsWith('vbscript:') ||
    lc.startsWith('file:')
  ) {
    return `Unsafe URL scheme in ${fieldName} is not allowed.`;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') {
      return `${fieldName} must use https protocol.`;
    }
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    if (!ALLOWED_GDRIVE_HOSTS.includes(host)) {
      return `${fieldName} must be a valid Google Drive link (drive.google.com or docs.google.com).`;
    }
  } catch {
    return `${fieldName} must be a valid Google Drive link.`;
  }
  return null;
}

/**
 * Schedule initial problem confidence and next revision date
 */
export function scheduleInitialProblem({ outcome, confidence, baseDate, userIntervals }) {
  const confLevel = confidence ? parseInt(confidence, 10) : 3;
  const initialOutcome = outcome || 'Solved Independently';
  const computed = calculateNextRevision({
    outcome: initialOutcome,
    currentStage: confLevel,
    configuredIntervals: userIntervals?.intervals || DEFAULT_INTERVALS,
    periodicInterval: userIntervals?.periodicInterval || DEFAULT_PERIODIC_INTERVAL,
    baseDate,
  });
  return {
    stage: confLevel,
    nextRevisionDate: computed.nextDate,
  };
}

/**
 * Helper to transform DB row or memory object to frontend format
 */
function formatProblem(p, topics = [], mistakes = [], revisions = [], trackerHistory = []) {
  const lapses = parseInt(p.lapse_count, 10) || 0;
  // Compute isLeech: 3 or more lapses among last 6 attempts
  let isLeech = false;
  if (revisions && revisions.length > 0) {
    const last6 = revisions.slice(0, 6);
    const revLapses = last6.filter((r) => r.result === 'Reviewed The Solution' || r.result === 'Unable To Solve').length;
    isLeech = revLapses >= 3;
  } else if (lapses >= 3) {
    isLeech = true;
  }

  return {
    id: p.id,
    catalogId: p.catalog_id != null ? Number(p.catalog_id) : (p.catalogId != null ? Number(p.catalogId) : null),
    source: p.source || 'manual',
    sourceTrackerId: p.source_tracker_id || p.sourceTrackerId || null,
    sourceTrackerName: p.source_tracker_name || p.sourceTrackerName || null,
    stage: p.confidence_level ?? (p.stage ?? p.assessment?.confidenceRating ?? 3),
    ease: p.ease != null ? parseFloat(p.ease) : 1.00,
    lapseCount: lapses,
    isLeech,
    revisionStatus: p.revision_status || p.revisionStatus || 'active',
    retiredReason: p.retired_reason || p.retiredReason || null,
    lastResult: p.last_result || p.lastResult || (revisions.length > 0 ? revisions[0].result : null),
    title: p.title,
    platform: p.platform,
    problemUrl: p.problem_url || p.problemUrl,
    submissionUrl: p.submission_url || p.submissionUrl || '',
    difficulty: p.difficulty,
    topics: topics,
    solvingDate: p.solved_at ? (typeof p.solved_at === 'string' ? p.solved_at.split('T')[0] : p.solved_at.toISOString().split('T')[0]) : p.solvingDate,
    timeTaken: p.time_taken_minutes != null ? p.time_taken_minutes : (p.timeTaken || ''),
    status: p.solving_status || p.status,
    initialApproach: {
      description: p.initial_approach ?? (p.initialApproach?.description || ''),
      timeComplexity: p.initial_time_complexity ?? (p.initialApproach?.timeComplexity || ''),
      spaceComplexity: p.initial_space_complexity ?? (p.initialApproach?.spaceComplexity || ''),
      notesUrl: p.initial_notes_url ?? (p.initialApproach?.notesUrl || ''),
      mainDifficulty: p.main_difficulty ?? (p.initialApproach?.mainDifficulty || ''),
    },
    improvedSolution: {
      reviewed: Boolean(p.reviewed_better_solution ?? p.improvedSolution?.reviewed ?? false),
      description: p.improved_approach ?? (p.improvedSolution?.description || ''),
      timeComplexity: p.improved_time_complexity ?? (p.improvedSolution?.timeComplexity || ''),
      spaceComplexity: p.improved_space_complexity ?? (p.improvedSolution?.spaceComplexity || ''),
      notesUrl: p.improved_notes_url ?? (p.improvedSolution?.notesUrl || ''),
      keyInsight: p.key_insight ?? (p.improvedSolution?.keyInsight || ''),
    },
    assessment: {
      confidenceRating: p.confidence_level ?? (p.assessment?.confidenceRating ?? 3),
      canSolveAgain: (p.solving_status || p.status) === 'Not Rated'
        ? false
        : Boolean(p.can_solve_independently ?? p.assessment?.canSolveAgain ?? true),
      mistakeCategories: mistakes,
      nextRevisionDate: p.next_revision_at ? (typeof p.next_revision_at === 'string' ? p.next_revision_at.split('T')[0] : p.next_revision_at.toISOString().split('T')[0]) : (p.assessment?.nextRevisionDate || ''),
    },
    revisionHistory: revisions,
    trackerHistory: trackerHistory || [],
    createdAt: p.created_at ? (typeof p.created_at === 'string' ? p.created_at : p.created_at.toISOString()) : new Date().toISOString(),
  };
}

// ------------------------------------------------------------------------------
// GET /api/topics - Return all DSA topics
// ------------------------------------------------------------------------------
router.get('/topics', async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT id, name FROM topics ORDER BY name ASC');
    return res.json(rows.map(r => r.name));
  } catch (err) {
    // Return predefined list if DB unconfigured
    return res.json(PREDEFINED_TOPICS);
  }
});

// ------------------------------------------------------------------------------
// GET /api/problems - List problems with server-side search, filters, sort & pagination
// ------------------------------------------------------------------------------
router.get('/problems', authenticateToken, async (req, res) => {
  const userId = req.user.id;
  const {
    search,
    difficulty,
    platform,
    status,
    topic,
    reviewed,
    revision,
    revisionState,
    source,
    never_revised,
    sort = 'newest',
    page,
    limit,
  } = req.query;

  const todayStr = await getUserToday(userId);
  const pageNum = page ? Math.max(1, parseInt(page, 10)) : null;
  const limitNum = limit ? Math.max(1, parseInt(limit, 10)) : null;

  try {
    let whereClauses = ['p.user_id = $1'];
    const params = [userId];

    if (search && search.trim()) {
      params.push(`%${search.trim()}%`);
      whereClauses.push(`(p.title ILIKE $${params.length} OR p.platform ILIKE $${params.length})`);
    }
    if (difficulty) {
      params.push(difficulty);
      whereClauses.push(`p.difficulty = $${params.length}`);
    }
    if (platform) {
      params.push(platform);
      whereClauses.push(`p.platform = $${params.length}`);
    }
    if (status) {
      params.push(status);
      whereClauses.push(`p.solving_status = $${params.length}`);
    }
    if (source && source !== 'all') {
      params.push(source);
      whereClauses.push(`p.source = $${params.length}`);
    }
    if (never_revised === 'true' || never_revised === true) {
      whereClauses.push(`NOT EXISTS (
        SELECT 1 FROM revisions r WHERE r.problem_id = p.id AND r.completed_at IS NOT NULL
      )`);
    }
    if (reviewed !== undefined && reviewed !== '') {
      params.push(reviewed === 'true' || reviewed === true);
      whereClauses.push(`p.reviewed_better_solution = $${params.length}`);
    }
    if (revision === 'due') {
      params.push(todayStr);
      whereClauses.push(`p.revision_status = 'active' AND p.next_revision_at IS NOT NULL AND p.next_revision_at <= $${params.length}`);
    } else if (revision === 'overdue') {
      params.push(todayStr);
      whereClauses.push(`p.revision_status = 'active' AND p.next_revision_at IS NOT NULL AND p.next_revision_at < $${params.length}`);
    } else if (revision === 'upcoming') {
      params.push(todayStr);
      whereClauses.push(`p.revision_status = 'active' AND p.next_revision_at IS NOT NULL AND p.next_revision_at > $${params.length}`);
    }
    const revState = revisionState || req.query.revisionStatus || req.query.revision_status;
    if (revState === 'active') {
      whereClauses.push(`p.revision_status = 'active'`);
    } else if (revState === 'mastered' || revState === 'graduated') {
      whereClauses.push(`p.revision_status = 'retired' AND p.retired_reason = 'graduated'`);
    } else if (revState === 'opted_out' || revState === 'not_revising') {
      whereClauses.push(`p.revision_status = 'retired' AND (p.retired_reason = 'opted_out' OR p.retired_reason IS NULL)`);
    } else if (revState === 'retired') {
      whereClauses.push(`p.revision_status = 'retired'`);
    }
    if (topic) {
      params.push(topic);
      whereClauses.push(`EXISTS (
        SELECT 1 FROM problem_topics pt
        JOIN topics t ON pt.topic_id = t.id
        WHERE pt.problem_id = p.id AND t.name = $${params.length}
      )`);
    }

    const whereStr = whereClauses.length ? `WHERE ${whereClauses.join(' AND ')}` : '';

    // Determine sort expression
    let orderBy = 'p.solved_at DESC, p.created_at DESC';
    if (sort === 'oldest') {
      orderBy = 'p.solved_at ASC, p.created_at ASC';
    } else if (sort === 'title_asc' || sort === 'title') {
      orderBy = 'p.title ASC';
    } else if (sort === 'difficulty') {
      orderBy = `CASE p.difficulty WHEN 'Easy' THEN 1 WHEN 'Medium' THEN 2 WHEN 'Hard' THEN 3 ELSE 4 END ASC, p.solved_at DESC`;
    }

    let queryText = `
      SELECT p.*,
        trk.name as source_tracker_name,
        (
          SELECT r.result
          FROM revisions r
          WHERE r.problem_id = p.id AND r.completed_at IS NOT NULL
          ORDER BY r.scheduled_at DESC, r.completed_at DESC
          LIMIT 1
        ) as last_result,
        COALESCE(
          (SELECT json_agg(t.name ORDER BY t.name)
           FROM problem_topics pt
           JOIN topics t ON pt.topic_id = t.id
           WHERE pt.problem_id = p.id), '[]'::json
        ) as topic_list,
        COALESCE(
          (SELECT json_agg(pm.mistake_category ORDER BY pm.mistake_category)
           FROM problem_mistakes pm
           WHERE pm.problem_id = p.id), '[]'::json
        ) as mistake_list,
        COALESCE(
          (SELECT json_agg(
            json_build_object(
              'id', r.id,
              'date', to_char(r.scheduled_at, 'YYYY-MM-DD'),
              'result', r.result,
              'notes', r.notes,
              'reason', r.schedule_reason
            ) ORDER BY r.scheduled_at DESC, r.completed_at DESC
          )
           FROM revisions r
           WHERE r.problem_id = p.id AND r.completed_at IS NOT NULL), '[]'::json
        ) as revision_list
      FROM problems p
      LEFT JOIN trackers trk ON p.source_tracker_id = trk.id
      ${whereStr}
      ORDER BY ${orderBy}
    `;

    // Count total for pagination
    const countRes = await pool.query(`SELECT COUNT(*) FROM problems p ${whereStr}`, params);
    const totalCount = parseInt(countRes.rows[0].count, 10);

    if (pageNum && limitNum) {
      const offset = (pageNum - 1) * limitNum;
      params.push(limitNum, offset);
      queryText += ` LIMIT $${params.length - 1} OFFSET $${params.length}`;
    }

    const { rows } = await pool.query(queryText, params);
    const results = rows.map(r => formatProblem(r, r.topic_list, r.mistake_list, r.revision_list));

    if (pageNum && limitNum) {
      return res.json({
        data: results,
        pagination: {
          page: pageNum,
          limit: limitNum,
          total: totalCount,
          totalPages: Math.ceil(totalCount / limitNum),
        },
      });
    }

    return res.json(results);
  } catch (err) {
    // In-memory fallback
    const userProblems = Array.from(memoryProblems.values())
      .filter(p => p.userId === userId);

    let results = userProblems.map(p => {
      const topics = Array.from(memoryProblemTopics.get(p.id) || []);
      const mistakes = Array.from(memoryMistakes.get(p.id) || []);
      const revs = Array.from(memoryRevisions.values()).filter(r => r.problemId === p.id);
      return formatProblem(p, topics, mistakes, revs);
    });

    if (search && search.trim()) {
      const q = search.trim().toLowerCase();
      results = results.filter(p => p.title.toLowerCase().includes(q) || p.platform.toLowerCase().includes(q));
    }
    if (difficulty) {
      results = results.filter(p => p.difficulty === difficulty);
    }
    if (platform) {
      results = results.filter(p => p.platform === platform);
    }
    if (status) {
      results = results.filter(p => p.status === status);
    }
    if (source && source !== 'all') {
      results = results.filter(p => (p.source || 'manual') === source);
    }
    if (never_revised === 'true' || never_revised === true) {
      results = results.filter(p => !p.revisionHistory || p.revisionHistory.length === 0);
    }
    if (topic) {
      results = results.filter(p => p.topics.includes(topic));
    }
    if (reviewed !== undefined && reviewed !== '') {
      const isRev = reviewed === 'true' || reviewed === true;
      results = results.filter(p => Boolean(p.improvedSolution?.reviewed) === isRev);
    }
    if (revision === 'due') {
      results = results.filter(p => (p.revisionStatus !== 'retired') && p.assessment?.nextRevisionDate && p.assessment.nextRevisionDate <= todayStr);
    } else if (revision === 'overdue') {
      results = results.filter(p => (p.revisionStatus !== 'retired') && p.assessment?.nextRevisionDate && p.assessment.nextRevisionDate < todayStr);
    } else if (revision === 'upcoming') {
      results = results.filter(p => (p.revisionStatus !== 'retired') && p.assessment?.nextRevisionDate && p.assessment.nextRevisionDate > todayStr);
    }
    const revStateMem = revisionState || req.query.revisionStatus || req.query.revision_status;
    if (revStateMem === 'active') {
      results = results.filter(p => (p.revisionStatus || 'active') === 'active');
    } else if (revStateMem === 'mastered' || revStateMem === 'graduated') {
      results = results.filter(p => p.revisionStatus === 'retired' && p.retiredReason === 'graduated');
    } else if (revStateMem === 'opted_out' || revStateMem === 'not_revising') {
      results = results.filter(p => p.revisionStatus === 'retired' && (p.retiredReason === 'opted_out' || !p.retiredReason));
    } else if (revStateMem === 'retired') {
      results = results.filter(p => p.revisionStatus === 'retired');
    }

    // Sort
    if (sort === 'oldest') {
      results.sort((a, b) => new Date(a.solvingDate) - new Date(b.solvingDate));
    } else if (sort === 'title_asc' || sort === 'title') {
      results.sort((a, b) => a.title.localeCompare(b.title));
    } else if (sort === 'difficulty') {
      const orderMap = { Easy: 1, Medium: 2, Hard: 3 };
      results.sort((a, b) => (orderMap[a.difficulty] || 4) - (orderMap[b.difficulty] || 4));
    } else {
      results.sort((a, b) => new Date(b.solvingDate || b.createdAt) - new Date(a.solvingDate || a.createdAt));
    }

    const totalCount = results.length;

    if (pageNum && limitNum) {
      const startIndex = (pageNum - 1) * limitNum;
      const paginatedData = results.slice(startIndex, startIndex + limitNum);
      return res.json({
        data: paginatedData,
        pagination: {
          page: pageNum,
          limit: limitNum,
          total: totalCount,
          totalPages: Math.ceil(totalCount / limitNum),
        },
      });
    }

    return res.json(results);
  }
});

// ------------------------------------------------------------------------------
// GET /api/problems/:id - Get complete single problem for authenticated user
// ------------------------------------------------------------------------------
router.get('/problems/:id', authenticateToken, async (req, res) => {
  const userId = req.user.id;
  const problemId = req.params.id;

  try {
    const { rows } = await pool.query(
      `SELECT p.*,
        trk.name as source_tracker_name,
        (
          SELECT r.result
          FROM revisions r
          WHERE r.problem_id = p.id AND r.completed_at IS NOT NULL
          ORDER BY r.scheduled_at DESC, r.completed_at DESC
          LIMIT 1
        ) as last_result,
        COALESCE(
          (SELECT json_agg(t.name ORDER BY t.name)
           FROM problem_topics pt
           JOIN topics t ON pt.topic_id = t.id
           WHERE pt.problem_id = p.id), '[]'::json
        ) as topic_list,
        COALESCE(
          (SELECT json_agg(pm.mistake_category ORDER BY pm.mistake_category)
           FROM problem_mistakes pm
           WHERE pm.problem_id = p.id), '[]'::json
        ) as mistake_list,
        COALESCE(
          (SELECT json_agg(
            json_build_object(
              'id', r.id,
              'date', to_char(r.scheduled_at, 'YYYY-MM-DD'),
              'result', r.result,
              'notes', r.notes,
              'reason', r.schedule_reason
            ) ORDER BY r.scheduled_at DESC, r.completed_at DESC
          )
           FROM revisions r
           WHERE r.problem_id = p.id AND r.completed_at IS NOT NULL), '[]'::json
        ) as revision_list,
        COALESCE(
          (SELECT json_agg(
            json_build_object(
              'assignmentId', a.id,
              'assignDate', to_char(a.assign_date, 'YYYY-MM-DD'),
              'submittedAt', s.submitted_at,
              'timeTaken', s.time_taken,
              'trackerName', trk2.name,
              'trackerId', trk2.id,
              'isCatchup', s.is_catchup,
              'isLate', (NOT s.is_catchup AND (s.submitted_at AT TIME ZONE COALESCE(NULLIF(trk2.timezone, ''), 'UTC'))::date > a.assign_date)
            ) ORDER BY s.submitted_at DESC
          )
           FROM submissions s
           JOIN tracker_assignments a ON s.assignment_id = a.id
           JOIN trackers trk2 ON a.tracker_id = trk2.id
           WHERE s.user_id = $2 AND (s.problem_id = p.id OR (p.catalog_id IS NOT NULL AND a.catalog_id = p.catalog_id))
          ), '[]'::json
        ) as tracker_history
      FROM problems p
      LEFT JOIN trackers trk ON p.source_tracker_id = trk.id
      WHERE p.id = $1 AND p.user_id = $2`,
      [problemId, userId]
    );

    if (rows.length === 0) {
      return res.status(404).json({ error: 'NOT_FOUND', message: 'Problem not found.' });
    }

    const r = rows[0];
    return res.json(formatProblem(r, r.topic_list, r.mistake_list, r.revision_list, r.tracker_history));
  } catch (err) {
    const p = memoryProblems.get(problemId);
    if (!p || p.userId !== userId) {
      return res.status(404).json({ error: 'NOT_FOUND', message: 'Problem not found.' });
    }

    const topics = Array.from(memoryProblemTopics.get(p.id) || []);
    const mistakes = Array.from(memoryMistakes.get(p.id) || []);
    const revs = Array.from(memoryRevisions.values()).filter(r => r.problemId === p.id);
    return res.json(formatProblem(p, topics, mistakes, revs));
  }
});

// ------------------------------------------------------------------------------
// POST /api/problems - Create a new problem for authenticated user
// ------------------------------------------------------------------------------
router.post('/problems', authenticateToken, async (req, res) => {
  const userId = req.user.id;
  const body = req.body;

  // Basic required validations
  if (!body.title || !body.title.trim()) {
    return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Problem title is required.' });
  }
  if (!body.platform) {
    return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Platform is required.' });
  }
  if (!body.difficulty) {
    return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Difficulty is required.' });
  }
  if (!VALID_DIFFICULTIES.includes(body.difficulty)) {
    return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Difficulty must be Easy, Medium, or Hard.' });
  }
  if (!body.problemUrl || !body.problemUrl.trim()) {
    return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Problem URL is required.' });
  }
  const problemUrlErr = validateWebUrl(body.problemUrl, 'Problem URL', true);
  if (problemUrlErr) {
    return res.status(400).json({ error: 'VALIDATION_ERROR', message: problemUrlErr });
  }
  if (body.submissionUrl) {
    const subUrlErr = validateWebUrl(body.submissionUrl, 'Submission URL', false);
    if (subUrlErr) {
      return res.status(400).json({ error: 'VALIDATION_ERROR', message: subUrlErr });
    }
  }
  if (!body.status) {
    return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Solving status is required.' });
  }
  if (!VALID_STATUSES.includes(body.status)) {
    return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Invalid solving status.' });
  }
  const userToday = await getUserToday(userId);
  const solvingDate = body.solvingDate || userToday;
  if (body.timeTaken != null && body.timeTaken !== '') {
    const parsedTime = parseInt(body.timeTaken, 10);
    if (isNaN(parsedTime) || parsedTime < 0) {
      return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Time taken must be a positive number.' });
    }
  }

  // Validate optional catalogId
  let validatedCatalogId = null;
  const rawCatalogId = body.catalogId !== undefined ? body.catalogId : body.catalog_id;
  if (rawCatalogId !== undefined && rawCatalogId !== null && rawCatalogId !== '') {
    let isValidInt = false;
    let parsedCatId = null;
    if (typeof rawCatalogId === 'number' && Number.isInteger(rawCatalogId) && rawCatalogId > 0) {
      isValidInt = true;
      parsedCatId = rawCatalogId;
    } else if (typeof rawCatalogId === 'string' && /^\d+$/.test(rawCatalogId.trim())) {
      parsedCatId = parseInt(rawCatalogId.trim(), 10);
      if (parsedCatId > 0) {
        isValidInt = true;
      }
    }

    if (!isValidInt) {
      return res.status(400).json({
        error: 'VALIDATION_ERROR',
        message: 'catalogId must be a positive integer.',
      });
    }

    try {
      const { rows: catRows } = await pool.query(
        'SELECT id FROM catalog_problems WHERE id = $1',
        [parsedCatId]
      );
      if (catRows.length === 0) {
        return res.status(400).json({
          error: 'VALIDATION_ERROR',
          message: 'Catalog problem does not exist.',
        });
      }
      validatedCatalogId = parsedCatId;
    } catch (dbErr) {
      if (dbErr.message === 'DATABASE_NOT_CONFIGURED') {
        validatedCatalogId = parsedCatId;
      } else {
        throw dbErr;
      }
    }

    // Check duplicate problem with same catalog_id for this user
    try {
      const { rows: dupRows } = await pool.query(
        'SELECT id FROM problems WHERE user_id = $1 AND catalog_id = $2 LIMIT 1',
        [userId, validatedCatalogId]
      );
      if (dupRows.length > 0) {
        return res.status(409).json({
          error: 'DUPLICATE_PROBLEM',
          message: 'You already have a problem linked to this catalog question.',
          problemId: dupRows[0].id,
          id: dupRows[0].id,
        });
      }
    } catch (dupErr) {
      if (dupErr.message !== 'DATABASE_NOT_CONFIGURED') throw dupErr;
    }
  }

  const initial = body.initialApproach || {};
  const improved = body.improvedSolution || {};

  if (initial.notesUrl) {
    const initNotesErr = validateDriveUrl(initial.notesUrl, 'Initial notes URL');
    if (initNotesErr) {
      return res.status(400).json({ error: 'VALIDATION_ERROR', message: initNotesErr });
    }
  }
  const impNotes = improved.notesUrl || body.improvedNotesUrl;
  if (impNotes) {
    const impNotesErr = validateDriveUrl(impNotes, 'Improved notes URL');
    if (impNotesErr) {
      return res.status(400).json({ error: 'VALIDATION_ERROR', message: impNotesErr });
    }
  }
  const assessment = body.assessment || {};
  const topics = Array.isArray(body.topics) ? body.topics : [];
  const mistakes = Array.isArray(assessment.mistakeCategories)
    ? assessment.mistakeCategories
    : (Array.isArray(body.mistakeCategories) ? body.mistakeCategories : []);

  const isReviewedBetter = Boolean(
    improved.reviewed ?? body.reviewedBetterSolution ?? body.reviewed_better_solution ?? false
  );
  const canSolveIndependently = assessment.canSolveAgain != null
    ? Boolean(assessment.canSolveAgain)
    : (body.canSolveAgain != null
      ? Boolean(body.canSolveAgain)
      : (body.can_solve_independently != null
        ? Boolean(body.can_solve_independently)
        : (body.status === 'Solved Independently')));
  const userIntervals = await getUserIntervals(userId);

  const confLevel = assessment.confidenceRating
    ? parseInt(assessment.confidenceRating, 10)
    : (body.confidenceRating || body.confidence_level || 3);

  // If nextRevisionDate is not explicitly provided, compute it using the scheduler based on confidence rating
  let nextRevDate = assessment.nextRevisionDate || body.nextRevisionDate || body.next_revision_at || null;
  if (!nextRevDate) {
    const scheduled = scheduleInitialProblem({
      outcome: body.status || 'Solved Independently',
      confidence: confLevel,
      baseDate: solvingDate,
      userIntervals,
    });
    nextRevDate = scheduled.nextRevisionDate;
  }

  const problemSource = body.source && ['manual', 'tracker', 'import'].includes(body.source) ? body.source : 'manual';
  const sourceTrackerId = body.sourceTrackerId || body.source_tracker_id || null;

  try {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      const insertProblemSql = `
        INSERT INTO problems (
          user_id, title, platform, problem_url, submission_url, difficulty,
          solving_status, time_taken_minutes, solved_at,
          initial_approach, initial_time_complexity, initial_space_complexity,
          initial_notes_url, main_difficulty,
          reviewed_better_solution, improved_approach, improved_time_complexity,
          improved_space_complexity, improved_notes_url, key_insight,
          confidence_level, can_solve_independently, next_revision_at,
          catalog_id, source, source_tracker_id
        ) VALUES (
          $1, $2, $3, $4, $5, $6,
          $7, $8, $9,
          $10, $11, $12,
          $13, $14,
          $15, $16, $17,
          $18, $19, $20,
          $21, $22, $23,
          $24, $25, $26
        ) RETURNING *;
      `;

      const values = [
        userId,
        body.title.trim(),
        body.platform,
        body.problemUrl.trim(),
        body.submissionUrl ? body.submissionUrl.trim() : null,
        body.difficulty,
        body.status,
        body.timeTaken ? parseInt(body.timeTaken, 10) : null,
        solvingDate,
        initial.description || null,
        initial.timeComplexity || null,
        initial.spaceComplexity || null,
        initial.notesUrl ? initial.notesUrl.trim() : null,
        initial.mainDifficulty || null,
        isReviewedBetter,
        isReviewedBetter ? (improved.description || body.improvedApproach || null) : null,
        isReviewedBetter ? (improved.timeComplexity || body.improvedTimeComplexity || null) : null,
        isReviewedBetter ? (improved.spaceComplexity || body.improvedSpaceComplexity || null) : null,
        isReviewedBetter && (improved.notesUrl || body.improvedNotesUrl) ? (improved.notesUrl || body.improvedNotesUrl).trim() : null,
        isReviewedBetter ? (improved.keyInsight || body.keyInsight || null) : null,
        confLevel,
        canSolveIndependently,
        nextRevDate,
        validatedCatalogId,
        problemSource,
        sourceTrackerId,
      ];

      const { rows } = await client.query(insertProblemSql, values);
      const newProblem = rows[0];

      // Handle topics
      for (const tName of topics) {
        if (!tName || !tName.trim()) continue;
        const topicRes = await client.query(
          `INSERT INTO topics (name) VALUES ($1) ON CONFLICT (name) DO UPDATE SET name = EXCLUDED.name RETURNING id`,
          [tName.trim()]
        );
        const topicId = topicRes.rows[0].id;
        await client.query(
          `INSERT INTO problem_topics (problem_id, topic_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
          [newProblem.id, topicId]
        );
      }

      // Handle mistakes
      for (const mCat of mistakes) {
        if (!mCat) continue;
        await client.query(
          `INSERT INTO problem_mistakes (problem_id, mistake_category) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
          [newProblem.id, mCat]
        );
      }

      await client.query('COMMIT');

      return res.status(201).json(formatProblem(newProblem, topics, mistakes, []));
    } catch (dbErr) {
      await client.query('ROLLBACK');
      throw dbErr;
    } finally {
      client.release();
    }
  } catch (err) {
    if (err.status === 409 || err.status === 400) {
      return res.status(err.status).json(err.data || { error: err.message });
    }

    // Development fallback
    if (validatedCatalogId) {
      for (const [memId, memProb] of memoryProblems.entries()) {
        if (memProb.userId === userId && memProb.catalog_id === validatedCatalogId) {
          return res.status(409).json({
            error: 'DUPLICATE_PROBLEM',
            message: 'You already have a problem linked to this catalog question.',
            problemId: memId,
            id: memId,
          });
        }
      }
    }

    const id = `p_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    const newRecord = {
      id,
      userId,
      catalog_id: validatedCatalogId,
      catalogId: validatedCatalogId,
      title: body.title.trim(),
      platform: body.platform,
      problemUrl: body.problemUrl.trim(),
      submissionUrl: body.submissionUrl ? body.submissionUrl.trim() : '',
      difficulty: body.difficulty,
      status: body.status,
      timeTaken: body.timeTaken ? parseInt(body.timeTaken, 10) : null,
      solvingDate: body.solvingDate,
      reviewed_better_solution: isReviewedBetter,
      can_solve_independently: canSolveIndependently,
      next_revision_at: nextRevDate,
      confidence_level: confLevel,
      initialApproach: {
        description: initial.description || '',
        timeComplexity: initial.timeComplexity || '',
        spaceComplexity: initial.spaceComplexity || '',
        notesUrl: initial.notesUrl ? initial.notesUrl.trim() : '',
        mainDifficulty: initial.mainDifficulty || '',
      },
      improvedSolution: {
        reviewed: isReviewedBetter,
        description: isReviewedBetter ? (improved.description || body.improvedApproach || '') : '',
        timeComplexity: isReviewedBetter ? (improved.timeComplexity || body.improvedTimeComplexity || '') : '',
        spaceComplexity: isReviewedBetter ? (improved.spaceComplexity || body.improvedSpaceComplexity || '') : '',
        notesUrl: isReviewedBetter && (improved.notesUrl || body.improvedNotesUrl) ? (improved.notesUrl || body.improvedNotesUrl).trim() : '',
        keyInsight: isReviewedBetter ? (improved.keyInsight || body.keyInsight || '') : '',
      },
      assessment: {
        confidenceRating: confLevel,
        canSolveAgain: canSolveIndependently,
        mistakeCategories: mistakes,
        nextRevisionDate: nextRevDate || '',
      },
      createdAt: new Date().toISOString(),
    };

    memoryProblems.set(id, newRecord);
    memoryProblemTopics.set(id, new Set(topics));
    memoryMistakes.set(id, new Set(mistakes));

    return res.status(201).json(formatProblem(newRecord, topics, mistakes, []));
  }
});

// ------------------------------------------------------------------------------
// PUT /api/problems/:id - Update an existing problem (Isolated by user_id)
// ------------------------------------------------------------------------------
router.put('/problems/:id', authenticateToken, async (req, res) => {
  const userId = req.user.id;
  const problemId = req.params.id;
  const body = req.body;

  const initial = body.initialApproach || {};
  const improved = body.improvedSolution || {};
  const assessment = body.assessment || {};
  const topics = Array.isArray(body.topics) ? body.topics : [];
  const mistakes = Array.isArray(assessment.mistakeCategories) ? assessment.mistakeCategories : [];

  if (body.difficulty && !VALID_DIFFICULTIES.includes(body.difficulty)) {
    return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Difficulty must be Easy, Medium, or Hard.' });
  }
  if (body.status && !VALID_STATUSES.includes(body.status)) {
    return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Invalid solving status.' });
  }
  if (body.problemUrl) {
    const pErr = validateWebUrl(body.problemUrl, 'Problem URL', true);
    if (pErr) return res.status(400).json({ error: 'VALIDATION_ERROR', message: pErr });
  }
  if (body.submissionUrl) {
    const sErr = validateWebUrl(body.submissionUrl, 'Submission URL', false);
    if (sErr) return res.status(400).json({ error: 'VALIDATION_ERROR', message: sErr });
  }
  if (initial.notesUrl) {
    const initNotesErr = validateDriveUrl(initial.notesUrl, 'Initial notes URL');
    if (initNotesErr) return res.status(400).json({ error: 'VALIDATION_ERROR', message: initNotesErr });
  }
  const impNotes = improved.notesUrl || body.improvedNotesUrl;
  if (impNotes) {
    const impNotesErr = validateDriveUrl(impNotes, 'Improved notes URL');
    if (impNotesErr) return res.status(400).json({ error: 'VALIDATION_ERROR', message: impNotesErr });
  }
  if (body.timeTaken != null && body.timeTaken !== '') {
    const parsedTime = parseInt(body.timeTaken, 10);
    if (isNaN(parsedTime) || parsedTime < 0) {
      return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Time taken must be a positive number.' });
    }
  }

  // Validate optional catalogId
  let validatedCatalogId = undefined;
  const rawCatalogId = body.catalogId !== undefined ? body.catalogId : body.catalog_id;
  if (rawCatalogId !== undefined) {
    if (rawCatalogId === null || rawCatalogId === '') {
      validatedCatalogId = null;
    } else {
      let isValidInt = false;
      let parsedCatId = null;
      if (typeof rawCatalogId === 'number' && Number.isInteger(rawCatalogId) && rawCatalogId > 0) {
        isValidInt = true;
        parsedCatId = rawCatalogId;
      } else if (typeof rawCatalogId === 'string' && /^\d+$/.test(rawCatalogId.trim())) {
        parsedCatId = parseInt(rawCatalogId.trim(), 10);
        if (parsedCatId > 0) {
          isValidInt = true;
        }
      }

      if (!isValidInt) {
        return res.status(400).json({
          error: 'VALIDATION_ERROR',
          message: 'catalogId must be a positive integer.',
        });
      }

      try {
        const { rows: catRows } = await pool.query(
          'SELECT id FROM catalog_problems WHERE id = $1',
          [parsedCatId]
        );
        if (catRows.length === 0) {
          return res.status(400).json({
            error: 'VALIDATION_ERROR',
            message: 'Catalog problem does not exist.',
          });
        }
        validatedCatalogId = parsedCatId;
      } catch (dbErr) {
        if (dbErr.message === 'DATABASE_NOT_CONFIGURED') {
          validatedCatalogId = parsedCatId;
        } else {
          throw dbErr;
        }
      }

      // Check duplicate problem with same catalog_id for this user (excluding current problemId)
      try {
        const { rows: dupRows } = await pool.query(
          'SELECT id FROM problems WHERE user_id = $1 AND catalog_id = $2 AND id != $3 LIMIT 1',
          [userId, validatedCatalogId, problemId]
        );
        if (dupRows.length > 0) {
          return res.status(409).json({
            error: 'DUPLICATE_PROBLEM',
            message: 'You already have another problem linked to this catalog question.',
            problemId: dupRows[0].id,
            id: dupRows[0].id,
          });
        }
      } catch (dupErr) {
        if (dupErr.message !== 'DATABASE_NOT_CONFIGURED') throw dupErr;
      }
    }
  }

  try {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      const updateSql = `
        UPDATE problems SET
          title = COALESCE($1, title),
          platform = COALESCE($2, platform),
          problem_url = COALESCE($3, problem_url),
          submission_url = $4,
          difficulty = COALESCE($5, difficulty),
          solving_status = COALESCE($6, solving_status),
          time_taken_minutes = $7,
          solved_at = COALESCE($8, solved_at),
          initial_approach = $9,
          initial_time_complexity = $10,
          initial_space_complexity = $11,
          initial_notes_url = $12,
          main_difficulty = $13,
          reviewed_better_solution = $14,
          improved_approach = $15,
          improved_time_complexity = $16,
          improved_space_complexity = $17,
          improved_notes_url = $18,
          key_insight = $19,
          confidence_level = $20,
          can_solve_independently = $21,
          next_revision_at = $22,
          catalog_id = CASE WHEN $25::boolean THEN $26::int ELSE catalog_id END,
          updated_at = CURRENT_TIMESTAMP
        WHERE id = $23 AND user_id = $24
        RETURNING *;
      `;

      const values = [
        body.title ? body.title.trim() : null,
        body.platform || null,
        body.problemUrl ? body.problemUrl.trim() : null,
        body.submissionUrl ? body.submissionUrl.trim() : null,
        body.difficulty || null,
        body.status || null,
        body.timeTaken ? parseInt(body.timeTaken, 10) : null,
        body.solvingDate || null,
        initial.description || null,
        initial.timeComplexity || null,
        initial.spaceComplexity || null,
        initial.notesUrl ? initial.notesUrl.trim() : null,
        initial.mainDifficulty || null,
        Boolean(improved.reviewed),
        improved.reviewed ? (improved.description || null) : null,
        improved.reviewed ? (improved.timeComplexity || null) : null,
        improved.reviewed ? (improved.spaceComplexity || null) : null,
        improved.reviewed && improved.notesUrl ? improved.notesUrl.trim() : null,
        improved.reviewed ? (improved.keyInsight || null) : null,
        assessment.confidenceRating ? parseInt(assessment.confidenceRating, 10) : null,
        assessment.canSolveAgain != null ? Boolean(assessment.canSolveAgain) : null,
        assessment.nextRevisionDate || null,
        problemId,
        userId,
        validatedCatalogId !== undefined,
        validatedCatalogId !== undefined ? validatedCatalogId : null,
      ];

      const { rows } = await client.query(updateSql, values);
      if (rows.length === 0) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: 'NOT_FOUND', message: 'Problem not found or not authorized.' });
      }

      // Refresh topics
      await client.query('DELETE FROM problem_topics WHERE problem_id = $1', [problemId]);
      for (const tName of topics) {
        if (!tName || !tName.trim()) continue;
        const topicRes = await client.query(
          `INSERT INTO topics (name) VALUES ($1) ON CONFLICT (name) DO UPDATE SET name = EXCLUDED.name RETURNING id`,
          [tName.trim()]
        );
        const topicId = topicRes.rows[0].id;
        await client.query(
          `INSERT INTO problem_topics (problem_id, topic_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
          [problemId, topicId]
        );
      }

      // Refresh mistakes
      await client.query('DELETE FROM problem_mistakes WHERE problem_id = $1', [problemId]);
      for (const mCat of mistakes) {
        if (!mCat) continue;
        await client.query(
          `INSERT INTO problem_mistakes (problem_id, mistake_category) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
          [problemId, mCat]
        );
      }

      await client.query('COMMIT');
      return res.json(formatProblem(rows[0], topics, mistakes, []));
    } catch (dbErr) {
      await client.query('ROLLBACK');
      throw dbErr;
    } finally {
      client.release();
    }
  } catch (err) {
    if (err.status === 409 || err.status === 400) {
      return res.status(err.status).json(err.data || { error: err.message });
    }

    const existing = memoryProblems.get(problemId);
    if (!existing || existing.userId !== userId) {
      return res.status(404).json({ error: 'NOT_FOUND', message: 'Problem not found or not authorized.' });
    }

    if (validatedCatalogId !== undefined && validatedCatalogId !== null) {
      for (const [memId, memProb] of memoryProblems.entries()) {
        if (memProb.userId === userId && memProb.catalog_id === validatedCatalogId && memId !== problemId) {
          return res.status(409).json({
            error: 'DUPLICATE_PROBLEM',
            message: 'You already have another problem linked to this catalog question.',
            problemId: memId,
            id: memId,
          });
        }
      }
    }

    const isRevBetter = improved.reviewed != null
      ? Boolean(improved.reviewed)
      : (body.reviewedBetterSolution != null ? Boolean(body.reviewedBetterSolution) : existing.reviewed_better_solution);
    const canInd = assessment.canSolveAgain != null
      ? Boolean(assessment.canSolveAgain)
      : (body.canSolveAgain != null ? Boolean(body.canSolveAgain) : existing.can_solve_independently);
    const nextRev = assessment.nextRevisionDate || body.nextRevisionDate || existing.next_revision_at;

    const updated = {
      ...existing,
      ...body,
      catalog_id: validatedCatalogId !== undefined ? validatedCatalogId : existing.catalog_id,
      catalogId: validatedCatalogId !== undefined ? validatedCatalogId : (existing.catalogId ?? existing.catalog_id),
      reviewed_better_solution: isRevBetter,
      can_solve_independently: canInd,
      next_revision_at: nextRev,
      initialApproach: { ...existing.initialApproach, ...initial },
      improvedSolution: { ...existing.improvedSolution, ...improved, reviewed: isRevBetter },
      assessment: { ...existing.assessment, ...assessment, canSolveAgain: canInd, nextRevisionDate: nextRev },
    };

    memoryProblems.set(problemId, updated);
    memoryProblemTopics.set(problemId, new Set(topics));
    memoryMistakes.set(problemId, new Set(mistakes));

    const revs = Array.from(memoryRevisions.values()).filter(r => r.problemId === problemId);
    return res.json(formatProblem(updated, topics, mistakes, revs));
  }
});

// ------------------------------------------------------------------------------
// DELETE /api/problems/:id - Delete problem (Strictly isolated by user_id)
// ------------------------------------------------------------------------------
router.delete('/problems/:id', authenticateToken, async (req, res) => {
  const userId = req.user.id;
  const problemId = req.params.id;

  try {
    const { rowCount } = await pool.query(
      `DELETE FROM problems WHERE id = $1 AND user_id = $2`,
      [problemId, userId]
    );

    if (rowCount === 0) {
      return res.status(404).json({ error: 'NOT_FOUND', message: 'Problem not found or not authorized.' });
    }

    return res.json({ success: true, message: 'Problem deleted successfully.' });
  } catch (err) {
    const existing = memoryProblems.get(problemId);
    if (!existing || existing.userId !== userId) {
      return res.status(404).json({ error: 'NOT_FOUND', message: 'Problem not found or not authorized.' });
    }

    memoryProblems.delete(problemId);
    memoryProblemTopics.delete(problemId);
    memoryMistakes.delete(problemId);
    return res.json({ success: true, message: 'Problem deleted successfully.' });
  }
});

// ------------------------------------------------------------------------------
// User settings helper functions
// ------------------------------------------------------------------------------

/**
 * Helper to fetch a user's configured revision intervals
 */
export async function getUserIntervals(userId) {
  try {
    const { rows } = await pool.query(
      `SELECT interval_stage_1, interval_stage_2, interval_stage_3, interval_stage_4, interval_stage_5,
              periodic_interval, scheduler_version, daily_revision_minutes, daily_revision_goal,
              auto_add_tracker_to_revision, auto_graduate
       FROM user_settings WHERE user_id = $1`,
      [userId]
    );
    if (rows.length > 0) {
      const r = rows[0];
      return {
        intervals: [r.interval_stage_1, r.interval_stage_2, r.interval_stage_3, r.interval_stage_4, r.interval_stage_5],
        periodicInterval: r.periodic_interval,
        schedulerVersion: r.scheduler_version || 'classic',
        dailyRevisionMinutes: r.daily_revision_minutes ?? 30,
        dailyRevisionGoal: r.daily_revision_goal ?? 2,
        autoAddTrackerToRevision: r.auto_add_tracker_to_revision ?? true,
        autoGraduate: r.auto_graduate ?? true,
      };
    }
  } catch {}

  const mem = memoryUserSettings.get(userId);
  if (mem) {
    return {
      intervals: [
        mem.interval_stage_1 ?? 1,
        mem.interval_stage_2 ?? 3,
        mem.interval_stage_3 ?? 7,
        mem.interval_stage_4 ?? 14,
        mem.interval_stage_5 ?? 30,
      ],
      periodicInterval: mem.periodic_interval ?? 30,
      schedulerVersion: mem.scheduler_version || 'classic',
      dailyRevisionMinutes: mem.daily_revision_minutes ?? 30,
      dailyRevisionGoal: mem.daily_revision_goal ?? 2,
      autoAddTrackerToRevision: mem.auto_add_tracker_to_revision ?? true,
      autoGraduate: mem.auto_graduate ?? true,
    };
  }

  return {
    intervals: DEFAULT_INTERVALS,
    periodicInterval: DEFAULT_PERIODIC_INTERVAL,
    schedulerVersion: 'classic',
    dailyRevisionMinutes: 30,
    dailyRevisionGoal: 2,
    autoAddTrackerToRevision: true,
    autoGraduate: true,
  };
}

// ------------------------------------------------------------------------------
// GET /api/settings - Get user settings including revision intervals
// ------------------------------------------------------------------------------
router.get('/settings', authenticateToken, async (req, res) => {
  const userId = req.user.id;

  try {
    const { rows } = await pool.query(
      `SELECT * FROM user_settings WHERE user_id = $1`,
      [userId]
    );

    if (rows.length > 0) {
      const r = rows[0];
      const validTz = isValidTimezone(r.timezone) ? r.timezone : 'UTC';
      return res.json({
        intervals: [r.interval_stage_1, r.interval_stage_2, r.interval_stage_3, r.interval_stage_4, r.interval_stage_5],
        periodicInterval: r.periodic_interval,
        dailyProblemGoal: r.daily_problem_goal ?? 3,
        dailyRevisionGoal: r.daily_revision_goal ?? 2,
        dailyGoal: r.daily_problem_goal ?? 3,
        weeklyGoal: r.weekly_problem_goal ?? 15,
        timezone: validTz,
        timezoneSource: r.timezone_source || 'default',
        schedulerVersion: r.scheduler_version || 'classic',
        dailyRevisionMinutes: r.daily_revision_minutes ?? 30,
        autoAddTrackerToRevision: r.auto_add_tracker_to_revision ?? true,
        autoGraduate: r.auto_graduate ?? true,
      });
    }
  } catch {}

  const mem = memoryUserSettings.get(userId);
  if (mem) {
    const validTz = isValidTimezone(mem.timezone) ? mem.timezone : 'UTC';
    return res.json({
      intervals: [mem.interval_stage_1, mem.interval_stage_2, mem.interval_stage_3, mem.interval_stage_4, mem.interval_stage_5],
      periodicInterval: mem.periodic_interval,
      dailyProblemGoal: mem.daily_problem_goal ?? 3,
      dailyRevisionGoal: mem.daily_revision_goal ?? 2,
      dailyGoal: mem.daily_problem_goal ?? 3,
      weeklyGoal: mem.weekly_problem_goal ?? 15,
      timezone: validTz,
      timezoneSource: mem.timezone_source || 'default',
      schedulerVersion: mem.scheduler_version || 'classic',
      dailyRevisionMinutes: mem.daily_revision_minutes ?? 30,
      autoAddTrackerToRevision: mem.auto_add_tracker_to_revision ?? true,
      autoGraduate: mem.auto_graduate ?? true,
    });
  }

  return res.json({
    intervals: DEFAULT_INTERVALS,
    periodicInterval: DEFAULT_PERIODIC_INTERVAL,
    dailyProblemGoal: 3,
    dailyRevisionGoal: 2,
    dailyGoal: 3,
    weeklyGoal: 15,
    timezone: 'UTC',
    timezoneSource: 'default',
    schedulerVersion: 'classic',
    dailyRevisionMinutes: 30,
    autoAddTrackerToRevision: true,
    autoGraduate: true,
  });
});

// ------------------------------------------------------------------------------
// PUT /api/settings - Update user settings and revision intervals
// ------------------------------------------------------------------------------
router.put('/settings', authenticateToken, async (req, res) => {
  const userId = req.user.id;
  const {
    intervals,
    periodicInterval,
    dailyGoal,
    dailyProblemGoal,
    dailyRevisionGoal,
    weeklyGoal,
    timezone,
    schedulerVersion,
    dailyRevisionMinutes,
    autoAddTrackerToRevision,
    autoGraduate,
  } = req.body;

  const rawProbGoal = dailyProblemGoal != null ? dailyProblemGoal : dailyGoal;
  const rawRevGoal = dailyRevisionGoal;

  if (rawProbGoal !== undefined && (isNaN(rawProbGoal) || parseInt(rawProbGoal, 10) < 1 || parseInt(rawProbGoal, 10) > 50)) {
    return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Daily problem goal must be an integer between 1 and 50.' });
  }

  if (rawRevGoal !== undefined && (isNaN(rawRevGoal) || parseInt(rawRevGoal, 10) < 1 || parseInt(rawRevGoal, 10) > 50)) {
    return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Daily revision goal must be an integer between 1 and 50.' });
  }

  if (schedulerVersion !== undefined && !['classic', 'adaptive'].includes(schedulerVersion)) {
    return res.status(400).json({ error: 'VALIDATION_ERROR', message: "schedulerVersion must be 'classic' or 'adaptive'." });
  }

  if (dailyRevisionMinutes !== undefined && (isNaN(dailyRevisionMinutes) || parseInt(dailyRevisionMinutes, 10) < 5 || parseInt(dailyRevisionMinutes, 10) > 240)) {
    return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'dailyRevisionMinutes must be an integer between 5 and 240.' });
  }

  if (autoAddTrackerToRevision !== undefined && typeof autoAddTrackerToRevision !== 'boolean') {
    return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'autoAddTrackerToRevision must be a boolean.' });
  }

  if (autoGraduate !== undefined && typeof autoGraduate !== 'boolean') {
    return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'autoGraduate must be a boolean.' });
  }

  const st1 = intervals?.[0] ? Math.max(1, parseInt(intervals[0], 10)) : 1;
  const st2 = intervals?.[1] ? Math.max(1, parseInt(intervals[1], 10)) : 3;
  const st3 = intervals?.[2] ? Math.max(1, parseInt(intervals[2], 10)) : 7;
  const st4 = intervals?.[3] ? Math.max(1, parseInt(intervals[3], 10)) : 14;
  const st5 = intervals?.[4] ? Math.max(1, parseInt(intervals[4], 10)) : 30;
  const periodic = periodicInterval ? Math.max(1, parseInt(periodicInterval, 10)) : 30;
  const dailyProblems = rawProbGoal != null ? Math.max(1, Math.min(50, parseInt(rawProbGoal, 10))) : 3;
  const dailyRevisions = rawRevGoal != null ? Math.max(1, Math.min(50, parseInt(rawRevGoal, 10))) : 2;
  const weekly = weeklyGoal ? Math.max(1, Math.min(200, parseInt(weeklyGoal, 10))) : 15;
  const tz = typeof timezone === 'string' && isValidTimezone(timezone.trim()) ? timezone.trim() : 'UTC';
  const schedVer = schedulerVersion || 'classic';
  const revMins = dailyRevisionMinutes ? Math.max(5, Math.min(240, parseInt(dailyRevisionMinutes, 10))) : 30;
  const autoAddParam = autoAddTrackerToRevision !== undefined ? autoAddTrackerToRevision : null;
  const autoGradParam = autoGraduate !== undefined ? autoGraduate : null;

  let persistedAutoAdd = autoAddParam ?? true;
  let persistedAutoGrad = autoGradParam ?? true;

  try {
    const { rows: upserted } = await pool.query(
      `INSERT INTO user_settings (
        user_id, interval_stage_1, interval_stage_2, interval_stage_3, interval_stage_4, interval_stage_5, periodic_interval,
        daily_problem_goal, daily_revision_goal, weekly_problem_goal, timezone, timezone_source,
        scheduler_version, daily_revision_minutes, auto_add_tracker_to_revision, auto_graduate, updated_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 'user', $12, $13, COALESCE($14, true), COALESCE($15, true), CURRENT_TIMESTAMP)
      ON CONFLICT (user_id) DO UPDATE SET
        interval_stage_1 = EXCLUDED.interval_stage_1,
        interval_stage_2 = EXCLUDED.interval_stage_2,
        interval_stage_3 = EXCLUDED.interval_stage_3,
        interval_stage_4 = EXCLUDED.interval_stage_4,
        interval_stage_5 = EXCLUDED.interval_stage_5,
        periodic_interval = EXCLUDED.periodic_interval,
        daily_problem_goal = EXCLUDED.daily_problem_goal,
        daily_revision_goal = EXCLUDED.daily_revision_goal,
        weekly_problem_goal = EXCLUDED.weekly_problem_goal,
        timezone = EXCLUDED.timezone,
        timezone_source = 'user',
        scheduler_version = EXCLUDED.scheduler_version,
        daily_revision_minutes = EXCLUDED.daily_revision_minutes,
        auto_add_tracker_to_revision = COALESCE($14, user_settings.auto_add_tracker_to_revision),
        auto_graduate = COALESCE($15, user_settings.auto_graduate),
        updated_at = CURRENT_TIMESTAMP
      RETURNING auto_add_tracker_to_revision, auto_graduate`,
      [userId, st1, st2, st3, st4, st5, periodic, dailyProblems, dailyRevisions, weekly, tz, schedVer, revMins, autoAddParam, autoGradParam]
    );
    if (upserted.length > 0) {
      persistedAutoAdd = upserted[0].auto_add_tracker_to_revision ?? true;
      persistedAutoGrad = upserted[0].auto_graduate ?? true;
    }
  } catch (err) {
    const prevMem = memoryUserSettings.get(userId) || {};
    persistedAutoAdd = autoAddParam ?? prevMem.auto_add_tracker_to_revision ?? true;
    persistedAutoGrad = autoGradParam ?? prevMem.auto_graduate ?? true;
    memoryUserSettings.set(userId, {
      interval_stage_1: st1,
      interval_stage_2: st2,
      interval_stage_3: st3,
      interval_stage_4: st4,
      interval_stage_5: st5,
      periodic_interval: periodic,
      daily_problem_goal: dailyProblems,
      daily_revision_goal: dailyRevisions,
      weekly_problem_goal: weekly,
      timezone: tz,
      timezone_source: 'user',
      scheduler_version: schedVer,
      daily_revision_minutes: revMins,
      auto_add_tracker_to_revision: persistedAutoAdd,
      auto_graduate: persistedAutoGrad,
    });
  }

  return res.json({
    intervals: [st1, st2, st3, st4, st5],
    periodicInterval: periodic,
    dailyProblemGoal: dailyProblems,
    dailyRevisionGoal: dailyRevisions,
    dailyGoal: dailyProblems,
    weeklyGoal: weekly,
    timezone: tz,
    timezoneSource: 'user',
    schedulerVersion: schedVer,
    dailyRevisionMinutes: revMins,
    autoAddTrackerToRevision: persistedAutoAdd,
    autoGraduate: persistedAutoGrad,
  });
});

// ------------------------------------------------------------------------------
// PUT /api/settings/timezone-detect - Automatically detect client timezone
// ------------------------------------------------------------------------------
router.put('/settings/timezone-detect', authenticateToken, async (req, res) => {
  const userId = req.user.id;
  const { timezone } = req.body || {};

  if (!timezone || !isValidTimezone(timezone)) {
    return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Valid IANA timezone required.' });
  }

  const cleanTz = timezone.trim();

  try {
    // Check existing timezone_source
    const { rows } = await pool.query(
      'SELECT timezone_source FROM user_settings WHERE user_id = $1',
      [userId]
    );

    const currentSource = rows[0]?.timezone_source || 'default';
    if (currentSource !== 'default') {
      // Accepted only while source is 'default'
      return res.status(200).json({
        message: 'Timezone already configured; automatic detection skipped.',
        timezoneSource: currentSource,
      });
    }

    await pool.query(
      `INSERT INTO user_settings (user_id, timezone, timezone_source, updated_at)
       VALUES ($1, $2, 'detected', CURRENT_TIMESTAMP)
       ON CONFLICT (user_id) DO UPDATE SET
         timezone = EXCLUDED.timezone,
         timezone_source = 'detected',
         updated_at = CURRENT_TIMESTAMP
       WHERE user_settings.timezone_source = 'default'`,
      [userId, cleanTz]
    );

    return res.status(200).json({
      message: 'Timezone detected and updated successfully.',
      timezone: cleanTz,
      timezoneSource: 'detected',
    });
  } catch (err) {
    const mem = memoryUserSettings.get(userId) || {};
    if ((mem.timezone_source || 'default') === 'default') {
      mem.timezone = cleanTz;
      mem.timezone_source = 'detected';
      memoryUserSettings.set(userId, mem);
    }
    return res.status(200).json({
      message: 'Timezone detected and updated.',
      timezone: cleanTz,
      timezoneSource: mem.timezone_source || 'detected',
    });
  }
});

// ------------------------------------------------------------------------------
// POST /api/problems/:id/revisions - Record a revision attempt & schedule next
// ------------------------------------------------------------------------------
router.post('/problems/:id/revisions', authenticateToken, async (req, res) => {
  const userId = req.user.id;
  const problemId = req.params.id;
  const { date, result, notes, timeTaken, recallNote } = req.body;

  if (!result || typeof result !== 'string') {
    return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Revision outcome is required.' });
  }

  // Normalise outcome string
  let canonicalResult = result;
  if (result === 'Remembered') canonicalResult = 'Solved Independently';
  if (result === 'Partially Remembered') canonicalResult = 'Solved With Hint';
  if (result === 'Forgot') canonicalResult = 'Unable To Solve';

  const userConfig = await getUserIntervals(userId);
  const userToday = await getUserToday(userId);
  const attemptDate = date || userToday;

  try {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      // Verify problem belongs to user
      const probRes = await client.query(
        'SELECT id, difficulty, solving_status, confidence_level, next_revision_at, ease, lapse_count, revision_status FROM problems WHERE id = $1 AND user_id = $2 FOR UPDATE',
        [problemId, userId]
      );
      if (probRes.rows.length === 0) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: 'NOT_FOUND', message: 'Problem not found.' });
      }

      const p = probRes.rows[0];
      const curStage = p.confidence_level || 1;
      const curEase = p.ease != null ? parseFloat(p.ease) : 1.00;
      const curLapseCount = p.lapse_count != null ? parseInt(p.lapse_count, 10) : 0;

      // Fetch recent revision history for leech & elapsed calculations
      const histRes = await client.query(
        `SELECT result, scheduled_at, completed_at
         FROM revisions
         WHERE problem_id = $1 AND completed_at IS NOT NULL
         ORDER BY completed_at DESC, scheduled_at DESC
         LIMIT 6`,
        [problemId]
      );
      const recentOutcomes = histRes.rows.map((r) => r.result).reverse();

      let scheduledInterval = userConfig.intervals[0];
      if (curStage > 1 && curStage <= userConfig.intervals.length) {
        scheduledInterval = userConfig.intervals[curStage - 1];
      }

      let elapsedDays = undefined;
      if (p.next_revision_at) {
        const nextRevStr = typeof p.next_revision_at === 'string'
          ? p.next_revision_at.slice(0, 10)
          : p.next_revision_at.toISOString().slice(0, 10);
        const msDiff = new Date(`${attemptDate}T00:00:00Z`).getTime() - new Date(`${nextRevStr}T00:00:00Z`).getTime();
        const overdueDays = Math.round(msDiff / (24 * 60 * 60 * 1000));
        if (overdueDays > 0) {
          elapsedDays = scheduledInterval + overdueDays;
        }
      }

      // Fetch user's median time_taken for this difficulty
      let medianTime = undefined;
      const medRes = await client.query(
        `SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY time_taken_minutes) as median
         FROM problems
         WHERE user_id = $1 AND difficulty = $2 AND time_taken_minutes IS NOT NULL AND time_taken_minutes > 0`,
        [userId, p.difficulty]
      );
      if (medRes.rows.length > 0 && medRes.rows[0].median != null) {
        medianTime = parseFloat(medRes.rows[0].median);
      }

      // Fetch scheduled counts around attemptDate for load balancing
      const countsRes = await client.query(
        `SELECT to_char(next_revision_at, 'YYYY-MM-DD') as rev_date, COUNT(*) as cnt
         FROM problems
         WHERE user_id = $1 AND revision_status = 'active' AND next_revision_at IS NOT NULL
           AND next_revision_at BETWEEN $2::date - 5 AND $2::date + 35
         GROUP BY rev_date`,
        [userId, attemptDate]
      );
      const scheduledCounts = {};
      for (const row of countsRes.rows) {
        scheduledCounts[row.rev_date] = parseInt(row.cnt, 10);
      }

      let schedule;
      let newEase = curEase;
      let newLapse = curLapseCount;

      if (userConfig.schedulerVersion === 'adaptive') {
        schedule = calculateNextRevisionAdaptive({
          outcome: canonicalResult,
          currentStage: curStage,
          currentEase: curEase,
          timeTaken: timeTaken != null ? parseInt(timeTaken, 10) : undefined,
          medianTimeTaken: medianTime,
          scheduledInterval,
          elapsedDays,
          lapseCount: curLapseCount,
          recentOutcomes,
          configuredIntervals: userConfig.intervals,
          periodicInterval: userConfig.periodicInterval,
          baseDate: attemptDate,
          dailyGoal: userConfig.dailyRevisionGoal || 2,
          scheduledCounts,
        });
        newEase = schedule.ease;
        newLapse = schedule.lapseCount;
      } else {
        const classicSchedule = calculateNextRevision({
          outcome: canonicalResult,
          currentStage: curStage,
          configuredIntervals: userConfig.intervals,
          periodicInterval: userConfig.periodicInterval,
          baseDate: attemptDate,
        });
        schedule = {
          ...classicSchedule,
          reason: `Next review in ${classicSchedule.intervalDays} day${classicSchedule.intervalDays === 1 ? '' : 's'}: ${canonicalResult.toLowerCase()}, stage ${curStage} to ${classicSchedule.nextStage}`,
        };
      }

      // Insert revision entry (clock_timestamp preserves strict insert order within fast tests)
      const revRes = await client.query(
        `INSERT INTO revisions (problem_id, scheduled_at, completed_at, result, notes, next_revision_at, schedule_reason, recall_note)
         VALUES ($1, $2, clock_timestamp(), $3, $4, $5, $6, $7)
         RETURNING *`,
        [problemId, attemptDate, canonicalResult, notes || null, schedule.nextDate, schedule.reason, recallNote || null]
      );

      // Check auto-graduation (for both classic and adaptive) when userConfig.autoGraduate is enabled
      let graduated = false;
      let graduationReason = null;
      if (userConfig.autoGraduate !== false && canonicalResult === 'Solved Independently') {
        const threshold = getGraduateThreshold(p.difficulty);
        const { rows: latestRevs } = await client.query(
          `SELECT result
           FROM revisions
           WHERE problem_id = $1 AND completed_at IS NOT NULL
           ORDER BY completed_at DESC, scheduled_at DESC, id DESC
           LIMIT $2`,
          [problemId, threshold]
        );
        if (latestRevs.length >= threshold && latestRevs.every((r) => r.result === 'Solved Independently')) {
          graduated = true;
          graduationReason = `Mastered after ${threshold} independent reviews`;
        }
      }

      const finalNextRevisionDate = graduated ? null : schedule.nextDate;
      const finalRevisionStatus = graduated ? 'retired' : (p.revision_status || 'active');
      const finalRetiredReason = graduated ? 'graduated' : null;
      const finalReason = graduated ? graduationReason : schedule.reason;

      // Update problem confidence stage, next revision date, ease, lapse_count,
      // graduation status (if mastered), and replace solving_status only when currently 'Not Rated'
      const newStatusOnNotRated = canonicalResult;
      const canSolveOnNotRated = canonicalResult === 'Solved Independently';
      if (graduated) {
        await client.query(
          `UPDATE problems
           SET confidence_level = $1,
               next_revision_at = NULL,
               revision_status = 'retired',
               retired_reason = 'graduated',
               ease = $2,
               lapse_count = $3,
               solving_status = CASE WHEN solving_status = 'Not Rated' THEN $4 ELSE solving_status END,
               can_solve_independently = CASE WHEN solving_status = 'Not Rated' THEN $5 ELSE can_solve_independently END,
               updated_at = CURRENT_TIMESTAMP
           WHERE id = $6`,
          [schedule.nextStage, newEase, newLapse, newStatusOnNotRated, canSolveOnNotRated, problemId]
        );
      } else {
        await client.query(
          `UPDATE problems
           SET confidence_level = $1,
               next_revision_at = $2,
               ease = $3,
               lapse_count = $4,
               solving_status = CASE WHEN solving_status = 'Not Rated' THEN $5 ELSE solving_status END,
               can_solve_independently = CASE WHEN solving_status = 'Not Rated' THEN $6 ELSE can_solve_independently END,
               updated_at = CURRENT_TIMESTAMP
           WHERE id = $7`,
          [schedule.nextStage, schedule.nextDate, newEase, newLapse, newStatusOnNotRated, canSolveOnNotRated, problemId]
        );
      }

      await client.query('COMMIT');
      return res.status(201).json({
        success: true,
        graduated,
        reason: finalReason,
        revisionStatus: finalRevisionStatus,
        retiredReason: finalRetiredReason,
        revision: {
          id: revRes.rows[0].id,
          problemId,
          scheduledAt: attemptDate,
          date: toDateString(revRes.rows[0].scheduled_at),
          completedAt: revRes.rows[0].completed_at,
          result: canonicalResult,
          notes: notes || null,
          recallNote: revRes.rows[0].recall_note || null,
          nextRevisionDate: finalNextRevisionDate,
          reason: finalReason,
          scheduleReason: schedule.reason,
        },
        problem: {
          id: problemId,
          stage: schedule.nextStage,
          nextRevisionDate: finalNextRevisionDate,
          ease: newEase,
          lapseCount: newLapse,
          revisionStatus: finalRevisionStatus,
          retiredReason: finalRetiredReason,
          reason: finalReason,
        },
        nextRevisionDate: finalNextRevisionDate,
        stage: schedule.nextStage,
      });
    } catch (dbErr) {
      await client.query('ROLLBACK');
      throw dbErr;
    } finally {
      client.release();
    }
  } catch (err) {
    const existing = memoryProblems.get(problemId);
    if (!existing || existing.userId !== userId) {
      return res.status(404).json({ error: 'NOT_FOUND', message: 'Problem not found.' });
    }

    const curStage = existing.assessment?.confidenceRating || 1;
    const schedule = calculateNextRevision({
      outcome: canonicalResult,
      currentStage: curStage,
      configuredIntervals: userConfig.intervals,
      periodicInterval: userConfig.periodicInterval,
      baseDate: attemptDate,
    });

    const revId = `rev_${Date.now()}`;
    const revObj = {
      id: revId,
      problemId,
      date: attemptDate,
      result: canonicalResult,
      notes: notes || '',
    };
    memoryRevisions.set(revId, revObj);

    existing.next_revision_at = schedule.nextDate;
    if ((existing.solving_status || existing.status) === 'Not Rated') {
      existing.solving_status = canonicalResult;
      existing.status = canonicalResult;
      existing.can_solve_independently = canonicalResult === 'Solved Independently';
    }
    existing.assessment = {
      ...existing.assessment,
      confidenceRating: schedule.nextStage,
      nextRevisionDate: schedule.nextDate,
    };

    return res.status(201).json({
      success: true,
      revision: revObj,
      nextRevisionDate: schedule.nextDate,
      stage: schedule.nextStage,
    });
  }
});

// Helper for clean date formatting
function toDateString(d) {
  if (!d) return '';
  if (typeof d === 'string') return d.split('T')[0];
  return d.toISOString().split('T')[0];
}

// ------------------------------------------------------------------------------
// POST /api/problems/:id/reschedule - Manually reschedule next revision date
// ------------------------------------------------------------------------------
router.post('/problems/:id/reschedule', authenticateToken, async (req, res) => {
  const userId = req.user.id;
  const problemId = req.params.id;
  const { nextRevisionDate } = req.body;

  if (!nextRevisionDate || !/^\d{4}-\d{2}-\d{2}$/.test(nextRevisionDate)) {
    return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Valid date in YYYY-MM-DD format required.' });
  }

  try {
    const { rowCount } = await pool.query(
      `UPDATE problems SET next_revision_at = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2 AND user_id = $3`,
      [nextRevisionDate, problemId, userId]
    );

    if (rowCount === 0) {
      return res.status(404).json({ error: 'NOT_FOUND', message: 'Problem not found or unauthorized.' });
    }

    return res.json({ success: true, nextRevisionDate });
  } catch (err) {
    const existing = memoryProblems.get(problemId);
    if (!existing || existing.userId !== userId) {
      return res.status(404).json({ error: 'NOT_FOUND', message: 'Problem not found or unauthorized.' });
    }

    existing.next_revision_at = nextRevisionDate;
    existing.assessment = {
      ...existing.assessment,
      nextRevisionDate,
    };

    return res.json({ success: true, nextRevisionDate });
  }
});

// ------------------------------------------------------------------------------
// GET /api/analytics - Comprehensive analytics and dashboard metrics
// ------------------------------------------------------------------------------
router.get('/analytics', authenticateToken, async (req, res) => {
  const userId = req.user.id;
  const requestedTz = req.query.tz;

  try {
    // 1. Fetch user settings
    let userSettings = {};
    try {
      const { rows: setRows } = await pool.query(
        'SELECT * FROM user_settings WHERE user_id = $1',
        [userId]
      );
      if (setRows.length > 0) {
        userSettings = setRows[0];
      }
    } catch {}

    const timeZone = requestedTz || userSettings.timezone || 'UTC';

    // 2. Fetch problems with topics, mistakes, and revisions
    const { rows: problemRows } = await pool.query(
      `SELECT 
        p.id, p.title, p.platform, p.difficulty, p.solving_status, p.solved_at,
        p.reviewed_better_solution, p.confidence_level, p.can_solve_independently,
        p.next_revision_at, p.created_at,
        COALESCE((SELECT json_agg(t.name) FROM problem_topics pt JOIN topics t ON pt.topic_id = t.id WHERE pt.problem_id = p.id), '[]'::json) as topics,
        COALESCE((SELECT json_agg(pm.mistake_category) FROM problem_mistakes pm WHERE pm.problem_id = p.id), '[]'::json) as mistakes,
        COALESCE((SELECT json_agg(json_build_object('id', r.id, 'date', to_char(r.scheduled_at, 'YYYY-MM-DD'), 'completed_at', r.completed_at, 'result', r.result))
                  FROM revisions r WHERE r.problem_id = p.id), '[]'::json) as revisions
      FROM problems p
      WHERE p.user_id = $1`,
      [userId]
    );

    // 3. Fetch all completed revisions for this user's problems
    const { rows: revRows } = await pool.query(
      `SELECT r.id, r.problem_id, r.scheduled_at, COALESCE(r.scheduled_at, r.completed_at) as completed_at, r.result, r.notes
       FROM revisions r
       JOIN problems p ON r.problem_id = p.id
       WHERE p.user_id = $1 AND r.completed_at IS NOT NULL`,
      [userId]
    );

    const analytics = computeUserAnalytics({
      problems: problemRows,
      revisions: revRows,
      userSettings: {
        dailyProblemGoal: userSettings.daily_problem_goal,
        dailyRevisionGoal: userSettings.daily_revision_goal,
        dailyGoal: userSettings.daily_problem_goal,
        weeklyGoal: userSettings.weekly_problem_goal,
      },
      timeZone,
    });

    return res.json(analytics);
  } catch (err) {
    console.error('Analytics computation error:', err);
    return res.status(500).json({ error: 'SERVER_ERROR', message: err.message });
  }
});

// ------------------------------------------------------------------------------
// GET /api/widget/summary - Lightweight endpoint for Android Home-Screen Widget
// ------------------------------------------------------------------------------
router.get('/widget/summary', authenticateToken, async (req, res) => {
  const userId = req.user.id;
  const username = req.user.username;

  try {
    // 1. Fetch user settings for daily goal
    let dailyGoal = 3;
    try {
      const { rows: setRows } = await pool.query(
        'SELECT daily_problem_goal FROM user_settings WHERE user_id = $1',
        [userId]
      );
      if (setRows.length > 0 && setRows[0].daily_problem_goal) {
        dailyGoal = Number(setRows[0].daily_problem_goal);
      }
    } catch {}

    const userTz = await getUserTimezone(userId);
    const userToday = todayInTz(userTz);

    // 2. Query total, solved, difficulty counts, today's solved count, revisions due
    const { rows: probRows } = await pool.query(
      `SELECT
        COUNT(*)::int AS total_problems,
        COUNT(CASE WHEN solving_status NOT IN ('Unable To Solve', 'Unsolved') THEN 1 END)::int AS solved_count,
        COUNT(CASE WHEN difficulty = 'Easy' THEN 1 END)::int AS easy_count,
        COUNT(CASE WHEN difficulty = 'Medium' THEN 1 END)::int AS medium_count,
        COUNT(CASE WHEN difficulty = 'Hard' THEN 1 END)::int AS hard_count,
        COUNT(CASE WHEN solved_at = $2::date AND solving_status NOT IN ('Unable To Solve', 'Unsolved') THEN 1 END)::int AS today_solved,
        COUNT(CASE WHEN next_revision_at IS NOT NULL AND next_revision_at <= $2::date THEN 1 END)::int AS revisions_due
       FROM problems
       WHERE user_id = $1`,
      [userId, userToday]
    );

    const stats = probRows[0] || {};
    const totalProblems = stats.total_problems || 0;
    const solvedCount = stats.solved_count || 0;
    const remainingCount = Math.max(0, totalProblems - solvedCount);
    const todaySolved = stats.today_solved || 0;
    const revisionsDue = stats.revisions_due || 0;
    const dailyGoalProgress = Math.min(100, Math.round((todaySolved / Math.max(1, dailyGoal)) * 100));

    // 3. Simple streak calculation from problems & revisions
    let currentStreak = 0;
    try {
      const { rows: solveDates } = await pool.query(
        `SELECT DISTINCT solved_at::text AS active_date
         FROM problems
         WHERE user_id = $1 AND solving_status NOT IN ('Unable To Solve', 'Unsolved') AND solved_at IS NOT NULL
         UNION
         SELECT DISTINCT (r.completed_at AT TIME ZONE $2)::date::text AS active_date
         FROM revisions r
         JOIN problems p ON r.problem_id = p.id
         WHERE p.user_id = $1 AND r.completed_at IS NOT NULL
         ORDER BY active_date DESC`,
        [userId, userTz]
      );

      const activeDates = new Set(solveDates.map((r) => r.active_date));
      const todayStr = userToday;
      const yesterdayStr = addDays(todayStr, -1);

      let checkDateStr = activeDates.has(todayStr) ? todayStr : (activeDates.has(yesterdayStr) ? yesterdayStr : null);
      if (checkDateStr) {
        while (activeDates.has(checkDateStr)) {
          currentStreak++;
          checkDateStr = addDays(checkDateStr, -1);
        }
      }
    } catch {}

    res.set('Cache-Control', 'private, no-cache, no-store, must-revalidate');
    return res.status(200).json({
      username,
      totalProblems,
      solvedCount,
      remainingCount,
      todaySolved,
      dailyGoal,
      dailyGoalProgress,
      currentStreak,
      revisionsDue,
      difficultyCounts: {
        Easy: stats.easy_count || 0,
        Medium: stats.medium_count || 0,
        Hard: stats.hard_count || 0,
      },
      lastSyncedAt: new Date().toISOString(),
    });
  } catch (err) {
    console.error('Widget summary error:', err);
    // Memory fallback if DB is offline or table unconfigured
    const userProblems = Array.from(memoryProblems.values()).filter((p) => p.userId === userId);
    const solved = userProblems.filter(isSolvedProblem);
    const todayStr = await getUserToday(userId);
    const todaySolved = solved.filter((p) => {
      const d = p.solved_at || p.solvingDate;
      return d && String(d).startsWith(todayStr);
    }).length;
    const totalProblems = userProblems.length;
    const solvedCount = solved.length;

    res.set('Cache-Control', 'private, no-cache, no-store, must-revalidate');
    return res.status(200).json({
      username,
      totalProblems,
      solvedCount,
      remainingCount: Math.max(0, totalProblems - solvedCount),
      todaySolved,
      dailyGoal: 3,
      dailyGoalProgress: Math.min(100, Math.round((todaySolved / 3) * 100)),
      currentStreak: 0,
      revisionsDue: 0,
      difficultyCounts: {
        Easy: userProblems.filter((p) => p.difficulty === 'Easy').length,
        Medium: userProblems.filter((p) => p.difficulty === 'Medium').length,
        Hard: userProblems.filter((p) => p.difficulty === 'Hard').length,
      },
      lastSyncedAt: new Date().toISOString(),
    });
  }
});

// ------------------------------------------------------------------------------
// POST /api/problems/auto-link - Auto-link unlinked problems for the current user
// ------------------------------------------------------------------------------
router.post('/problems/auto-link', authenticateToken, async (req, res) => {
  try {
    const results = await autoLinkProblemsForUser(req.user.id, pool);
    return res.json({
      success: true,
      ...results,
    });
  } catch (err) {
    console.error('Auto-link error:', err);
    return res.status(500).json({ error: 'AUTO_LINK_ERROR', message: err.message });
  }
});

// ------------------------------------------------------------------------------
// PUT /api/problems/:id/link - Manually link problem to a catalog problem
// ------------------------------------------------------------------------------
router.put('/problems/:id/link', authenticateToken, async (req, res) => {
  const userId = req.user.id;
  const problemId = req.params.id;
  const { catalogId } = req.body;

  if (catalogId == null || !Number.isInteger(Number(catalogId)) || Number(catalogId) <= 0) {
    return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Valid catalogId is required.' });
  }

  const catId = Number(catalogId);

  try {
    // Check if catalog problem exists
    const catRes = await pool.query('SELECT id, title FROM catalog_problems WHERE id = $1', [catId]);
    if (catRes.rows.length === 0) {
      return res.status(400).json({ error: 'INVALID_CATALOG_ID', message: 'Catalog problem does not exist.' });
    }

    // Check if user owns problem
    const probRes = await pool.query('SELECT id, catalog_id FROM problems WHERE id = $1 AND user_id = $2', [problemId, userId]);
    if (probRes.rows.length === 0) {
      return res.status(404).json({ error: 'NOT_FOUND', message: 'Problem not found.' });
    }

    // Check if user already has another problem linked to this catalog problem
    const dupRes = await pool.query(
      'SELECT id, title FROM problems WHERE user_id = $1 AND catalog_id = $2 AND id != $3',
      [userId, catId, problemId]
    );
    if (dupRes.rows.length > 0) {
      return res.status(409).json({
        error: 'DUPLICATE_PROBLEM',
        message: 'You already have another problem linked to this catalog problem.',
        existingProblemId: dupRes.rows[0].id,
      });
    }

    await pool.query('UPDATE problems SET catalog_id = $1 WHERE id = $2 AND user_id = $3', [catId, problemId, userId]);

    return res.json({
      success: true,
      message: 'Problem linked successfully.',
      problemId,
      catalogId: catId,
    });
  } catch (err) {
    console.error('Link problem error:', err);
    if (err.code === '23505') {
      return res.status(409).json({
        error: 'DUPLICATE_PROBLEM',
        message: 'You already have another problem linked to this catalog problem.',
      });
    }
    return res.status(500).json({ error: 'SERVER_ERROR', message: err.message });
  }
});

// ------------------------------------------------------------------------------
// GET /api/revisions/plan - Time-budgeted daily revision plan
// ------------------------------------------------------------------------------
router.get('/revisions/plan', authenticateToken, async (req, res) => {
  const userId = req.user.id;

  try {
    const userToday = await getUserToday(userId);
    const userConfig = await getUserIntervals(userId);
    const budgetMinutes = userConfig.dailyRevisionMinutes || 30;

    // Fetch user's medians per difficulty (fallback defaults 10, 20, 35)
    const { rows: medRows } = await pool.query(
      `SELECT difficulty, percentile_cont(0.5) WITHIN GROUP (ORDER BY time_taken_minutes) as median
       FROM problems
       WHERE user_id = $1 AND time_taken_minutes IS NOT NULL AND time_taken_minutes > 0
       GROUP BY difficulty`,
      [userId]
    );

    const medians = {
      Easy: 10,
      Medium: 20,
      Hard: 35,
    };
    for (const r of medRows) {
      if (r.median != null && !isNaN(parseFloat(r.median))) {
        medians[r.difficulty] = Math.round(parseFloat(r.median));
      }
    }

    // Fetch all active due problems for today (next_revision_at <= userToday, revision_status = 'active')
    const { rows: dueProblems } = await pool.query(
      `SELECT p.id, p.title, p.platform, p.difficulty, p.solving_status as status, p.confidence_level as stage,
              to_char(p.next_revision_at, 'YYYY-MM-DD') as next_revision_at,
              p.problem_url, p.catalog_id, p.ease, p.lapse_count,
              trk.name as source_tracker_name,
              (
                SELECT json_agg(r.result ORDER BY r.completed_at DESC, r.scheduled_at DESC)
                FROM (
                  SELECT result, completed_at, scheduled_at
                  FROM revisions
                  WHERE problem_id = p.id AND completed_at IS NOT NULL
                  ORDER BY completed_at DESC, scheduled_at DESC
                  LIMIT 6
                ) r
              ) as recent_results,
              (
                SELECT r.schedule_reason
                FROM revisions r
                WHERE r.problem_id = p.id AND r.completed_at IS NOT NULL
                ORDER BY r.completed_at DESC, r.scheduled_at DESC
                LIMIT 1
              ) as last_reason
       FROM problems p
       LEFT JOIN trackers trk ON p.source_tracker_id = trk.id
       WHERE p.user_id = $1
         AND p.revision_status = 'active'
         AND p.next_revision_at IS NOT NULL
         AND p.next_revision_at <= $2::date
       ORDER BY p.next_revision_at ASC, p.confidence_level ASC, p.id ASC`,
      [userId, userToday]
    );

    // Score and rank each problem by:
    // priority = 2 * days_overdue + (6 - stage) + (3 if leech else 0) + diff_weight (Easy 0, Medium 1, Hard 2)
    const diffWeights = { Easy: 0, Medium: 1, Hard: 2 };
    const ranked = dueProblems.map((p) => {
      const stage = p.stage != null ? Math.max(1, parseInt(p.stage, 10)) : 1;
      const daysOverdue = Math.max(0, Math.round(
        (new Date(`${userToday}T00:00:00Z`).getTime() - new Date(`${p.next_revision_at}T00:00:00Z`).getTime()) /
        (24 * 60 * 60 * 1000)
      ));

      // Leech check: 3 or more lapses in recent 6 attempts
      const recent = Array.isArray(p.recent_results) ? p.recent_results : [];
      const lapsesInRecent = recent.filter((o) => o === 'Reviewed The Solution' || o === 'Unable To Solve').length;
      const isLeech = lapsesInRecent >= 3 || (p.lapse_count >= 3 && recent.length === 0);

      const diffWeight = diffWeights[p.difficulty] ?? 1;
      const priority = (2 * daysOverdue) + (6 - stage) + (isLeech ? 3 : 0) + diffWeight;
      const estimatedMinutes = medians[p.difficulty] || 20;

      return {
        id: p.id,
        title: p.title,
        platform: p.platform,
        difficulty: p.difficulty,
        status: p.status,
        stage,
        nextRevisionAt: p.next_revision_at,
        daysOverdue,
        isLeech,
        priority,
        estimatedMinutes,
        problemUrl: p.problem_url,
        catalogId: p.catalog_id,
        sourceTrackerName: p.source_tracker_name || null,
        ease: p.ease != null ? parseFloat(p.ease) : 1.00,
        lapseCount: p.lapse_count || 0,
        lastReason: p.last_reason || null,
      };
    });

    // Sort descending by priority (higher priority first)
    ranked.sort((a, b) => b.priority - a.priority || a.daysOverdue - b.daysOverdue || a.stage - b.stage);

    // Fit into daily_revision_minutes budget
    const planned = [];
    const later = [];
    let currentMinutes = 0;

    for (const item of ranked) {
      if (currentMinutes + item.estimatedMinutes <= budgetMinutes || planned.length === 0) {
        planned.push(item);
        currentMinutes += item.estimatedMinutes;
      } else {
        later.push(item);
      }
    }

    return res.json({
      today: userToday,
      budgetMinutes,
      totalMinutes: currentMinutes,
      plannedCount: planned.length,
      laterCount: later.length,
      totalDue: ranked.length,
      planned,
      later,
    });
  } catch (err) {
    console.error('Error computing revision plan:', err);
    return res.status(500).json({ error: 'SERVER_ERROR', message: err.message });
  }
});

// ------------------------------------------------------------------------------
// POST /api/problems/:id/retire - Retire a problem (opted_out)
// ------------------------------------------------------------------------------
router.post('/problems/:id/retire', authenticateToken, async (req, res) => {
  const userId = req.user.id;
  const problemId = req.params.id;
  const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!uuidRegex.test(problemId)) {
    return res.status(404).json({ error: 'NOT_FOUND', message: 'Problem not found.' });
  }

  try {
    const { rowCount } = await pool.query(
      `UPDATE problems
       SET revision_status = 'retired',
           retired_reason = 'opted_out',
           next_revision_at = NULL,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $1 AND user_id = $2`,
      [problemId, userId]
    );

    if (rowCount === 0) {
      return res.status(404).json({ error: 'NOT_FOUND', message: 'Problem not found.' });
    }

    return res.json({
      success: true,
      revisionStatus: 'retired',
      retiredReason: 'opted_out',
      nextRevisionDate: null,
      message: 'Problem retired from revision schedule.',
    });
  } catch (err) {
    console.error('Retire problem error:', err);
    return res.status(500).json({ error: 'SERVER_ERROR', message: err.message });
  }
});

// ------------------------------------------------------------------------------
// POST /api/problems/:id/resume (and legacy alias /unretire) - Resume revisions
// ------------------------------------------------------------------------------
async function handleResumeProblem(req, res) {
  const userId = req.user.id;
  const problemId = req.params.id;
  const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!uuidRegex.test(problemId)) {
    return res.status(404).json({ error: 'NOT_FOUND', message: 'Problem not found.' });
  }

  try {
    const { rows } = await pool.query(
      `SELECT id, confidence_level FROM problems WHERE id = $1 AND user_id = $2`,
      [problemId, userId]
    );

    if (rows.length === 0) {
      return res.status(404).json({ error: 'NOT_FOUND', message: 'Problem not found.' });
    }

    const stage = Math.max(1, parseInt(rows[0].confidence_level, 10) || 1);
    const userToday = await getUserToday(userId);
    const userIntervals = await getUserIntervals(userId);
    const intervalDays = intervalForStage(stage, userIntervals);
    const nextRevisionDate = addDays(userToday, intervalDays);

    await pool.query(
      `UPDATE problems
       SET revision_status = 'active',
           retired_reason = NULL,
           next_revision_at = $1,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $2 AND user_id = $3`,
      [nextRevisionDate, problemId, userId]
    );

    return res.json({
      success: true,
      revisionStatus: 'active',
      retiredReason: null,
      stage,
      nextRevisionDate,
      message: 'Problem restored to active revision schedule.',
    });
  } catch (err) {
    console.error('Resume problem error:', err);
    return res.status(500).json({ error: 'SERVER_ERROR', message: err.message });
  }
}

router.post('/problems/:id/resume', authenticateToken, handleResumeProblem);
router.post('/problems/:id/unretire', authenticateToken, handleResumeProblem);

// ------------------------------------------------------------------------------
// POST /api/problems/:id/snooze - Snooze a problem's revision by preset option
// ------------------------------------------------------------------------------
router.post('/problems/:id/snooze', authenticateToken, async (req, res) => {
  const userId = req.user.id;
  const problemId = req.params.id;
  const { option } = req.body; // 'tomorrow' | '3_days' | 'next_week'

  const daysMap = {
    tomorrow: 1,
    '3_days': 3,
    next_week: 7,
  };

  const daysToAdd = daysMap[option];
  if (!daysToAdd) {
    return res.status(400).json({
      error: 'VALIDATION_ERROR',
      message: 'Invalid snooze option. Must be tomorrow, 3_days, or next_week.',
    });
  }

  try {
    const userToday = await getUserToday(userId);
    const nextRevisionDate = addDays(userToday, daysToAdd);

    const { rowCount } = await pool.query(
      `UPDATE problems
       SET next_revision_at = $1, updated_at = CURRENT_TIMESTAMP
       WHERE id = $2 AND user_id = $3`,
      [nextRevisionDate, problemId, userId]
    );

    if (rowCount === 0) {
      return res.status(404).json({ error: 'NOT_FOUND', message: 'Problem not found or unauthorized.' });
    }

    return res.json({
      success: true,
      nextRevisionDate,
      message: `Problem snoozed until ${nextRevisionDate}.`,
    });
  } catch (err) {
    console.error('Snooze problem error:', err);
    return res.status(500).json({ error: 'SERVER_ERROR', message: err.message });
  }
});

// ------------------------------------------------------------------------------
// POST /api/revisions/rebalance - Preview or apply rebalancing overdue problems
// ------------------------------------------------------------------------------
router.post('/revisions/rebalance', authenticateToken, async (req, res) => {
  const userId = req.user.id;
  const { apply } = req.body || {}; // boolean: false = preview only, true = apply changes

  try {
    const userToday = await getUserToday(userId);
    const userConfig = await getUserIntervals(userId);
    const dailyGoal = userConfig.dailyRevisionGoal || 3;

    // 1. Fetch overdue problems for user
    const { rows: overdueProblems } = await pool.query(
      `SELECT id, title, difficulty, confidence_level as stage,
              to_char(next_revision_at, 'YYYY-MM-DD') as next_revision_at,
              ease, lapse_count
       FROM problems
       WHERE user_id = $1
         AND revision_status = 'active'
         AND next_revision_at IS NOT NULL
         AND next_revision_at < $2::date
       ORDER BY next_revision_at ASC, confidence_level ASC, id ASC`,
      [userId, userToday]
    );

    if (overdueProblems.length === 0) {
      return res.json({
        totalOverdue: 0,
        schedule: [],
        applied: Boolean(apply),
        message: 'No overdue problems to rebalance.',
      });
    }

    // 2. Fetch existing scheduled loads for the upcoming 60 days
    const { rows: loadRows } = await pool.query(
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
    for (const r of loadRows) {
      dayLoad[r.rev_date] = r.cnt;
    }

    // 3. Greedily spread overdue items starting from tomorrow (addDays(userToday, 1))
    // ensuring no day exceeds dailyGoal unless all subsequent slots are also filled
    const assignments = [];
    let currentDayOffset = 1;

    for (const prob of overdueProblems) {
      // Find the first day starting from currentDayOffset with count < dailyGoal
      let targetDate = addDays(userToday, currentDayOffset);
      while ((dayLoad[targetDate] || 0) >= dailyGoal) {
        currentDayOffset++;
        targetDate = addDays(userToday, currentDayOffset);
      }

      // Assign problem to targetDate
      dayLoad[targetDate] = (dayLoad[targetDate] || 0) + 1;
      assignments.push({
        problemId: prob.id,
        title: prob.title,
        difficulty: prob.difficulty,
        previousDate: prob.next_revision_at,
        newDate: targetDate,
      });
    }

    // 4. If apply === true, execute updates in a single transaction
    if (apply) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        for (const item of assignments) {
          await client.query(
            `UPDATE problems
             SET next_revision_at = $1, updated_at = CURRENT_TIMESTAMP
             WHERE id = $2 AND user_id = $3`,
            [item.newDate, item.problemId, userId]
          );
        }
        await client.query('COMMIT');
      } catch (dbErr) {
        await client.query('ROLLBACK');
        throw dbErr;
      } finally {
        client.release();
      }
    }

    // Group assignments by date for clean client preview
    const groupedByDate = {};
    for (const a of assignments) {
      if (!groupedByDate[a.newDate]) {
        groupedByDate[a.newDate] = [];
      }
      groupedByDate[a.newDate].push(a);
    }

    const schedule = Object.keys(groupedByDate).sort().map((date) => ({
      date,
      count: groupedByDate[date].length,
      problems: groupedByDate[date],
    }));

    return res.json({
      totalOverdue: overdueProblems.length,
      dailyGoal,
      applied: Boolean(apply),
      schedule,
      assignments,
      message: apply
        ? `Successfully rebalanced ${overdueProblems.length} overdue problem(s) across future days.`
        : `Previewed rebalancing ${overdueProblems.length} overdue problem(s).`,
    });
  } catch (err) {
    console.error('Rebalance revisions error:', err);
    return res.status(500).json({ error: 'SERVER_ERROR', message: err.message });
  }
});

// ------------------------------------------------------------------------------
// GET /api/revisions/insights - Weak topics (last 60 days) and revision streak
// ------------------------------------------------------------------------------
router.get('/revisions/insights', authenticateToken, async (req, res) => {
  const userId = req.user.id;

  try {
    const userToday = await getUserToday(userId);
    const userTz = await getUserTimezone(userId);

    // 1. Weak topics by catalog tag over the last 60 days
    // Criteria: share of reviews ending in hint, solution, or unable, with 5 or more total attempts
    const sixtyDaysAgo = addDays(userToday, -60);

    const { rows: topicRows } = await pool.query(
      `SELECT t.name as topic_name,
              COUNT(r.id)::int as total_attempts,
              COUNT(CASE WHEN r.result IN ('Solved With Hint', 'Reviewed The Solution', 'Unable To Solve') THEN 1 END)::int as weak_attempts
       FROM revisions r
       JOIN problems p ON r.problem_id = p.id
       JOIN problem_topics pt ON pt.problem_id = p.id
       JOIN topics t ON pt.topic_id = t.id
       WHERE p.user_id = $1
         AND r.completed_at IS NOT NULL
         AND to_char(r.completed_at, 'YYYY-MM-DD') >= $2
       GROUP BY t.name
       HAVING COUNT(r.id) >= 5
       ORDER BY (COUNT(CASE WHEN r.result IN ('Solved With Hint', 'Reviewed The Solution', 'Unable To Solve') THEN 1 END)::float / COUNT(r.id)::float) DESC,
                COUNT(r.id) DESC`,
      [userId, sixtyDaysAgo]
    );

    const weakTopics = topicRows.map((tr) => {
      const weakRate = tr.total_attempts > 0
        ? Math.round((tr.weak_attempts / tr.total_attempts) * 100)
        : 0;
      return {
        topic: tr.topic_name,
        totalAttempts: tr.total_attempts,
        weakAttempts: tr.weak_attempts,
        weakRate,
      };
    });

    // 2. Revision streak calculation
    // Days with at least 1 completed revision in user timezone
    const { rows: revRows } = await pool.query(
      `SELECT to_char(r.completed_at, 'YYYY-MM-DD') as comp_date
       FROM revisions r
       JOIN problems p ON r.problem_id = p.id
       WHERE p.user_id = $1 AND r.completed_at IS NOT NULL
       ORDER BY r.completed_at DESC`,
      [userId]
    );

    const activeRevDates = new Set();
    for (const r of revRows) {
      if (r.comp_date) {
        activeRevDates.add(r.comp_date);
      }
    }

    const yesterdayStr = addDays(userToday, -1);
    let checkDate = userToday;

    if (!activeRevDates.has(userToday)) {
      if (activeRevDates.has(yesterdayStr)) {
        checkDate = yesterdayStr;
      } else {
        checkDate = null;
      }
    }

    let revisionStreak = 0;
    while (checkDate && activeRevDates.has(checkDate)) {
      revisionStreak++;
      checkDate = addDays(checkDate, -1);
    }

    // 3. Next upcoming review date (for "Nothing due, next review in X days" state)
    const { rows: nextUpRows } = await pool.query(
      `SELECT to_char(next_revision_at, 'YYYY-MM-DD') as next_date
       FROM problems
       WHERE user_id = $1
         AND revision_status = 'active'
         AND next_revision_at IS NOT NULL
         AND next_revision_at > $2::date
       ORDER BY next_revision_at ASC
       LIMIT 1`,
      [userId, userToday]
    );

    let nextReviewDate = null;
    let daysUntilNextReview = null;
    if (nextUpRows.length > 0) {
      nextReviewDate = nextUpRows[0].next_date;
      const msDiff = new Date(`${nextReviewDate}T00:00:00Z`).getTime() - new Date(`${userToday}T00:00:00Z`).getTime();
      daysUntilNextReview = Math.round(msDiff / (24 * 60 * 60 * 1000));
    }

    return res.json({
      today: userToday,
      timezone: userTz,
      weakTopics,
      revisionStreak,
      nextReviewDate,
      daysUntilNextReview,
    });
  } catch (err) {
    console.error('Revision insights error:', err);
    return res.status(500).json({ error: 'SERVER_ERROR', message: err.message });
  }
});

// ------------------------------------------------------------------------------
// GET /api/revisions/forecast - 14-day upcoming review forecast chart
// ------------------------------------------------------------------------------
router.get('/revisions/forecast', authenticateToken, async (req, res) => {
  const userId = req.user.id;

  try {
    const userToday = await getUserToday(userId);
    const forecastDays = 14;
    const endDate = addDays(userToday, forecastDays);

    const { rows } = await pool.query(
      `SELECT to_char(next_revision_at, 'YYYY-MM-DD') as rev_date,
              difficulty,
              COUNT(*)::int as count
       FROM problems
       WHERE user_id = $1
         AND revision_status = 'active'
         AND next_revision_at IS NOT NULL
         AND next_revision_at BETWEEN $2::date AND $3::date
       GROUP BY rev_date, difficulty
       ORDER BY rev_date ASC`,
      [userId, userToday, endDate]
    );

    const countMap = {};
    for (const r of rows) {
      if (!countMap[r.rev_date]) {
        countMap[r.rev_date] = { Easy: 0, Medium: 0, Hard: 0, total: 0 };
      }
      countMap[r.rev_date][r.difficulty] = (countMap[r.rev_date][r.difficulty] || 0) + r.count;
      countMap[r.rev_date].total += r.count;
    }

    const forecast = [];
    for (let i = 0; i <= forecastDays; i++) {
      const curDate = addDays(userToday, i);
      const data = countMap[curDate] || { Easy: 0, Medium: 0, Hard: 0, total: 0 };
      forecast.push({
        date: curDate,
        dayOffset: i,
        isToday: i === 0,
        easy: data.Easy || 0,
        medium: data.Medium || 0,
        hard: data.Hard || 0,
        total: data.total || 0,
      });
    }

    return res.json({
      today: userToday,
      forecastDays,
      forecast,
    });
  } catch (err) {
    console.error('Revision forecast error:', err);
    return res.status(500).json({ error: 'SERVER_ERROR', message: err.message });
  }
});

export default router;
