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
import {
  buildBoundedDiscordLines,
  decryptWebhookUrl,
  isDiscordEncryptionConfigured,
  isValidDiscordUserId,
  postDiscordWebhook,
  sanitizeDiscordText,
  scrubDiscordSecrets,
  truncateDiscordText,
} from './discord.js';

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

export { normalizeTimeValue };

/**
 * Builds the morning Discord room message for a tracker on `localDate`.
 * Returns null if there are no assignments on `localDate`.
 * Never includes reviews, solution links, rankings, or member names.
 */
export async function buildTrackerDiscordMorningPayload(tracker, localDate, db = pool) {
  const { rows: todayAssignments } = await db.query(
    `SELECT a.id AS assignment_id, c.lc_number, c.title, c.slug
     FROM tracker_assignments a
     JOIN catalog_problems c ON c.id = a.catalog_id
     LEFT JOIN tracker_sheet_items tsi ON tsi.tracker_id = a.tracker_id AND tsi.catalog_id = c.id
     WHERE a.tracker_id = $1 AND a.assign_date = $2::date
     ORDER BY COALESCE(tsi.position, 2147483647) ASC, a.id ASC`,
    [tracker.id, localDate]
  );

  if (todayAssignments.length === 0) {
    return null;
  }

  const { rows: dayRows } = await db.query(
    `SELECT COUNT(DISTINCT assign_date)::int AS day_number
     FROM tracker_assignments
     WHERE tracker_id = $1 AND assign_date <= $2::date`,
    [tracker.id, localDate]
  );
  const dayNumber = dayRows[0]?.day_number || 1;

  const safeRoomName = sanitizeDiscordText(tracker.name);
  const header = `${safeRoomName}, Day ${dayNumber}: today's problems`;
  const lines = todayAssignments.map(
    (a, idx) => `${idx + 1}. #${a.lc_number} ${sanitizeDiscordText(a.title)} — https://leetcode.com/problems/${a.slug}/`
  );

  return {
    content: buildBoundedDiscordLines([header], lines, [], 1990),
    allowedMentionsUsers: [],
  };
}

/**
 * Builds the optional evening Discord room check-in for a tracker on `localDate`.
 * Returns null if there are no assignments today or if every member has completed all of today's problems.
 * Progress counts exclude catch-up assignments and catch-up submissions.
 * Only mentions users with valid discord_user_id AND mention_me = true AND >= 1 unsubmitted today problem.
 */
export async function buildTrackerDiscordEveningPayload(tracker, discordCfg, localDate, db = pool) {
  const { rows: todayAssignments } = await db.query(
    `SELECT a.id AS assignment_id, a.assign_date::text AS assign_date
     FROM tracker_assignments a
     WHERE a.tracker_id = $1 AND a.assign_date = $2::date`,
    [tracker.id, localDate]
  );

  if (todayAssignments.length === 0) {
    return null;
  }

  const trackerTz = isValidTimezone(tracker.timezone) ? tracker.timezone.trim() : 'Asia/Kolkata';

  const { rows: members } = await db.query(
    `SELECT m.user_id,
            to_char(COALESCE(m.counts_from, (m.joined_at AT TIME ZONE COALESCE(NULLIF($2, ''), 'Asia/Kolkata'))::date), 'YYYY-MM-DD') AS effective_start,
            ud.discord_user_id,
            COALESCE(ud.mention_me, false) AS mention_me
     FROM tracker_members m
     LEFT JOIN user_discord ud ON ud.user_id = m.user_id
     WHERE m.tracker_id = $1`,
    [tracker.id, trackerTz]
  );

  if (members.length === 0) {
    return null;
  }

  const { rows: subs } = await db.query(
    `SELECT s.user_id, s.assignment_id
     FROM submissions s
     JOIN tracker_assignments a ON a.id = s.assignment_id
     WHERE a.tracker_id = $1
       AND a.assign_date = $2::date
       AND s.is_catchup = false`,
    [tracker.id, localDate]
  );

  const submittedPairs = new Set(subs.map((s) => `${s.user_id}:${s.assignment_id}`));

  let totalExpected = 0;
  let submittedCount = 0;
  let anyPendingMember = false;
  const mentionIds = [];

  for (const m of members) {
    const expectedForMember = todayAssignments.filter((a) => a.assign_date >= m.effective_start);
    if (expectedForMember.length === 0) continue;

    totalExpected += expectedForMember.length;
    const doneForMember = expectedForMember.filter((a) => submittedPairs.has(`${m.user_id}:${a.assignment_id}`)).length;
    submittedCount += doneForMember;

    if (doneForMember < expectedForMember.length) {
      anyPendingMember = true;
      if (m.mention_me && isValidDiscordUserId(m.discord_user_id)) {
        mentionIds.push(m.discord_user_id.trim());
      }
    }
  }

  if (!anyPendingMember || totalExpected === 0) {
    return null;
  }

  const uniqueMentionIds = [...new Set(mentionIds)];
  const safeRoomName = sanitizeDiscordText(tracker.name);
  const parts = [`${safeRoomName} — evening check-in`];
  if (discordCfg?.show_progress) {
    parts.push(`${submittedCount} of ${totalExpected} submitted`);
  }
  if (uniqueMentionIds.length > 0) {
    parts.push(uniqueMentionIds.map((id) => `<@${id}>`).join(' '));
  }
  parts.push('A few quiet minutes before the day wraps up keeps the habit steady.');

  return {
    content: truncateDiscordText(parts.join('\n'), 1990),
    allowedMentionsUsers: uniqueMentionIds,
  };
}

