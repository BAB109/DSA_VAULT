import express from 'express';
import crypto from 'crypto';
import rateLimit from 'express-rate-limit';
import { pool } from '../../db/pool.js';
import { authenticateToken } from '../middleware/auth.js';
import { isValidCalendarDate } from '../utils/dates.js';
import {
  runDailyNotifications,
  getUserNotificationPrefs,
  upsertUserNotificationPrefs,
  validateTimeHHMM,
} from '../services/notifications.js';
import { isValidDiscordUserId } from '../services/discord.js';

const router = express.Router();

function isValidUUID(id) {
  return typeof id === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
}

/**
 * Constant-time CRON_SECRET verification using SHA-256 digests so lengths never leak.
 */
function verifyCronSecret(req) {
  const expected = process.env.CRON_SECRET;
  const provided = req.get('x-cron-secret');
  if (!expected || typeof expected !== 'string' || !provided || typeof provided !== 'string') {
    return false;
  }
  const expectedDigest = crypto.createHash('sha256').update(expected, 'utf8').digest();
  const providedDigest = crypto.createHash('sha256').update(provided, 'utf8').digest();
  return crypto.timingSafeEqual(expectedDigest, providedDigest);
}

const cronRunLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: 'TOO_MANY_REQUESTS',
    message: 'Too many notification cron trigger requests.',
  },
});

// ------------------------------------------------------------------------------
// POST /api/internal/notify/run - Cron trigger (no JWT, X-Cron-Secret required)
// ------------------------------------------------------------------------------
router.post('/internal/notify/run', cronRunLimiter, async (req, res) => {
  if (!verifyCronSecret(req)) {
    return res.status(404).json({ error: 'NOT_FOUND', message: 'Not found.' });
  }

  try {
    const isProduction = process.env.NODE_ENV === 'production';
    const nowArg = !isProduction && req.body?.now ? new Date(req.body.now) : new Date();
    const effectiveNow = Number.isNaN(nowArg.getTime()) ? new Date() : nowArg;

    const counts = await runDailyNotifications({ now: effectiveNow });
    return res.json({
      ok: counts.ok,
      usersChecked: counts.usersChecked,
      morningSent: counts.morningSent,
      eveningSent: counts.eveningSent,
      skipped: counts.skipped,
      errors: counts.errors,
      discordSent: counts.discordSent ?? 0,
      discordSkipped: counts.discordSkipped ?? 0,
      discordErrors: counts.discordErrors ?? 0,
    });
  } catch (err) {
    return res.status(500).json({ error: 'SERVER_ERROR', message: 'Notification run failed.' });
  }
});

// ------------------------------------------------------------------------------
// GET /api/notifications - Member notifications list (paginated by cursor)
// ------------------------------------------------------------------------------
router.get('/notifications', authenticateToken, async (req, res) => {
  const userId = req.user.id;
  const rawLimit = parseInt(req.query.limit, 10);
  const limit = Number.isNaN(rawLimit) ? 20 : Math.min(100, Math.max(1, rawLimit));
  const before = req.query.before;

  try {
    let whereExtra = '';
    const params = [userId];

    if (before && typeof before === 'string' && before.trim()) {
      const trimmed = before.trim();
      if (isValidUUID(trimmed)) {
        const refRes = await pool.query(
          'SELECT created_at, id FROM notifications WHERE id = $1 AND user_id = $2',
          [trimmed, userId]
        );
        if (refRes.rows.length > 0) {
          params.push(refRes.rows[0].created_at, refRes.rows[0].id);
          whereExtra = ` AND (created_at, id) < ($${params.length - 1}, $${params.length})`;
        } else {
          return res.json({ notifications: [], unreadCount: 0, hasMore: false, nextBefore: null });
        }
      } else {
        const parsedTs = new Date(trimmed);
        if (Number.isNaN(parsedTs.getTime())) {
          return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Invalid before cursor.' });
        }
        params.push(parsedTs.toISOString());
        whereExtra = ` AND created_at < $${params.length}::timestamptz`;
      }
    }

    params.push(limit + 1);
    const { rows } = await pool.query(
      `SELECT id, user_id, tracker_id, kind, title, body, link, created_at, read_at
       FROM notifications
       WHERE user_id = $1${whereExtra}
       ORDER BY created_at DESC, id DESC
       LIMIT $${params.length}`,
      params
    );

    const hasMore = rows.length > limit;
    const sliced = hasMore ? rows.slice(0, limit) : rows;
    const nextBefore = hasMore && sliced.length > 0 ? sliced[sliced.length - 1].id : null;

    const { rows: unreadRows } = await pool.query(
      'SELECT COUNT(*)::int AS cnt FROM notifications WHERE user_id = $1 AND read_at IS NULL',
      [userId]
    );

    return res.json({
      notifications: sliced.map((r) => ({
        id: r.id,
        trackerId: r.tracker_id,
        kind: r.kind,
        title: r.title,
        body: r.body,
        link: r.link,
        createdAt: r.created_at,
        readAt: r.read_at,
        isRead: Boolean(r.read_at),
      })),
      unreadCount: unreadRows[0]?.cnt || 0,
      hasMore,
      nextBefore,
    });
  } catch (err) {
    return res.status(500).json({ error: 'SERVER_ERROR', message: err.message });
  }
});

