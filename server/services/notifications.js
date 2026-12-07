/**
 * Daily Digest & Notification Service for DSA Vault
 *
 * Handles:
 * - Lazy user notification preferences with timezone-aware defaults
 * - Digest & evening reminder message composition (plain text, <= 1000 chars, zero peer leakage)
 * - Transactional idempotency via notification_log(user_id, kind, local_date, channel)
 * - Pluggable channel delivery (`in_app` implemented; additional channels injectable)
 */

import { pool } from '../../db/pool.js';
import { generateAssignments } from '../routes/trackers.js';
import { getTodaySummary } from './todayService.js';
import { dateInTz, timeInTz, isValidTimezone } from '../utils/dates.js';
import { logger } from '../logger.js';

export const DEFAULT_NOTIFICATION_PREFS = Object.freeze({
  inApp: true,
  morningEnabled: true,
  morningTime: '08:00',
  eveningEnabled: true,
  eveningTime: '20:00',
  includeRevisions: true,
  muteUntil: null,
});

export function validateTimeHHMM(value) {
  return typeof value === 'string' && /^([01]\d|2[0-3]):([0-5]\d)$/.test(value.trim());
}

function normalizeTimeValue(raw, fallback) {
  if (!raw || typeof raw !== 'string') return fallback;
  const match = raw.trim().match(/^(\d{2}):(\d{2})/);
  return match ? `${match[1]}:${match[2]}` : fallback;
}

function parseHHMMToSeconds(hhmm) {
  const [hStr, mStr] = hhmm.split(':');
  return parseInt(hStr, 10) * 3600 + parseInt(mStr, 10) * 60;
}

export function isWithinThreeHourWindow(localTime, targetHHMM) {
  const targetSec = parseHHMMToSeconds(targetHHMM);
  return localTime.totalSeconds >= targetSec && localTime.totalSeconds <= targetSec + 3 * 3600;
}

function formatDateValue(val) {
  if (!val) return null;
  if (typeof val === 'string') return val.slice(0, 10);
  if (val instanceof Date && !Number.isNaN(val.getTime())) {
    return val.toISOString().slice(0, 10);
  }
  return null;
}

function mapPrefsRow(row) {
  if (!row) return { ...DEFAULT_NOTIFICATION_PREFS };
  return {
    inApp: row.in_app ?? DEFAULT_NOTIFICATION_PREFS.inApp,
    morningEnabled: row.morning_enabled ?? DEFAULT_NOTIFICATION_PREFS.morningEnabled,
    morningTime: normalizeTimeValue(row.morning_time, DEFAULT_NOTIFICATION_PREFS.morningTime),
    eveningEnabled: row.evening_enabled ?? DEFAULT_NOTIFICATION_PREFS.eveningEnabled,
    eveningTime: normalizeTimeValue(row.evening_time, DEFAULT_NOTIFICATION_PREFS.eveningTime),
    includeRevisions: row.include_revisions ?? DEFAULT_NOTIFICATION_PREFS.includeRevisions,
    muteUntil: formatDateValue(row.mute_until),
  };
}

export async function getUserNotificationPrefs(userId, db = pool) {
  const { rows } = await db.query(
    `SELECT in_app, morning_enabled, morning_time::text as morning_time,
            evening_enabled, evening_time::text as evening_time,
            include_revisions, mute_until
     FROM user_notification_prefs
     WHERE user_id = $1`,
    [userId]
  );
  return mapPrefsRow(rows[0]);
}