/**
 * Dry-run preview of the morning Discord message that would be posted right now.
 * Runs generateAssignments inside a rolled-back transaction so zero DB writes or HTTP calls happen.
 */
export async function buildTrackerDiscordPreview(trackerId, now = new Date()) {
  const instant = now instanceof Date ? now : new Date(now);
  const { rows: tRows } = await pool.query(
    `SELECT t.id, t.name, t.timezone, t.status, t.notifications_enabled,
            td.enabled AS discord_enabled,
            td.morning_time::text AS morning_time,
            td.evening_time::text AS evening_time,
            td.show_progress
     FROM trackers t
     LEFT JOIN tracker_discord td ON td.tracker_id = t.id
     WHERE t.id = $1`,
    [trackerId]
  );

  if (tRows.length === 0) return null;
  const row = tRows[0];
  const trackerTz = isValidTimezone(row.timezone) ? row.timezone.trim() : 'Asia/Kolkata';
  const localDate = dateInTz(instant, trackerTz);
  const localTime = timeInTz(instant, trackerTz);
  const morningTime = normalizeTimeValue(row.morning_time, '08:00');
  const inMorningWindow = isWithinThreeHourWindow(localTime, morningTime);

  let morningPayload = null;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await generateAssignments(trackerId, client, instant);
    morningPayload = await buildTrackerDiscordMorningPayload(row, localDate, client);
    await client.query('ROLLBACK');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }

  return {
    trackerId: row.id,
    timezone: trackerTz,
    localDate,
    localTime: localTime.hhmm,
    configured: row.discord_enabled !== null && row.discord_enabled !== undefined,
    enabled: Boolean(row.discord_enabled),
    morningTime,
    inMorningWindow,
    wouldPostMorning: Boolean(
      row.status === 'active' &&
      row.notifications_enabled &&
      row.discord_enabled &&
      inMorningWindow &&
      morningPayload
    ),
    message: morningPayload?.content || null,
    payload: morningPayload || null,
  };
}