// ------------------------------------------------------------------------------
// GET /api/notifications/unread-count
// ------------------------------------------------------------------------------
router.get('/notifications/unread-count', authenticateToken, async (req, res) => {
  try {
    const { rows } = await pool.query(
      'SELECT COUNT(*)::int AS cnt FROM notifications WHERE user_id = $1 AND read_at IS NULL',
      [req.user.id]
    );
    return res.json({ unreadCount: rows[0]?.cnt || 0 });
  } catch (err) {
    return res.status(500).json({ error: 'SERVER_ERROR', message: err.message });
  }
});

// ------------------------------------------------------------------------------
// POST /api/notifications/:id/read - Own rows only (404 otherwise)
// ------------------------------------------------------------------------------
router.post('/notifications/:id/read', authenticateToken, async (req, res) => {
  const notifId = req.params.id;
  if (!isValidUUID(notifId)) {
    return res.status(404).json({ error: 'NOT_FOUND', message: 'Notification not found.' });
  }

  try {
    const { rows } = await pool.query(
      `UPDATE notifications
       SET read_at = COALESCE(read_at, CURRENT_TIMESTAMP)
       WHERE id = $1 AND user_id = $2
       RETURNING id, read_at`,
      [notifId, req.user.id]
    );
    if (rows.length === 0) {
      return res.status(404).json({ error: 'NOT_FOUND', message: 'Notification not found.' });
    }
    return res.json({ success: true, id: rows[0].id, readAt: rows[0].read_at });
  } catch (err) {
    return res.status(500).json({ error: 'SERVER_ERROR', message: err.message });
  }
});

// ------------------------------------------------------------------------------
// POST /api/notifications/read-all
// ------------------------------------------------------------------------------
router.post('/notifications/read-all', authenticateToken, async (req, res) => {
  try {
    const { rowCount } = await pool.query(
      `UPDATE notifications
       SET read_at = CURRENT_TIMESTAMP
       WHERE user_id = $1 AND read_at IS NULL`,
      [req.user.id]
    );
    return res.json({ success: true, updatedCount: rowCount });
  } catch (err) {
    return res.status(500).json({ error: 'SERVER_ERROR', message: err.message });
  }
});

// ------------------------------------------------------------------------------
// GET /api/notification-prefs - Lazy defaults applied when no row exists
// ------------------------------------------------------------------------------
router.get('/notification-prefs', authenticateToken, async (req, res) => {
  try {
    const prefs = await getUserNotificationPrefs(req.user.id);
    return res.json(prefs);
  } catch (err) {
    return res.status(500).json({ error: 'SERVER_ERROR', message: err.message });
  }
});