export async function upsertUserNotificationPrefs(userId, updates) {
  const current = await getUserNotificationPrefs(userId);
  const next = {
    inApp: updates.inApp !== undefined ? updates.inApp : current.inApp,
    morningEnabled: updates.morningEnabled !== undefined ? updates.morningEnabled : current.morningEnabled,
    morningTime: updates.morningTime !== undefined ? updates.morningTime.trim() : current.morningTime,
    eveningEnabled: updates.eveningEnabled !== undefined ? updates.eveningEnabled : current.eveningEnabled,
    eveningTime: updates.eveningTime !== undefined ? updates.eveningTime.trim() : current.eveningTime,
    includeRevisions: updates.includeRevisions !== undefined ? updates.includeRevisions : current.includeRevisions,
    muteUntil: updates.muteUntil !== undefined ? updates.muteUntil : current.muteUntil,
  };

  const { rows } = await pool.query(
    `INSERT INTO user_notification_prefs (
       user_id, in_app, morning_enabled, morning_time,
       evening_enabled, evening_time, include_revisions, mute_until, updated_at
     ) VALUES ($1, $2, $3, $4::time, $5, $6::time, $7, $8::date, CURRENT_TIMESTAMP)
     ON CONFLICT (user_id) DO UPDATE SET
       in_app = EXCLUDED.in_app,
       morning_enabled = EXCLUDED.morning_enabled,
       morning_time = EXCLUDED.morning_time,
       evening_enabled = EXCLUDED.evening_enabled,
       evening_time = EXCLUDED.evening_time,
       include_revisions = EXCLUDED.include_revisions,
       mute_until = EXCLUDED.mute_until,
       updated_at = CURRENT_TIMESTAMP
     RETURNING in_app, morning_enabled, morning_time::text as morning_time,
               evening_enabled, evening_time::text as evening_time,
               include_revisions, mute_until`,
    [
      userId,
      next.inApp,
      next.morningEnabled,
      next.morningTime,
      next.eveningEnabled,
      next.eveningTime,
      next.includeRevisions,
      next.muteUntil,
    ]
  );
  return mapPrefsRow(rows[0]);
}

function truncateBody(str, maxLen = 1000) {
  if (str.length <= maxLen) return str;
  return `${str.slice(0, maxLen - 3)}...`;
}

/**
 * Builds the morning daily_digest payload from a Today summary & user prefs.
 * Returns null if nothing is due.
 */
export function buildDigestPayload(summary, prefs) {
  const pendingTrackers = (summary.trackerItems || []).filter((t) => !t.isDone);
  const trackerCount = summary.summary?.trackerPendingCount ?? pendingTrackers.length;
  const reviewsDue = prefs.includeRevisions ? (summary.summary?.revisionsTotal ?? 0) : 0;
  const reviewsOverdue = prefs.includeRevisions ? (summary.summary?.overdueCount ?? 0) : 0;

  if (trackerCount === 0 && reviewsDue === 0) {
    return null;
  }

  // Group pending tracker assignments per room while keeping deterministic order
  const byTracker = new Map();
  for (const item of pendingTrackers) {
    if (!byTracker.has(item.trackerId)) {
      byTracker.set(item.trackerId, []);
    }
    byTracker.get(item.trackerId).push(item);
  }

  const lines = [];
  for (const items of byTracker.values()) {
    const first = items[0];
    const numPrefix = first.lcNumber ? `#${first.lcNumber} ` : '';
    const extraSuffix = items.length > 1 ? ` (+${items.length - 1} more)` : '';
    lines.push(`${first.trackerName}: ${numPrefix}${first.title}${extraSuffix}`);
  }

  if (prefs.includeRevisions && reviewsDue > 0) {
    lines.push(`Reviews due: ${reviewsDue} (${reviewsOverdue} overdue)`);
  }

  const catchupAvailable = summary.summary?.catchupAvailableCount ?? 0;
  if (catchupAvailable > 0) {
    lines.push(`Catch-up available: ${catchupAvailable}`);
  }

  if (lines.length === 0) {
    lines.push('Ready whenever you are — a steady session builds mastery.');
  }

  return {
    kind: 'daily_digest',
    trackerId: null,
    title: `Today: ${trackerCount} problems, ${reviewsDue} reviews`,
    body: truncateBody(lines.join('\n'), 1000),
    link: '/today',
  };
}

/**
 * Builds the evening_reminder payload from a Today summary & user prefs.
 * Returns null if everything is done.
 */