async function deliverTrackerDiscordIdempotently({
  trackerId,
  kind,
  localDate,
  instant,
  webhookUrlEnc,
  payload,
  fetchImpl,
  sleepImpl,
  needSpacing,
  onDidSendAttempt,
}) {
  const client = await pool.connect();
  let insertedLogId = null;
  let plainUrl = null;
  try {
    await client.query('BEGIN');

    // Serialize per-tracker inside DB tx and re-verify retry_after_at backoff
    const { rows: lockRows } = await client.query(
      `SELECT enabled, retry_after_at FROM tracker_discord WHERE tracker_id = $1 FOR UPDATE`,
      [trackerId]
    );
    if (
      lockRows.length === 0 ||
      !lockRows[0].enabled ||
      (lockRows[0].retry_after_at && instant.getTime() < new Date(lockRows[0].retry_after_at).getTime())
    ) {
      await client.query('ROLLBACK');
      return { outcome: 'skipped', disabled: false };
    }

    const logRes = await client.query(
      `INSERT INTO tracker_notification_log (tracker_id, kind, local_date, channel, status)
       VALUES ($1, $2, $3::date, 'discord', 'sent')
       ON CONFLICT (tracker_id, kind, local_date, channel) DO NOTHING
       RETURNING id`,
      [trackerId, kind, localDate]
    );
    if (logRes.rowCount === 0) {
      await client.query('ROLLBACK');
      return { outcome: 'skipped', disabled: false };
    }
    insertedLogId = logRes.rows[0].id;

    plainUrl = decryptWebhookUrl(webhookUrlEnc);

    if (needSpacing) {
      await sleepImpl(1000);
    }
    onDidSendAttempt();

    const postRes = await postDiscordWebhook(plainUrl, payload, { fetchImpl, sleepImpl });
    if (!postRes.ok) {
      if (postRes.kind === 'rate_limited' || postRes.kind === 'blocked') {
        // Never write idempotency log row on 429 so a later run retries; never disable on 429
        await client.query('DELETE FROM tracker_notification_log WHERE id = $1', [insertedLogId]);

        const retrySec = postRes.retryAfterSeconds || 60;
        const backoffSec = postRes.kind === 'blocked' ? Math.max(900, retrySec) : retrySec;
        const nextRetryAt = new Date(instant.getTime() + backoffSec * 1000);

        await client.query(
          `UPDATE tracker_discord
           SET retry_after_at = $2::timestamptz,
               last_error = $3,
               updated_at = CURRENT_TIMESTAMP
           WHERE tracker_id = $1`,
          [trackerId, nextRetryAt.toISOString(), postRes.kind]
        );
        await client.query('COMMIT');
        return { outcome: 'failed', disabled: false };
      }

      const shortCode = postRes.kind || (postRes.status ? `http_${postRes.status}` : 'network_error');
      const safeErr = scrubDiscordSecrets(postRes.error || shortCode, plainUrl);
      await client.query(
        `UPDATE tracker_notification_log
         SET status = 'failed', error = $2
         WHERE id = $1`,
        [insertedLogId, safeErr]
      );
      if (postRes.disableConfig) {
        await client.query(
          `UPDATE tracker_discord
           SET enabled = false,
               retry_after_at = NULL,
               last_error = $2,
               updated_at = CURRENT_TIMESTAMP
           WHERE tracker_id = $1`,
          [trackerId, shortCode]
        );
      } else {
        await client.query(
          `UPDATE tracker_discord
           SET last_error = $2,
               updated_at = CURRENT_TIMESTAMP
           WHERE tracker_id = $1`,
          [trackerId, shortCode]
        );
      }
      await client.query('COMMIT');
      logger.warn('Discord tracker notification failed', {
        trackerId,
        kind,
        status: postRes.status,
        disabled: Boolean(postRes.disableConfig),
        error: safeErr,
      });
      return { outcome: 'failed', disabled: Boolean(postRes.disableConfig) };
    }

    await client.query(
      `UPDATE tracker_discord
       SET retry_after_at = NULL,
           last_error = NULL,
           updated_at = CURRENT_TIMESTAMP
       WHERE tracker_id = $1`,
      [trackerId]
    );
    await client.query('COMMIT');
    return { outcome: 'sent', disabled: false };
  } catch (err) {
    const safeErr = scrubDiscordSecrets(err?.message || 'Unexpected Discord notification error.', plainUrl);
    await client.query('ROLLBACK').catch(() => {});
    await pool.query(
      `UPDATE tracker_discord SET last_error = 'internal_error', updated_at = CURRENT_TIMESTAMP WHERE tracker_id = $1`,
      [trackerId]
    ).catch(() => {});
    logger.warn('Discord tracker notification errored', { trackerId, kind, error: safeErr });
    return { outcome: 'failed', disabled: false };
  } finally {
    client.release();
  }
}