// ------------------------------------------------------------------------------
// PUT /api/notification-prefs - Validate HH:MM and muteUntil
// ------------------------------------------------------------------------------
router.put('/notification-prefs', authenticateToken, async (req, res) => {
  const {
    inApp,
    morningEnabled,
    morningTime,
    eveningEnabled,
    eveningTime,
    includeRevisions,
    muteUntil,
  } = req.body || {};

  for (const [key, val] of [
    ['inApp', inApp],
    ['morningEnabled', morningEnabled],
    ['eveningEnabled', eveningEnabled],
    ['includeRevisions', includeRevisions],
  ]) {
    if (val !== undefined && typeof val !== 'boolean') {
      return res.status(400).json({ error: 'VALIDATION_ERROR', message: `${key} must be a boolean.` });
    }
  }

  if (morningTime !== undefined && !validateTimeHHMM(morningTime)) {
    return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'morningTime must be a valid HH:MM (24-hour) string.' });
  }

  if (eveningTime !== undefined && !validateTimeHHMM(eveningTime)) {
    return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'eveningTime must be a valid HH:MM (24-hour) string.' });
  }

  let normalizedMuteUntil = muteUntil;
  if (muteUntil !== undefined) {
    if (muteUntil === null || muteUntil === '') {
      normalizedMuteUntil = null;
    } else if (!isValidCalendarDate(muteUntil)) {
      return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'muteUntil must be null or a valid YYYY-MM-DD date.' });
    }
  }

  try {
    const updated = await upsertUserNotificationPrefs(req.user.id, {
      inApp,
      morningEnabled,
      morningTime,
      eveningEnabled,
      eveningTime,
      includeRevisions,
      muteUntil: normalizedMuteUntil,
    });
    return res.json(updated);
  } catch (err) {
    return res.status(500).json({ error: 'SERVER_ERROR', message: err.message });
  }
});

// ------------------------------------------------------------------------------
// GET /api/discord-prefs - Get authenticated user's own Discord mention prefs
// ------------------------------------------------------------------------------
router.get('/discord-prefs', authenticateToken, async (req, res) => {
  try {
    const { rows } = await pool.query(
      'SELECT discord_user_id, mention_me FROM user_discord WHERE user_id = $1',
      [req.user.id]
    );
    const row = rows[0];
    return res.json({
      discordUserId: row?.discord_user_id || null,
      mentionMe: Boolean(row?.mention_me ?? false),
    });
  } catch (err) {
    return res.status(500).json({ error: 'SERVER_ERROR', message: err.message });
  }
});

// ------------------------------------------------------------------------------
// PUT /api/discord-prefs - Update authenticated user's own Discord mention prefs
// ------------------------------------------------------------------------------
router.put('/discord-prefs', authenticateToken, async (req, res) => {
  const { discordUserId, mentionMe } = req.body || {};

  if (mentionMe !== undefined && typeof mentionMe !== 'boolean') {
    return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'mentionMe must be a boolean.' });
  }

  let normalizedId;
  if (discordUserId !== undefined) {
    if (discordUserId === null || (typeof discordUserId === 'string' && discordUserId.trim() === '')) {
      normalizedId = null;
    } else if (typeof discordUserId === 'string' && isValidDiscordUserId(discordUserId)) {
      normalizedId = discordUserId.trim();
    } else {
      return res.status(400).json({
        error: 'VALIDATION_ERROR',
        message: 'discordUserId must be a 17-20 digit Discord user ID or null.',
      });
    }
  }

  try {
    const { rows: existingRows } = await pool.query(
      'SELECT discord_user_id, mention_me FROM user_discord WHERE user_id = $1',
      [req.user.id]
    );
    const cur = existingRows[0];
    const nextId = normalizedId !== undefined ? normalizedId : (cur?.discord_user_id || null);
    const nextMention = mentionMe !== undefined ? mentionMe : Boolean(cur?.mention_me ?? false);

    const { rows } = await pool.query(
      `INSERT INTO user_discord (user_id, discord_user_id, mention_me, updated_at)
       VALUES ($1, $2, $3, CURRENT_TIMESTAMP)
       ON CONFLICT (user_id) DO UPDATE SET
         discord_user_id = EXCLUDED.discord_user_id,
         mention_me = EXCLUDED.mention_me,
         updated_at = CURRENT_TIMESTAMP
       RETURNING discord_user_id, mention_me`,
      [req.user.id, nextId, nextMention]
    );

    return res.json({
      discordUserId: rows[0].discord_user_id || null,
      mentionMe: Boolean(rows[0].mention_me),
    });
  } catch (err) {
    return res.status(500).json({ error: 'SERVER_ERROR', message: err.message });
  }
});

export default router;