export function buildEveningPayload(summary, prefs) {
  const trackerLeft = summary.summary?.trackerPendingCount ?? 0;
  const reviewsLeft = prefs.includeRevisions ? (summary.summary?.revisionsTotal ?? 0) : 0;
  const leftCount = trackerLeft + reviewsLeft;

  if (leftCount === 0) {
    return null;
  }

  const parts = [];
  if (trackerLeft > 0) {
    parts.push(`${trackerLeft} tracker problem${trackerLeft === 1 ? '' : 's'} left`);
  }
  if (reviewsLeft > 0) {
    parts.push(`${reviewsLeft} review${reviewsLeft === 1 ? '' : 's'} due`);
  }
  parts.push('Take a few quiet minutes to wrap up today.');

  return {
    kind: 'evening_reminder',
    trackerId: null,
    title: `${leftCount} left today`,
    body: truncateBody(parts.join(' · '), 1000),
    link: '/today',
  };
}

/**
 * Default in-app channel delivery inside caller's active DB transaction.
 */
export async function defaultDeliver(channel, user, payload, client) {
  if (channel !== 'in_app') {
    throw new Error(`Unsupported notification channel: ${channel}`);
  }
  const db = client || pool;
  await db.query(
    `INSERT INTO notifications (user_id, tracker_id, kind, title, body, link)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [user.id, payload.trackerId || null, payload.kind, payload.title, payload.body, payload.link || null]
  );
}

/**
 * Read-only preview of notifications that would be built for a user at `now`.
 * Creates ZERO rows in any table.
 */
export async function buildDigestPreview(userId, now = new Date()) {
  const instant = now instanceof Date ? now : new Date(now);
  const { rows: userRows } = await pool.query(
    `SELECT u.id, u.username, COALESCE(us.timezone, 'UTC') as timezone
     FROM users u
     LEFT JOIN user_settings us ON us.user_id = u.id
     WHERE u.id = $1`,
    [userId]
  );
  if (userRows.length === 0) return null;

  const user = userRows[0];
  const userTz = isValidTimezone(user.timezone) ? user.timezone.trim() : 'UTC';
  const localDate = dateInTz(instant, userTz);
  const localTime = timeInTz(instant, userTz);
  const prefs = await getUserNotificationPrefs(userId);
  const muted = Boolean(prefs.muteUntil && localDate <= prefs.muteUntil);
  const summary = await getTodaySummary(userId, instant);

  const morningDigest = buildDigestPayload(summary, prefs);
  const eveningReminder = buildEveningPayload(summary, prefs);

  const inMorningWindow = prefs.inApp && !muted && prefs.morningEnabled && isWithinThreeHourWindow(localTime, prefs.morningTime);
  const inEveningWindow = prefs.inApp && !muted && prefs.eveningEnabled && isWithinThreeHourWindow(localTime, prefs.eveningTime);

  return {
    userId: user.id,
    username: user.username,
    timezone: userTz,
    localDate,
    localTime: localTime.hhmm,
    muted,
    prefs,
    wouldSendMorning: Boolean(inMorningWindow && morningDigest),
    wouldSendEvening: Boolean(inEveningWindow && eveningReminder),
    morningDigest,
    eveningReminder,
    summary: summary.summary,
  };
}

/**
 * Generates pending daily assignments for all active non-empty, incomplete trackers
 * so daily digests work even before any member opens the app.
 */
async function ensureAllTrackerAssignmentsGenerated(now) {
  const { rows: activeTrackers } = await pool.query(
    `SELECT t.id
     FROM trackers t
     WHERE t.status = 'active'
       AND t.notifications_enabled = true
       AND EXISTS (SELECT 1 FROM tracker_members tm WHERE tm.tracker_id = t.id)
       AND EXISTS (SELECT 1 FROM tracker_sheet_items s WHERE s.tracker_id = t.id)
       AND EXISTS (
         SELECT 1 FROM tracker_sheet_items s
         WHERE s.tracker_id = t.id
           AND s.catalog_id NOT IN (
             SELECT a.catalog_id FROM tracker_assignments a WHERE a.tracker_id = t.id
           )
       )`
  );

  for (const trk of activeTrackers) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await generateAssignments(trk.id, client, now);
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      logger.warn('Failed generating assignments during notification job', {
        trackerId: trk.id,
        error: err.message,
      });
    } finally {
      client.release();
    }
  }
}

/**
 * Deliver a single notification kind idempotently in a single DB transaction.
 */
async function deliverIdempotently({ user, payload, localDate, channel, deliverFn }) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const logRes = await client.query(
      `INSERT INTO notification_log (user_id, kind, local_date, channel, status)
       VALUES ($1, $2, $3::date, $4, 'sent')
       ON CONFLICT (user_id, kind, local_date, channel) DO NOTHING
       RETURNING id`,
      [user.id, payload.kind, localDate, channel]
    );
    if (logRes.rowCount === 0) {
      await client.query('ROLLBACK');
      return 'skipped';
    }

    await deliverFn(channel, { id: user.id, username: user.username, timezone: user.timezone }, payload, client);
    await client.query('COMMIT');
    return 'sent';
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Scheduled daily notification runner.
 * Evaluates morning digests and evening reminders per user in each user's local timezone.
 *
 * @param {{ now?: Date|string|number, deliver?: Function }} [options]
 * @returns {Promise<{ ok: boolean, usersChecked: number, morningSent: number, eveningSent: number, skipped: number, errors: number }>}
 */
export async function runDailyNotifications({ now = new Date(), deliver = defaultDeliver } = {}) {
  const instant = now instanceof Date ? now : new Date(now);

  await ensureAllTrackerAssignmentsGenerated(instant);

  const { rows: users } = await pool.query(
    `SELECT u.id, u.username,
            COALESCE(us.timezone, 'UTC') as timezone,
            p.in_app, p.morning_enabled, p.morning_time::text as morning_time,
            p.evening_enabled, p.evening_time::text as evening_time,
            p.include_revisions, p.mute_until
     FROM users u
     LEFT JOIN user_settings us ON us.user_id = u.id
     LEFT JOIN user_notification_prefs p ON p.user_id = u.id
     ORDER BY u.id ASC`
  );

  let usersChecked = 0;
  let morningSent = 0;
  let eveningSent = 0;
  let skipped = 0;
  let errors = 0;

  for (const row of users) {
    usersChecked++;
    try {
      const userTz = isValidTimezone(row.timezone) ? row.timezone.trim() : 'UTC';
      const prefs = row.in_app === undefined || row.in_app === null ? { ...DEFAULT_NOTIFICATION_PREFS } : mapPrefsRow(row);
      const localDate = dateInTz(instant, userTz);
      const localTime = timeInTz(instant, userTz);

      if (!prefs.inApp || (prefs.muteUntil && localDate <= prefs.muteUntil)) {
        skipped++;
        continue;
      }

      const inMorning = prefs.morningEnabled && isWithinThreeHourWindow(localTime, prefs.morningTime);
      const inEvening = prefs.eveningEnabled && isWithinThreeHourWindow(localTime, prefs.eveningTime);

      if (!inMorning && !inEvening) {
        skipped++;
        continue;
      }

      const summary = await getTodaySummary(row.id, instant);
      const userObj = { id: row.id, username: row.username, timezone: userTz };

      if (inMorning) {
        const morningPayload = buildDigestPayload(summary, prefs);
        if (morningPayload) {
          const outcome = await deliverIdempotently({
            user: userObj,
            payload: morningPayload,
            localDate,
            channel: 'in_app',
            deliverFn: deliver,
          });
          if (outcome === 'sent') morningSent++;
          else skipped++;
        } else {
          skipped++;
        }
      }

      if (inEvening) {
        const eveningPayload = buildEveningPayload(summary, prefs);
        if (eveningPayload) {
          const outcome = await deliverIdempotently({
            user: userObj,
            payload: eveningPayload,
            localDate,
            channel: 'in_app',
            deliverFn: deliver,
          });
          if (outcome === 'sent') eveningSent++;
          else skipped++;
        } else {
          skipped++;
        }
      }
    } catch (err) {
      errors++;
      logger.error('Failed delivering notification for user', {
        userId: row.id,
        error: err.message,
      });
    }
  }

  return {
    ok: true,
    usersChecked,
    morningSent,
    eveningSent,
    skipped,
    errors,
  };
}
