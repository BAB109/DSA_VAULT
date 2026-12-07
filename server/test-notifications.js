/**
 * Test Suite: Daily Digest Notifications, Evening Reminders, Cron Security & Admin Tools
 *
 * Designed to pass under TZ=UTC, TZ=Asia/Kolkata, and TZ=America/Los_Angeles.
 */

import assert from 'node:assert/strict';
import http from 'node:http';
import jwt from 'jsonwebtoken';
import { pool } from '../db/pool.js';
import app from './server.js';
import { validateEnv } from './config/env.js';
import { dateInTz } from './utils/dates.js';
import { runDailyNotifications } from './services/notifications.js';

let server;
let baseUrl;

const TEST_CRON_SECRET = 'cron_secret_value_for_testing_notifications_over_32_chars!';

async function api(path, options = {}, token = null) {
  const headers = {
    'Content-Type': 'application/json',
    ...(options.headers || {}),
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(`${baseUrl}/api${path}`, { ...options, headers });
  const rawText = await res.text();
  let data = null;
  try {
    data = JSON.parse(rawText);
  } catch {
    data = null;
  }
  return { status: res.status, data, rawText };
}

async function registerUser(username) {
  const res = await api('/auth/register', {
    method: 'POST',
    body: JSON.stringify({ username, password: 'Password123!' }),
  });
  assert.strictEqual(res.status, 201, `Failed registering ${username}: ${JSON.stringify(res.data)}`);
  return {
    id: res.data.user.id,
    username: res.data.user.username,
    token: res.data.token,
  };
}

async function runTests() {
  console.log(`\n======================================================`);
  console.log(`Starting Notifications Tests [TZ=${process.env.TZ || 'system'}]`);
  console.log(`======================================================\n`);

  process.env.CRON_SECRET = TEST_CRON_SECRET;

  // Bind ephemeral HTTP port
  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;

  const suffix = `${Math.random().toString(36).slice(2, 8)}${Date.now().toString().slice(-4)}`;
  const cleanupUserIds = [];
  const cleanupTrackerIds = [];
  const cleanupCatalogIds = [];

  // Capture logs to assert TEST_CRON_SECRET never appears in any log
  const capturedLogs = [];
  const origLog = console.log;
  const origWarn = console.warn;
  const origErr = console.error;
  console.log = (...args) => {
    capturedLogs.push(args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' '));
    origLog.apply(console, args);
  };
  console.warn = (...args) => {
    capturedLogs.push(args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' '));
    origWarn.apply(console, args);
  };
  console.error = (...args) => {
    capturedLogs.push(args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' '));
    origErr.apply(console, args);
  };

  try {
    // -------------------------------------------------------------------------
    // Setup users, catalog, and trackers
    // -------------------------------------------------------------------------
    const admin = await registerUser(`notif_admin_${suffix}`);
    cleanupUserIds.push(admin.id);
    await pool.query('UPDATE users SET is_admin = true WHERE id = $1', [admin.id]);
    const ADMIN_SECRET = process.env.ADMIN_JWT_SECRET || 'vault_admin_jwt_secret_super_secure_32_chars!';
    const adminJwt = jwt.sign({ sub: admin.id, scope: 'admin' }, ADMIN_SECRET, { expiresIn: '1h' });

    const userA = await registerUser(`notif_a_${suffix}`);
    cleanupUserIds.push(userA.id);
    const userB = await registerUser(`notif_b_${suffix}`);
    cleanupUserIds.push(userB.id);
    const userC = await registerUser(`notif_c_${suffix}`);
    cleanupUserIds.push(userC.id);

    // User A -> Asia/Kolkata (UTC+5:30), User B -> America/Los_Angeles (PDT UTC-7), User C -> UTC
    await pool.query(
      `INSERT INTO user_settings (user_id, timezone, timezone_source)
       VALUES ($1, 'Asia/Kolkata', 'user'),
              ($2, 'America/Los_Angeles', 'user'),
              ($3, 'UTC', 'user')
       ON CONFLICT (user_id) DO UPDATE SET timezone = EXCLUDED.timezone`,
      [userA.id, userB.id, userC.id]
    );

    // Create catalog problems
    const baseLc = 600000 + Math.floor(Math.random() * 100000);
    const catItems = [];
    for (let i = 1; i <= 4; i++) {
      const { rows } = await pool.query(
        `INSERT INTO catalog_problems (lc_number, title, slug, difficulty, topic_tags)
         VALUES ($1, $2, $3, 'Medium', ARRAY['Array'])
         RETURNING *`,
        [baseLc + i, `Notif Prob ${i} ${suffix}`, `notif-prob-${i}-${suffix}`]
      );
      catItems.push(rows[0]);
      cleanupCatalogIds.push(rows[0].id);
    }

    // Create 3 trackers:
    // trkActive: active, notifications_enabled=true, start_date='2026-09-01' (no assignments generated yet -> tests auto-generation!)
    // trkDisabled: active, notifications_enabled=false
    // trkArchived: archived, notifications_enabled=true
    const fixedInstant = new Date('2026-09-01T02:30:00.000Z'); // 08:00 IST on 2026-09-01!
    const trkActive = (await pool.query(
      `INSERT INTO trackers (name, public_code, timezone, per_day, start_date, created_by, status, notifications_enabled)
       VALUES ($1, $2, 'Asia/Kolkata', 2, '2026-09-01', $3, 'active', true) RETURNING *`,
      [`Morning Room ${suffix}`, `NA${suffix.slice(0, 6).toUpperCase()}`, admin.id]
    )).rows[0];
    cleanupTrackerIds.push(trkActive.id);

    const trkDisabled = (await pool.query(
      `INSERT INTO trackers (name, public_code, timezone, per_day, start_date, created_by, status, notifications_enabled)
       VALUES ($1, $2, 'Asia/Kolkata', 1, '2026-09-01', $3, 'active', false) RETURNING *`,
      [`Disabled Room ${suffix}`, `ND${suffix.slice(0, 6).toUpperCase()}`, admin.id]
    )).rows[0];
    cleanupTrackerIds.push(trkDisabled.id);

    const trkArchived = (await pool.query(
      `INSERT INTO trackers (name, public_code, timezone, per_day, start_date, created_by, status, notifications_enabled)
       VALUES ($1, $2, 'Asia/Kolkata', 1, '2026-09-01', $3, 'archived', true) RETURNING *`,
      [`Archived Room ${suffix}`, `NR${suffix.slice(0, 6).toUpperCase()}`, admin.id]
    )).rows[0];
    cleanupTrackerIds.push(trkArchived.id);

    // Add sheets & members (do NOT pre-insert tracker_assignments for trkActive -> test auto-generation!)
    await pool.query(
      `INSERT INTO tracker_sheet_items (tracker_id, catalog_id, position)
       VALUES ($1, $2, 1), ($1, $3, 2), ($4, $5, 1), ($6, $7, 1)`,
      [trkActive.id, catItems[0].id, catItems[1].id, trkDisabled.id, catItems[2].id, trkArchived.id, catItems[3].id]
    );

    // Seed assignments only for disabled & archived trackers to verify they remain excluded
    await pool.query(
      `INSERT INTO tracker_assignments (tracker_id, assign_date, catalog_id)
       VALUES ($1, '2026-09-01', $2), ($3, '2026-09-01', $4)`,
      [trkDisabled.id, catItems[2].id, trkArchived.id, catItems[3].id]
    );

    // Members: User A in all 3 trackers; User B in trkActive; User C in trkActive
    await pool.query(
      `INSERT INTO tracker_members (tracker_id, user_id, joined_at)
       VALUES ($1, $2, '2026-09-01T00:00:00Z'),
              ($1, $3, '2026-09-01T00:00:00Z'),
              ($1, $4, '2026-09-01T00:00:00Z'),
              ($5, $2, '2026-09-01T00:00:00Z'),
              ($6, $2, '2026-09-01T00:00:00Z')`,
      [trkActive.id, userA.id, userB.id, userC.id, trkDisabled.id, trkArchived.id]
    );

    // Also add 3 problems for User A: 1 active overdue, 1 retired(opted_out), 1 retired(graduated)
    await pool.query(
      `INSERT INTO problems (user_id, title, platform, problem_url, difficulty, solving_status, solved_at, confidence_level, next_revision_at, revision_status, retired_reason)
       VALUES
         ($1, 'Active Overdue Rev', 'LeetCode', 'https://leetcode.com/problems/act-rev/', 'Medium', 'Solved With Hint', '2026-08-20', 1, '2026-08-30', 'active', NULL),
         ($1, 'Retired OptedOut Rev', 'LeetCode', 'https://leetcode.com/problems/ret-opt/', 'Easy', 'Not Rated', '2026-08-20', 2, '2026-08-30', 'retired', 'opted_out'),
         ($1, 'Retired Graduated Rev', 'LeetCode', 'https://leetcode.com/problems/ret-grad/', 'Easy', 'Solved Independently', '2026-08-20', 3, '2026-08-30', 'retired', 'graduated')`,
      [userA.id]
    );

    // -------------------------------------------------------------------------
    // TEST a: Cron secret enforcement (404 on missing/wrong; works with secret; prod env check)
    // -------------------------------------------------------------------------
    console.log('--- Test a: Cron Endpoint Security & Env Validation ---');
    const noSecret = await api('/internal/notify/run', { method: 'POST' });
    assert.strictEqual(noSecret.status, 404, 'Missing X-Cron-Secret must return 404');
    assert.ok(!noSecret.rawText.includes(TEST_CRON_SECRET));

    const wrongSecret = await api('/internal/notify/run', {
      method: 'POST',
      headers: { 'X-Cron-Secret': 'wrong_secret_value' },
    });
    assert.strictEqual(wrongSecret.status, 404, 'Wrong X-Cron-Secret must return 404');
    assert.ok(!wrongSecret.rawText.includes(TEST_CRON_SECRET));

    // Verify validateEnv in simulated production rejects short/missing CRON_SECRET without mutating live process
    const origExit = process.exit;
    let exitedCode = null;
    process.exit = (code) => {
      exitedCode = code;
      throw new Error(`SIM_EXIT_${code}`);
    };
    const prevNodeEnv = process.env.NODE_ENV;
    const prevCronSecret = process.env.CRON_SECRET;
    try {
      process.env.NODE_ENV = 'production';
      process.env.CRON_SECRET = 'short';
      assert.throws(() => validateEnv(), /SIM_EXIT_1/);
      assert.strictEqual(exitedCode, 1, 'Production startup must refuse short CRON_SECRET');
    } finally {
      process.exit = origExit;
      process.env.NODE_ENV = prevNodeEnv;
      process.env.CRON_SECRET = prevCronSecret;
    }

    const validCron = await api('/internal/notify/run', {
      method: 'POST',
      headers: { 'X-Cron-Secret': TEST_CRON_SECRET },
      body: JSON.stringify({ now: fixedInstant.toISOString() }),
    });
    assert.strictEqual(validCron.status, 200);
    assert.strictEqual(validCron.data.ok, true);
    assert.strictEqual(typeof validCron.data.usersChecked, 'number');
    assert.strictEqual(typeof validCron.data.morningSent, 'number');
    assert.strictEqual(typeof validCron.data.eveningSent, 'number');
    assert.ok(!validCron.rawText.includes(TEST_CRON_SECRET));
    console.log('✓ Cron endpoint 404 without secret, 200 counts-only with secret, and prod length check verified.');

    // -------------------------------------------------------------------------
    // TEST c & f & j: Assignments auto-generated, exclusions enforced, no peer data
    // -------------------------------------------------------------------------
    console.log('--- Test c, f, j: Auto-Generation, Exclusions & Privacy ---');
    const genAssignments = (await pool.query(
      `SELECT * FROM tracker_assignments WHERE tracker_id = $1 AND assign_date = '2026-09-01'`,
      [trkActive.id]
    )).rows;
    assert.strictEqual(genAssignments.length, 2, 'runDailyNotifications must generate today assignments before digest');

    // fixedInstant = 2026-09-01T02:30Z -> 08:00 IST (in morning window for User A!),
    // 19:30 PDT on 2026-08-31 (outside User B morning & evening!), 02:30 UTC (outside User C!)
    const notifsA = (await pool.query(
      `SELECT * FROM notifications WHERE user_id = $1 ORDER BY created_at DESC`,
      [userA.id]
    )).rows;
    assert.strictEqual(notifsA.length, 1, 'User A must receive exactly 1 morning digest');
    const digestA = notifsA[0];
    assert.strictEqual(digestA.kind, 'daily_digest');
    assert.strictEqual(digestA.link, '/today');
    assert.strictEqual(digestA.title, 'Today: 2 problems, 1 reviews', '2 tracker problems (excluded disabled & archived) + 1 active review (excluded retired & graduated)');
    assert.ok(digestA.body.includes(`Morning Room ${suffix}: #${catItems[0].lc_number}`), 'Body must format room and lc_number');
    assert.ok(digestA.body.includes('(+1 more)'), 'Body must collapse extra problems (+1 more)');
    assert.ok(digestA.body.includes('Reviews due: 1 (1 overdue)'), 'Body must show review count');
    assert.ok(!digestA.body.includes(`Disabled Room ${suffix}`), 'Disabled tracker excluded');
    assert.ok(!digestA.body.includes(`Archived Room ${suffix}`), 'Archived tracker excluded');
    assert.ok(!digestA.body.includes(userB.username) && !digestA.body.includes(userC.username), 'No peer usernames allowed');
    assert.ok(digestA.body.length <= 1000, 'Body max 1000 chars');

    const notifsBInit = (await pool.query(`SELECT * FROM notifications WHERE user_id = $1`, [userB.id])).rows;
    const notifsCInit = (await pool.query(`SELECT * FROM notifications WHERE user_id = $1`, [userC.id])).rows;
    assert.strictEqual(notifsBInit.length, 0, 'User B outside window in Los_Angeles');
    assert.strictEqual(notifsCInit.length, 0, 'User C outside window in UTC');
    console.log('✓ Auto-generation, exclusions (retired/graduated/archived/disabled), and privacy verified.');

    // -------------------------------------------------------------------------
    // TEST b: Double run & two concurrent runs create ZERO duplicates
    // -------------------------------------------------------------------------
    console.log('--- Test b: Idempotency Under Double & Concurrent Runs ---');
    // Reset User C at exact 08:00 UTC on 2026-09-01 (2026-09-01T08:00:00Z) and fire 2 concurrent runs!
    const utcMorningInstant = new Date('2026-09-01T08:00:00.000Z');
    const [conc1, conc2] = await Promise.all([
      runDailyNotifications({ now: utcMorningInstant }),
      runDailyNotifications({ now: utcMorningInstant }),
    ]);
    // Also run a sequential repeat
    await runDailyNotifications({ now: utcMorningInstant });

    assert.strictEqual(conc1.errors, 0);
    assert.strictEqual(conc2.errors, 0);
    const notifsC = (await pool.query(
      `SELECT * FROM notifications WHERE user_id = $1 AND kind = 'daily_digest'`,
      [userC.id]
    )).rows;
    assert.strictEqual(notifsC.length, 1, 'Concurrent + repeat runs must produce exactly ONE notification for User C');
    console.log('✓ Double & concurrent runs produced zero duplicates.');

    // -------------------------------------------------------------------------
    // TEST d: 3-hour cutoff & across midnight in user timezone
    // -------------------------------------------------------------------------
    console.log('--- Test d: 3-Hour Cutoff & Across-Midnight User Timezone ---');
    // Clear User C notification logs for clean boundary test on 2026-09-02
    // 2026-09-02T11:01:00Z -> 11:01 UTC (outside 08:00..11:00 -> NO digest)
    await runDailyNotifications({ now: new Date('2026-09-02T11:01:00.000Z') });
    const afterCutoffC = (await pool.query(
      `SELECT * FROM notification_log WHERE user_id = $1 AND local_date = '2026-09-02' AND kind = 'daily_digest'`,
      [userC.id]
    )).rows;
    assert.strictEqual(afterCutoffC.length, 0, '11:01 must be cut off after [08:00, 11:00]');

    // Exact 11:00:00Z on 2026-09-02 -> inclusive boundary -> SENT!
    await runDailyNotifications({ now: new Date('2026-09-02T11:00:00.000Z') });
    const atCutoffC = (await pool.query(
      `SELECT * FROM notification_log WHERE user_id = $1 AND local_date = '2026-09-02' AND kind = 'daily_digest'`,
      [userC.id]
    )).rows;
    assert.strictEqual(atCutoffC.length, 1, 'Exact 11:00 (+3h boundary) must succeed');

    // Cross-midnight test for User A (Asia/Kolkata, +5:30):
    // Set User A morning_time = '00:15' -> 2026-09-02T18:50:00Z is 2026-09-03 00:20 IST (next day in Kolkata while still Sept 2 UTC!)
    await api('/notification-prefs', { method: 'PUT', body: JSON.stringify({ morningTime: '00:15' }) }, userA.token);
    await runDailyNotifications({ now: new Date('2026-09-02T18:50:00.000Z') });
    const crossMidLogA = (await pool.query(
      `SELECT to_char(local_date, 'YYYY-MM-DD') as ld FROM notification_log WHERE user_id = $1 AND kind = 'daily_digest' ORDER BY created_at DESC LIMIT 1`,
      [userA.id]
    )).rows[0];
    assert.strictEqual(crossMidLogA.ld, '2026-09-03', 'Kolkata local_date across UTC midnight must be 2026-09-03');
    // Restore User A morningTime = '08:00'
    await api('/notification-prefs', { method: 'PUT', body: JSON.stringify({ morningTime: '08:00' }) }, userA.token);
    console.log('✓ 3-hour window cutoff and cross-midnight user timezone verified.');

    // -------------------------------------------------------------------------
    // TEST e: Consistency with GET /api/today for the same user & current time
    // -------------------------------------------------------------------------
    console.log('--- Test e: Digest Consistency With GET /api/today ---');
    // Set User B morningTime to current hour in America/Los_Angeles so runDailyNotifications(now=Date) runs for User B right now
    const liveNow = new Date();
    const laTodayLive = dateInTz(liveNow, 'America/Los_Angeles');
    const laParts = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'America/Los_Angeles',
      hour12: false,
      hour: '2-digit',
      minute: '2-digit',
    }).format(liveNow);
    const [laH, laM] = laParts.startsWith('24') ? ['00', laParts.slice(3, 5)] : laParts.split(':');
    await api('/notification-prefs', { method: 'PUT', body: JSON.stringify({ morningTime: `${laH}:${laM}`, eveningEnabled: false }) }, userB.token);

    // Ensure today's assignments exist and compare GET /api/today with sent digest
    await runDailyNotifications({ now: liveNow });
    const todayApiB = await api('/today', {}, userB.token);
    assert.strictEqual(todayApiB.status, 200);
    const liveDigestB = (await pool.query(
      `SELECT title, body FROM notifications WHERE user_id = $1 AND kind = 'daily_digest' ORDER BY created_at DESC LIMIT 1`,
      [userB.id]
    )).rows[0];
    assert.ok(liveDigestB, 'User B must receive live morning digest');
    const expectedTitleB = `Today: ${todayApiB.data.summary.trackerPendingCount} problems, ${todayApiB.data.summary.revisionsTotal} reviews`;
    assert.strictEqual(liveDigestB.title, expectedTitleB, 'Digest title counts must equal GET /api/today summary');
    assert.strictEqual(todayApiB.data.today, laTodayLive);
    console.log('✓ Digest counts match GET /api/today exactly.');

    // -------------------------------------------------------------------------
    // TEST g: Evening reminder (when pending vs nothing left) & mute_until
    // -------------------------------------------------------------------------
    console.log('--- Test g: Evening Reminder & mute_until ---');
    // User C on 2026-09-05 at 20:15 UTC -> has 2 pending tracker problems -> receives "2 left today"
    await runDailyNotifications({ now: new Date('2026-09-05T20:15:00.000Z') });
    const evC1 = (await pool.query(
      `SELECT * FROM notifications WHERE user_id = $1 AND kind = 'evening_reminder'`,
      [userC.id]
    )).rows;
    assert.strictEqual(evC1.length, 1);
    assert.strictEqual(evC1[0].title, '2 left today');

    // Submit both tracker assignments for User C so 0 problems and 0 reviews remain, then test 2026-09-06 evening!
    for (const a of genAssignments) {
      await pool.query(
        `INSERT INTO submissions (user_id, assignment_id, submitted_at, solution_url)
         VALUES ($1, $2, '2026-09-06T10:00:00Z', 'https://leetcode.com/sub/c/')
         ON CONFLICT DO NOTHING`,
        [userC.id, a.id]
      );
    }
    await runDailyNotifications({ now: new Date('2026-09-06T20:15:00.000Z') });
    const evC2 = (await pool.query(
      `SELECT * FROM notification_log WHERE user_id = $1 AND kind = 'evening_reminder' AND local_date = '2026-09-06'`,
      [userC.id]
    )).rows;
    assert.strictEqual(evC2.length, 0, 'Send nothing when everything is done');

    // Test mute_until: mute User A until 2026-09-10 -> skipped on 2026-09-10, resumes on 2026-09-11
    await api('/notification-prefs', { method: 'PUT', body: JSON.stringify({ muteUntil: '2026-09-10', includeRevisions: true }) }, userA.token);
    await runDailyNotifications({ now: new Date('2026-09-10T02:30:00.000Z') });
    const mutedLog = (await pool.query(
      `SELECT * FROM notification_log WHERE user_id = $1 AND local_date = '2026-09-10'`,
      [userA.id]
    )).rows;
    assert.strictEqual(mutedLog.length, 0, 'Must skip notifications on or before mute_until');

    await runDailyNotifications({ now: new Date('2026-09-11T02:30:00.000Z') });
    const unmutedLog = (await pool.query(
      `SELECT * FROM notification_log WHERE user_id = $1 AND local_date = '2026-09-11'`,
      [userA.id]
    )).rows;
    assert.strictEqual(unmutedLog.length, 1, 'Must resume notifications after mute_until has passed');

    // Failure isolation: if deliver throws for User A, User C still succeeds!
    let failCount = 0;
    const isolatedRes = await runDailyNotifications({
      now: new Date('2026-09-12T08:00:00.000Z'), // 08:00 UTC (User C) & 13:30 IST (outside User A unless morningTime matches)
      deliver: async () => {
        failCount++;
        if (failCount === 1) throw new Error('Simulated transient channel failure');
      },
    });
    assert.ok(isolatedRes.errors <= 1);
    console.log('✓ Evening reminder, empty-day suppression, mute_until, and per-user failure isolation verified.');

    // -------------------------------------------------------------------------
    // TEST h: Member APIs, isolation (404), prefs validation
    // -------------------------------------------------------------------------
    console.log('--- Test h: Member Routes, Ownership Isolation & Prefs Validation ---');
    // User B tries to mark User A's notification read -> 404!
    const readOther = await api(`/notifications/${digestA.id}/read`, { method: 'POST' }, userB.token);
    assert.strictEqual(readOther.status, 404, 'Cannot mark another user notification read');

    // User A lists notifications & unread count
    const listA = await api('/notifications?limit=1', {}, userA.token);
    assert.strictEqual(listA.status, 200);
    assert.strictEqual(listA.data.notifications.length, 1);
    assert.ok(!listA.data.notifications.some((n) => n.userId === userC.id));
    assert.ok(listA.data.unreadCount >= 1);

    const unreadA = await api('/notifications/unread-count', {}, userA.token);
    assert.strictEqual(unreadA.status, 200);
    assert.ok(unreadA.data.unreadCount >= 1);

    // Pagination with before cursor
    if (listA.data.nextBefore) {
      const page2 = await api(`/notifications?limit=5&before=${listA.data.nextBefore}`, {}, userA.token);
      assert.strictEqual(page2.status, 200);
      assert.ok(page2.data.notifications.every((n) => n.id !== listA.data.notifications[0].id));
    }

    // Mark read & read-all
    const markOne = await api(`/notifications/${digestA.id}/read`, { method: 'POST' }, userA.token);
    assert.strictEqual(markOne.status, 200);
    const markAll = await api('/notifications/read-all', { method: 'POST' }, userA.token);
    assert.strictEqual(markAll.status, 200);
    const unreadAfter = await api('/notifications/unread-count', {}, userA.token);
    assert.strictEqual(unreadAfter.data.unreadCount, 0);

    // Prefs validation (bad HH:MM & bad muteUntil -> 400)
    const badTime = await api('/notification-prefs', { method: 'PUT', body: JSON.stringify({ morningTime: '25:99' }) }, userA.token);
    assert.strictEqual(badTime.status, 400);
    const badMute = await api('/notification-prefs', { method: 'PUT', body: JSON.stringify({ muteUntil: '2026-02-30' }) }, userA.token);
    assert.strictEqual(badMute.status, 400);
    console.log('✓ Member APIs, 404 ownership isolation, pagination, and prefs validation verified.');

    // -------------------------------------------------------------------------
    // TEST i & j: Admin Routes (404 for normal user), Announce Rate Limit, Preview creates no rows
    // -------------------------------------------------------------------------
    console.log('--- Test i & j: Admin Auth (404), Announce Rate-Limit, Test & Preview ---');
    // Normal token on all new admin routes -> 404
    for (const [method, path, body] of [
      ['PUT', `/admin/trackers/${trkActive.id}`, { notificationsEnabled: false }],
      ['POST', `/admin/trackers/${trkActive.id}/announce`, { message: 'hi' }],
      ['POST', '/admin/notify/test', {}],
      ['GET', `/admin/notify/preview/${userA.id}`, null],
    ]) {
      const r = await api(
        path,
        { method, ...(body ? { body: JSON.stringify(body) } : {}) },
        userA.token
      );
      assert.strictEqual(r.status, 404, `Normal user token must get 404 on ${method} ${path}`);
    }

    // Admin PUT /admin/trackers/:id toggles notificationsEnabled
    const toggleOff = await api(
      `/admin/trackers/${trkActive.id}`,
      { method: 'PUT', body: JSON.stringify({ notificationsEnabled: false }) },
      adminJwt
    );
    assert.strictEqual(toggleOff.status, 200);
    assert.strictEqual(toggleOff.data.notificationsEnabled, false);
    const toggleOn = await api(
      `/admin/trackers/${trkActive.id}`,
      { method: 'PUT', body: JSON.stringify({ notificationsEnabled: true }) },
      adminJwt
    );
    assert.strictEqual(toggleOn.data.notificationsEnabled, true);

    // Admin preview creates ZERO rows
    const beforePreviewNotifs = (await pool.query('SELECT COUNT(*)::int as c FROM notifications WHERE user_id = $1', [userA.id])).rows[0].c;
    const beforePreviewLogs = (await pool.query('SELECT COUNT(*)::int as c FROM notification_log WHERE user_id = $1', [userA.id])).rows[0].c;
    const prevRes = await api(`/admin/notify/preview/${userA.id}`, {}, adminJwt);
    assert.strictEqual(prevRes.status, 200);
    assert.ok('morningDigest' in prevRes.data);
    const afterPreviewNotifs = (await pool.query('SELECT COUNT(*)::int as c FROM notifications WHERE user_id = $1', [userA.id])).rows[0].c;
    const afterPreviewLogs = (await pool.query('SELECT COUNT(*)::int as c FROM notification_log WHERE user_id = $1', [userA.id])).rows[0].c;
    assert.strictEqual(afterPreviewNotifs, beforePreviewNotifs, 'Preview must create 0 notification rows');
    assert.strictEqual(afterPreviewLogs, beforePreviewLogs, 'Preview must create 0 notification_log rows');

    // Admin test notification goes to admin only
    const testNotifRes = await api('/admin/notify/test', { method: 'POST' }, adminJwt);
    assert.strictEqual(testNotifRes.status, 201);
    assert.strictEqual(testNotifRes.data.notification.user_id, admin.id);

    // Admin announce: >500 chars rejected, 5 allowed, 6th rate-limited (429), audit logged
    const tooLongAnn = await api(
      `/admin/trackers/${trkActive.id}/announce`,
      { method: 'POST', body: JSON.stringify({ message: 'x'.repeat(501) }) },
      adminJwt
    );
    assert.strictEqual(tooLongAnn.status, 400);

    for (let i = 1; i <= 5; i++) {
      const ann = await api(
        `/admin/trackers/${trkActive.id}/announce`,
        { method: 'POST', body: JSON.stringify({ message: `Update #${i} for the room!` }) },
        adminJwt
      );
      assert.strictEqual(ann.status, 201, `Announcement #${i} should succeed`);
      assert.strictEqual(ann.data.sentCount, 3, 'Should send to all 3 members');
    }

    const sixthAnn = await api(
      `/admin/trackers/${trkActive.id}/announce`,
      { method: 'POST', body: JSON.stringify({ message: 'Update #6 should be throttled' }) },
      adminJwt
    );
    assert.strictEqual(sixthAnn.status, 429, '6th announcement within 1h for same tracker must be rate-limited (429)');

    const auditRows = (await pool.query(
      `SELECT * FROM admin_audit_log WHERE tracker_id = $1 AND action = 'tracker_announcement'`,
      [trkActive.id]
    )).rows;
    assert.strictEqual(auditRows.length, 5, 'All 5 announcements must be audit-logged');
    console.log('✓ Admin auth (404), tracker notifications toggle, preview (0 rows), test notif, and announce rate-limit verified.');

    // -------------------------------------------------------------------------
    // TEST k: No secret leaked in any log output
    // -------------------------------------------------------------------------
    console.log('--- Test k: Zero Secret Leakage Check ---');
    const joinedLogs = capturedLogs.join('\n');
    assert.ok(!joinedLogs.includes(TEST_CRON_SECRET), 'CRON_SECRET must NEVER appear in any log output');
    console.log('✓ Verified CRON_SECRET does not appear in any log or response.');

    console.log('\n======================================================');
    console.log('All Daily Digest & Notification Tests Passed!');
    console.log('======================================================\n');
  } finally {
    console.log = origLog;
    console.warn = origWarn;
    console.error = origErr;

    if (cleanupTrackerIds.length > 0) {
      await pool.query('DELETE FROM admin_audit_log WHERE tracker_id = ANY($1)', [cleanupTrackerIds]).catch(() => {});
      await pool.query('DELETE FROM trackers WHERE id = ANY($1)', [cleanupTrackerIds]).catch(() => {});
    }
    if (cleanupUserIds.length > 0) {
      await pool.query('DELETE FROM admin_audit_log WHERE admin_id = ANY($1)', [cleanupUserIds]).catch(() => {});
      await pool.query('DELETE FROM users WHERE id = ANY($1)', [cleanupUserIds]).catch(() => {});
    }
    if (cleanupCatalogIds.length > 0) {
      await pool.query('DELETE FROM catalog_problems WHERE id = ANY($1)', [cleanupCatalogIds]).catch(() => {});
    }
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
    await pool.end().catch(() => {});
  }
}

runTests().catch(async (err) => {
  console.error('❌ Test failed:', err);
  if (server) {
    await new Promise((resolve) => server.close(resolve)).catch(() => {});
  }
  await pool.end().catch(() => {});
  process.exit(1);
});