async function runTrackerDiscordPass({ instant, fetchImpl, sleepImpl }) {
  if (!isDiscordEncryptionConfigured()) {
    return { discordSent: 0, discordSkipped: 0, discordErrors: 0 };
  }

  const sleepFn = sleepImpl || ((ms) => new Promise((r) => setTimeout(r, ms)));
  let discordSent = 0;
  let discordSkipped = 0;
  let discordErrors = 0;
  let outboundAttemptCount = 0;

  const { rows: trackers } = await pool.query(
    `SELECT t.id, t.name, t.timezone, t.status, t.notifications_enabled,
            td.webhook_url_enc, td.enabled AS discord_enabled,
            td.morning_time::text AS morning_time,
            td.evening_time::text AS evening_time,
            td.show_progress,
            td.retry_after_at,
            td.last_error
     FROM trackers t
     JOIN tracker_discord td ON td.tracker_id = t.id
     WHERE t.status = 'active'
       AND t.notifications_enabled = true
       AND td.enabled = true
       AND EXISTS (SELECT 1 FROM tracker_sheet_items s WHERE s.tracker_id = t.id)
     ORDER BY t.id ASC`
  );

  for (const row of trackers) {
    try {
      if (row.retry_after_at && instant.getTime() < new Date(row.retry_after_at).getTime()) {
        discordSkipped++;
        continue;
      }

      const trackerTz = isValidTimezone(row.timezone) ? row.timezone.trim() : 'Asia/Kolkata';
      const localDate = dateInTz(instant, trackerTz);
      const localTime = timeInTz(instant, trackerTz);
      const morningTime = normalizeTimeValue(row.morning_time, '08:00');
      const eveningTime = row.evening_time ? normalizeTimeValue(row.evening_time, null) : null;

      const inMorning = isWithinThreeHourWindow(localTime, morningTime);
      const inEvening = Boolean(eveningTime && isWithinThreeHourWindow(localTime, eveningTime));

      if (!inMorning && !inEvening) {
        discordSkipped++;
        continue;
      }

      let trackerDisabled = false;

      if (inMorning) {
        const morningPayload = await buildTrackerDiscordMorningPayload(row, localDate);
        if (morningPayload) {
          const res = await deliverTrackerDiscordIdempotently({
            trackerId: row.id,
            kind: 'morning',
            localDate,
            instant,
            webhookUrlEnc: row.webhook_url_enc,
            payload: morningPayload,
            fetchImpl,
            sleepImpl: sleepFn,
            needSpacing: outboundAttemptCount > 0,
            onDidSendAttempt: () => {
              outboundAttemptCount++;
            },
          });
          if (res.outcome === 'sent') discordSent++;
          else if (res.outcome === 'skipped') discordSkipped++;
          else discordErrors++;
          if (res.disabled) trackerDisabled = true;
        } else {
          discordSkipped++;
        }
      }

      if (inEvening && !trackerDisabled) {
        const eveningPayload = await buildTrackerDiscordEveningPayload(row, row, localDate);
        if (eveningPayload) {
          const res = await deliverTrackerDiscordIdempotently({
            trackerId: row.id,
            kind: 'evening',
            localDate,
            instant,
            webhookUrlEnc: row.webhook_url_enc,
            payload: eveningPayload,
            fetchImpl,
            sleepImpl: sleepFn,
            needSpacing: outboundAttemptCount > 0,
            onDidSendAttempt: () => {
              outboundAttemptCount++;
            },
          });
          if (res.outcome === 'sent') discordSent++;
          else if (res.outcome === 'skipped') discordSkipped++;
          else discordErrors++;
        } else {
          discordSkipped++;
        }
      }
    } catch (err) {
      discordErrors++;
      logger.warn('Unexpected error in tracker Discord pass', {
        trackerId: row.id,
        error: scrubDiscordSecrets(err?.message || 'Error'),
      });
    }
  }

  return { discordSent, discordSkipped, discordErrors };
}

/**
 * Scheduled daily notification runner.
 * Evaluates morning digests and evening reminders per user in each user's local timezone,
 * plus independent tracker-level Discord room posts in each tracker's timezone.
 *
 * @param {{ now?: Date|string|number, deliver?: Function, discordFetch?: Function, discordSleep?: Function }} [options]
 */
export async function runDailyNotifications({
  now = new Date(),
  deliver = defaultDeliver,
  discordFetch,
  discordSleep,
} = {}) {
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

  let discordStats = { discordSent: 0, discordSkipped: 0, discordErrors: 0 };
  try {
    discordStats = await runTrackerDiscordPass({
      instant,
      fetchImpl: discordFetch,
      sleepImpl: discordSleep,
    });
  } catch (err) {
    logger.warn('Tracker Discord pass failed', { error: scrubDiscordSecrets(err?.message || 'Unknown error') });
  }

  return {
    ok: true,
    usersChecked,
    morningSent,
    eveningSent,
    skipped,
    errors,
    ...discordStats,
  };
}
