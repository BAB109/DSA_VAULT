/**
 * Test Suite: Discord Room Notifications, Encryption, Security & Opt-In Mentions
 *
 * Uses a mocked fetch — NEVER calls the real Discord API.
 * Designed to pass under TZ=UTC, TZ=Asia/Kolkata, and TZ=America/Los_Angeles.
 */

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import jwt from 'jsonwebtoken';
import { pool } from '../db/pool.js';
import app from './server.js';
import { validateNotifyEncryptionEnv } from './config/env.js';
import {
  decryptWebhookUrl,
  encryptWebhookUrl,
  postDiscordWebhook,
  resetDiscordRateLimitState,
  sanitizeDiscordText,
  validateDiscordWebhookUrl,
} from './services/discord.js';
import { runDailyNotifications } from './services/notifications.js';
import { dateInTz, addDays } from './utils/dates.js';

let server;
let baseUrl;

const TEST_ENC_KEY = crypto.randomBytes(32).toString('base64');
const TEST_CRON_SECRET = 'cron_secret_for_discord_suite_testing_over_32_characters!';

async function api(path, options = {}, token = null, fetchFn = globalThis.fetch) {
  const headers = {
    'Content-Type': 'application/json',
    ...(options.headers || {}),
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetchFn(`${baseUrl}/api${path}`, { ...options, headers });
  const rawText = await res.text();
  let data = null;
  try {
    data = JSON.parse(rawText);
  } catch {
    data = null;
  }
  return { status: res.status, data, rawText };
}

async function registerUser(username, fetchFn) {
  const res = await api('/auth/register', {
    method: 'POST',
    body: JSON.stringify({ username, password: 'Password123!' }),
  }, null, fetchFn);
  assert.strictEqual(res.status, 201, `Failed registering ${username}: ${JSON.stringify(res.data)}`);
  return {
    id: res.data.user.id,
    username: res.data.user.username,
    token: res.data.token,
  };
}

function fakeResponse(status, jsonBody = {}, extra = {}) {
  const hdrMap = {};
  if (extra.retryAfter !== undefined && extra.retryAfter !== null) {
    hdrMap['retry-after'] = String(extra.retryAfter);
  }
  if (extra.headers && typeof extra.headers === 'object') {
    for (const [k, v] of Object.entries(extra.headers)) {
      if (v !== undefined && v !== null) {
        hdrMap[k.toLowerCase()] = String(v);
      }
    }
  }
  return {
    status,
    type: extra.type || 'basic',
    headers: {
      get: (k) => hdrMap[k.toLowerCase()] ?? null,
    },
    json: extra.throwJson
      ? async () => { throw new Error('Unexpected HTML body'); }
      : async () => jsonBody,
  };
}

async function runTests() {
  console.log(`\n======================================================`);
  console.log(`Starting Discord Webhook Notification Tests [TZ=${process.env.TZ || 'system'}]`);
  console.log(`======================================================\n`);

  const origKey = process.env.NOTIFY_ENCRYPTION_KEY;
  const origCron = process.env.CRON_SECRET;
  const origFetch = globalThis.fetch;

  process.env.NOTIFY_ENCRYPTION_KEY = TEST_ENC_KEY;
  process.env.CRON_SECRET = TEST_CRON_SECRET;

  // Bind ephemeral port
  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;

  // Capture logs to verify plaintext webhook URL NEVER appears in logs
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

  const suffix = `${Math.random().toString(36).slice(2, 6)}${Date.now().toString().slice(-4)}`;
  const cleanupUserIds = [];
  const cleanupTrackerIds = [];
  const cleanupCatalogIds = [];

  const SECRET_URL_1 = `https://discord.com/api/webhooks/123456789012345678/SecretTokA_${suffix}_XYZ9876`;
  const SECRET_URL_2 = `https://discordapp.com/api/webhooks/987654321098765432/SecretTokB_${suffix}_UVW4321`;

  try {
    // -------------------------------------------------------------------------
    // Env validation unit checks
    // -------------------------------------------------------------------------
    const prodMissing = validateNotifyEncryptionEnv({}, true);
    assert.strictEqual(prodMissing.valid, false);
    assert.ok(prodMissing.errors.length > 0);

    const prodShort = validateNotifyEncryptionEnv({ NOTIFY_ENCRYPTION_KEY: Buffer.from('short').toString('base64') }, true);
    assert.strictEqual(prodShort.valid, false);

    const devMissing = validateNotifyEncryptionEnv({}, false);
    assert.strictEqual(devMissing.valid, true);
    assert.strictEqual(devMissing.isConfigured, false);
    assert.strictEqual(devMissing.warnings.length, 1);

    const prodValid = validateNotifyEncryptionEnv({ NOTIFY_ENCRYPTION_KEY: TEST_ENC_KEY }, true);
    assert.strictEqual(prodValid.valid, true);
    assert.strictEqual(prodValid.isConfigured, true);

    // -------------------------------------------------------------------------
    // Test a: URL validation + redirect rejection
    // -------------------------------------------------------------------------
    assert.strictEqual(validateDiscordWebhookUrl(SECRET_URL_1), SECRET_URL_1);
    assert.strictEqual(validateDiscordWebhookUrl(SECRET_URL_2), SECRET_URL_2);

    const badUrls = [
      'http://discord.com/api/webhooks/123456789012345678/abc123token',
      'https://evil.com/api/webhooks/123456789012345678/abc123token',
      'https://discord.com.evil.com/api/webhooks/123456789012345678/abc123token',
      'https://user:pass@discord.com/api/webhooks/123456789012345678/abc123token',
      'https://foo@discord.com/api/webhooks/123456789012345678/abc123token',
      'https://discord.com:443/api/webhooks/123456789012345678/abc123token',
      'https://discord.com:8443/api/webhooks/123456789012345678/abc123token',
      'https://discord.com/api/webhooks/123456789012345678/abc123token?wait=true',
      'https://discord.com/api/webhooks/123456789012345678/abc123token#hash',
      'https://discord.com/api/webhooks/123456789012345678/abc123token/slack',
      'https://discord.com/api/webhooks/123456789012345678/abc123token/',
      'https://discord.com/api/webhooks/notdigits/abc123token',
    ];
    for (const u of badUrls) {
      assert.strictEqual(validateDiscordWebhookUrl(u), null, `URL should be rejected: ${u}`);
    }

    // Redirect rejected without following
    let redirectFetchOpts = null;
    const redirectRes = await postDiscordWebhook(
      SECRET_URL_1,
      { content: 'Hello' },
      {
        fetchImpl: async (_url, opts) => {
          redirectFetchOpts = opts;
          return fakeResponse(302, {}, { type: 'opaqueredirect' });
        },
        sleepImpl: async () => {},
      }
    );
    assert.strictEqual(redirectFetchOpts.redirect, 'manual');
    assert.strictEqual(redirectRes.ok, false);
    assert.ok(redirectRes.error.includes('redirect'));

    // -------------------------------------------------------------------------
    // Test b (unit): Encryption round trip & fresh random IV
    // -------------------------------------------------------------------------
    const enc1 = encryptWebhookUrl(SECRET_URL_1);
    const enc2 = encryptWebhookUrl(SECRET_URL_1);
    assert.notStrictEqual(enc1, enc2, 'Each encryption must use a fresh random IV');
    assert.ok(!enc1.includes('SecretTokA'));
    assert.strictEqual(decryptWebhookUrl(enc1), SECRET_URL_1);
    assert.strictEqual(decryptWebhookUrl(enc2), SECRET_URL_1);

    // -------------------------------------------------------------------------
    // Test c: 429 retry once; 401/404 signal disableConfig without throwing
    // -------------------------------------------------------------------------
    let calls429Ok = 0;
    const sleeps = [];
    const retryOkRes = await postDiscordWebhook(
      SECRET_URL_1,
      { content: 'Retry test' },
      {
        fetchImpl: async () => {
          calls429Ok++;
          if (calls429Ok === 1) return fakeResponse(429, { retry_after: 0.25 });
          return fakeResponse(204);
        },
        sleepImpl: async (ms) => { sleeps.push(ms); },
      }
    );
    assert.strictEqual(retryOkRes.ok, true);
    assert.strictEqual(calls429Ok, 2);
    assert.deepStrictEqual(sleeps, [250]);

    let calls429Fail = 0;
    const retryFailRes = await postDiscordWebhook(
      SECRET_URL_1,
      { content: 'Retry fail test' },
      {
        fetchImpl: async () => {
          calls429Fail++;
          return fakeResponse(429, { retry_after: 0.1 });
        },
        sleepImpl: async () => {},
      }
    );
    assert.strictEqual(retryFailRes.ok, false);
    assert.strictEqual(retryFailRes.rateLimited, true);
    assert.strictEqual(calls429Fail, 2, '429 must retry once then give up');

    const res404 = await postDiscordWebhook(
      SECRET_URL_1,
      { content: 'Not found' },
      { fetchImpl: async () => fakeResponse(404), sleepImpl: async () => {} }
    );
    assert.strictEqual(res404.ok, false);
    assert.strictEqual(res404.disableConfig, true);

    const res401 = await postDiscordWebhook(
      SECRET_URL_1,
      { content: 'Unauthorized' },
      { fetchImpl: async () => fakeResponse(401), sleepImpl: async () => {} }
    );
    assert.strictEqual(res401.ok, false);
    assert.strictEqual(res401.disableConfig, true);

    // Test c2: Long Retry-After (>10s), HTML 429 header fallback, exponential backoff, & FIFO queue
    resetDiscordRateLimitState();

    // 1) Long Retry-After (15s) honored up to maxRetryWaitMs (30s) instead of clamping at 10s
    const longSleeps = [];
    let longAttempts = 0;
    const longRes = await postDiscordWebhook(
      SECRET_URL_1,
      { content: 'Long retry_after' },
      {
        maxRetries: 1,
        maxRetryWaitMs: 30000,
        fetchImpl: async () => {
          longAttempts++;
          if (longAttempts === 1) return fakeResponse(429, { retry_after: 15 });
          return fakeResponse(204);
        },
        sleepImpl: async (ms) => { longSleeps.push(ms); },
      }
    );
    assert.strictEqual(longRes.ok, true);
    assert.deepStrictEqual(longSleeps, [15000]);

    // 2) Non-JSON Cloudflare HTML 429 + missing header uses exponential backoff across maxRetries=3
    resetDiscordRateLimitState();
    const expSleeps = [];
    let expAttempts = 0;
    const expRes = await postDiscordWebhook(
      SECRET_URL_1,
      { content: 'Exp backoff' },
      {
        maxRetries: 3,
        baseBackoffMs: 1000,
        fetchImpl: async () => {
          expAttempts++;
          if (expAttempts <= 3) return fakeResponse(429, null, { throwJson: true });
          return fakeResponse(204);
        },
        sleepImpl: async (ms) => { expSleeps.push(ms); },
      }
    );
    assert.strictEqual(expRes.ok, true);
    assert.strictEqual(expAttempts, 4);
    assert.deepStrictEqual(expSleeps, [1000, 2000, 4000]);

    // 3) Per-webhook FIFO queue serializes concurrent requests + proactive X-RateLimit-Remaining: 0 cooldown
    resetDiscordRateLimitState();
    let inFlight = 0;
    let maxInFlight = 0;
    const queueOrder = [];
    const proactiveSleeps = [];
    const q1 = postDiscordWebhook(
      SECRET_URL_1,
      { content: 'First' },
      {
        fetchImpl: async (_url, opts) => {
          inFlight++;
          maxInFlight = Math.max(maxInFlight, inFlight);
          queueOrder.push(JSON.parse(opts.body).content);
          await new Promise((r) => setTimeout(r, 15));
          inFlight--;
          return fakeResponse(204, {}, {
            headers: {
              'x-ratelimit-remaining': '0',
              'x-ratelimit-reset-after': '1.5',
            },
          });
        },
        sleepImpl: async (ms) => { proactiveSleeps.push(ms); },
      }
    );
    const q2 = postDiscordWebhook(
      SECRET_URL_1,
      { content: 'Second' },
      {
        fetchImpl: async (_url, opts) => {
          inFlight++;
          maxInFlight = Math.max(maxInFlight, inFlight);
          queueOrder.push(JSON.parse(opts.body).content);
          inFlight--;
          return fakeResponse(204);
        },
        sleepImpl: async (ms) => { proactiveSleeps.push(ms); },
      }
    );
    const [qr1, qr2] = await Promise.all([q1, q2]);
    assert.strictEqual(qr1.ok && qr2.ok, true);
    assert.strictEqual(maxInFlight, 1, 'Concurrent sends to same webhook must serialize through FIFO queue');
    assert.deepStrictEqual(queueOrder, ['First', 'Second']);
    assert.ok(proactiveSleeps.length === 1 && proactiveSleeps[0] >= 1200 && proactiveSleeps[0] <= 1500, 'Second request must wait for X-RateLimit-Reset-After');
    resetDiscordRateLimitState();

    // -------------------------------------------------------------------------
    // Test d (unit): Neutralization + long message truncation < 2000 chars
    // -------------------------------------------------------------------------
    const sanitized = sanitizeDiscordText('Room @everyone @here <@999999999999999999> *bold* _it_');
    assert.ok(!sanitized.includes('@everyone'), '@everyone must be neutralized');
    assert.ok(!sanitized.includes('@here'), '@here must be neutralized');
    assert.ok(!sanitized.includes('<@999999999999999999>'), '<@id> must be neutralized');
    assert.ok(sanitized.includes('\\*bold\\*'));

    let capturedLongBody = null;
    await postDiscordWebhook(
      SECRET_URL_1,
      {
        content: 'X'.repeat(2500),
        allowedMentionsUsers: ['123456789012345678', 'bad_id', '123456789012345678'],
      },
      {
        fetchImpl: async (_url, opts) => {
          capturedLongBody = JSON.parse(opts.body);
          return fakeResponse(204);
        },
        sleepImpl: async () => {},
      }
    );
    assert.ok(capturedLongBody.content.length < 2000, 'Posted content must stay < 2000 chars');
    assert.strictEqual(capturedLongBody.flags, 4);
    assert.deepStrictEqual(capturedLongBody.allowed_mentions, {
      parse: [],
      users: ['123456789012345678'],
    });

    // -------------------------------------------------------------------------
    // Setup users, trackers & catalog for end-to-end DB + API + Job tests
    // -------------------------------------------------------------------------
    const admin = await registerUser(`dc_adm_${suffix}`, origFetch);
    cleanupUserIds.push(admin.id);
    await pool.query('UPDATE users SET is_admin = true WHERE id = $1', [admin.id]);
    const adminJwt = jwt.sign(
      { sub: admin.id, scope: 'admin' },
      process.env.ADMIN_JWT_SECRET || 'vault_admin_jwt_secret_super_secure_32_chars!',
      { expiresIn: '1h' }
    );

    const userDone = await registerUser(`dc_done_${suffix}`, origFetch);
    cleanupUserIds.push(userDone.id);
    const userPendingOptIn = await registerUser(`dc_pin_${suffix}`, origFetch);
    cleanupUserIds.push(userPendingOptIn.id);
    const userPendingOptOut = await registerUser(`dc_pout_${suffix}`, origFetch);
    cleanupUserIds.push(userPendingOptOut.id);
    const userLateCatchup = await registerUser(`dc_late_${suffix}`, origFetch);
    cleanupUserIds.push(userLateCatchup.id);

    // -------------------------------------------------------------------------
    // Test i: User /api/discord-prefs isolation & validation
    // -------------------------------------------------------------------------
    const initPrefs = await api('/discord-prefs', {}, userPendingOptIn.token, origFetch);
    assert.strictEqual(initPrefs.status, 200);
    assert.deepStrictEqual(initPrefs.data, { discordUserId: null, mentionMe: false });

    const badIdRes = await api(
      '/discord-prefs',
      { method: 'PUT', body: JSON.stringify({ discordUserId: '12345', mentionMe: true }) },
      userPendingOptIn.token,
      origFetch
    );
    assert.strictEqual(badIdRes.status, 400);

    const optInId = '111122223333444455';
    const doneOptInId = '222233334444555566';
    const optOutId = '333344445555666677';
    const catchupUserId = '444455556666777788';

    // userPendingOptIn sets valid ID + mentionMe=true (attempting userId spoof in body still touches own row)
    const putOptIn = await api(
      '/discord-prefs',
      { method: 'PUT', body: JSON.stringify({ userId: userDone.id, discordUserId: optInId, mentionMe: true }) },
      userPendingOptIn.token,
      origFetch
    );
    assert.strictEqual(putOptIn.status, 200);
    assert.deepStrictEqual(putOptIn.data, { discordUserId: optInId, mentionMe: true });

    // Confirm userDone's row was NOT touched by body spoof
    const userDoneCheck = await api('/discord-prefs', {}, userDone.token, origFetch);
    assert.deepStrictEqual(userDoneCheck.data, { discordUserId: null, mentionMe: false });

    // userDone opts in too, but since they already solved today, must NOT be mentioned
    await api('/discord-prefs', { method: 'PUT', body: JSON.stringify({ discordUserId: doneOptInId, mentionMe: true }) }, userDone.token, origFetch);
    // userPendingOptOut saves ID but mentionMe=false -> must NOT be mentioned
    await api('/discord-prefs', { method: 'PUT', body: JSON.stringify({ discordUserId: optOutId, mentionMe: false }) }, userPendingOptOut.token, origFetch);
    // userLateCatchup opts in and still has today unsubmitted (only submitted catch-up) -> MUST be mentioned
    await api('/discord-prefs', { method: 'PUT', body: JSON.stringify({ discordUserId: catchupUserId, mentionMe: true }) }, userLateCatchup.token, origFetch);

    // Configure userPendingOptIn for in-app notification verification (Test k)
    await pool.query(
      `INSERT INTO user_settings (user_id, timezone, timezone_source)
       VALUES ($1, 'America/Los_Angeles', 'user')
       ON CONFLICT (user_id) DO UPDATE SET timezone = 'America/Los_Angeles'`,
      [userPendingOptIn.id]
    );
    // Give userDone an unrelated review problem so we verify private reviews never enter Discord posts
    await pool.query(
      `INSERT INTO problems (
         user_id, title, platform, problem_url, difficulty, solving_status,
         solved_at, source, confidence_level, next_revision_at, revision_status
       ) VALUES ($1, 'Secret Review Problem Title', 'LeetCode', 'https://leetcode.com/problems/secret-review/', 'Hard', 'Unable To Solve', '2026-12-08', 'manual', 1, '2026-12-09', 'active')`,
      [userDone.id]
    );

    // Seed catalog problems (with dangerous @everyone / @here / <@...> in one title!)
    const baseLc = 850000 + Math.floor(Math.random() * 100000);
    const catTitles = [
      `Two Sum @everyone`,
      `Three Sum @here <@999999999999999999>`,
      `Four Sum *markdown*`,
    ];
    for (let i = 0; i < 3; i++) {
      const cRes = await pool.query(
        `INSERT INTO catalog_problems (lc_number, title, slug, difficulty, topic_tags)
         VALUES ($1, $2, $3, 'Medium', ARRAY['Array'])
         RETURNING id`,
        [baseLc + i, catTitles[i], `dc-prob-${baseLc + i}-${suffix}`]
      );
      cleanupCatalogIds.push(cRes.rows[0].id);
    }

    // Main active tracker in America/Los_Angeles
    const laInstantMorning = new Date('2026-12-09T16:30:00Z'); // 08:30 PST in America/Los_Angeles on Dec 9
    const laToday = dateInTz(laInstantMorning, 'America/Los_Angeles'); // 2026-12-09
    const laYesterday = addDays(laToday, -1); // 2026-12-08

    const trkRes = await pool.query(
      `INSERT INTO trackers (name, public_code, timezone, per_day, start_date, created_by, status, notifications_enabled)
       VALUES ($1, $2, 'America/Los_Angeles', 1, $3::date, $4, 'active', true)
       RETURNING id`,
      [`Room @everyone ${suffix}`, `DC1_${suffix.toUpperCase()}`, laYesterday, admin.id]
    );
    const trackerId = trkRes.rows[0].id;
    cleanupTrackerIds.push(trackerId);

    for (let i = 0; i < 3; i++) {
      await pool.query(
        `INSERT INTO tracker_sheet_items (tracker_id, catalog_id, position) VALUES ($1, $2, $3)`,
        [trackerId, cleanupCatalogIds[i], i + 1]
      );
    }

    // Generate yesterday's assignment (Dec 8) right now so userLateCatchup can have a catch-up submission,
    // leaving Dec 9 ungenerated until job/preview runs!
    const yestAssign = await pool.query(
      `INSERT INTO tracker_assignments (tracker_id, assign_date, catalog_id)
       VALUES ($1, $2::date, $3) RETURNING id`,
      [trackerId, laYesterday, cleanupCatalogIds[0]]
    );

    const earlyJoinTs = `${laYesterday}T09:00:00-08:00`;
    const lateJoinTs = `${laToday}T07:00:00-08:00`;
    await pool.query(
      `INSERT INTO tracker_members (tracker_id, user_id, joined_at) VALUES
       ($1, $2, $3::timestamptz),
       ($1, $4, $3::timestamptz),
       ($1, $5, $3::timestamptz),
       ($1, $6, $7::timestamptz)`,
      [trackerId, userDone.id, earlyJoinTs, userPendingOptIn.id, userPendingOptOut.id, userLateCatchup.id, lateJoinTs]
    );

    // -------------------------------------------------------------------------
    // Test i (admin access control) & Admin CRUD + Test b (DB/response/audit leak check)
    // -------------------------------------------------------------------------
    const nonAdminRoutes = [
      ['GET', `/admin/trackers/${trackerId}/discord`],
      ['PUT', `/admin/trackers/${trackerId}/discord`, { webhookUrl: SECRET_URL_1 }],
      ['DELETE', `/admin/trackers/${trackerId}/discord`],
      ['POST', `/admin/trackers/${trackerId}/discord/test`],
      ['GET', `/admin/trackers/${trackerId}/discord/preview`],
    ];
    for (const [method, path, body] of nonAdminRoutes) {
      const r = await api(path, { method, ...(body ? { body: JSON.stringify(body) } : {}) }, userDone.token, origFetch);
      assert.strictEqual(r.status, 404, `Non-admin must get 404 on ${method} ${path}`);
    }

    // Admin validates bad URL on PUT
    const badPut = await api(
      `/admin/trackers/${trackerId}/discord`,
      { method: 'PUT', body: JSON.stringify({ webhookUrl: 'http://discord.com/api/webhooks/123/abc' }) },
      adminJwt,
      origFetch
    );
    assert.strictEqual(badPut.status, 400);

    // Admin saves valid Discord webhook
    const saveRes = await api(
      `/admin/trackers/${trackerId}/discord`,
      {
        method: 'PUT',
        body: JSON.stringify({
          webhookUrl: SECRET_URL_1,
          enabled: true,
          morningTime: '08:00',
          eveningTime: '20:00',
          showProgress: true,
        }),
      },
      adminJwt,
      origFetch
    );
    assert.strictEqual(saveRes.status, 200);
    assert.strictEqual(saveRes.data.configured, true);
    assert.strictEqual(saveRes.data.lastFour, SECRET_URL_1.slice(-4));
    assert.strictEqual(saveRes.data.webhookUrl, undefined);
    assert.ok(!saveRes.rawText.includes('SecretTokA'));

    // Update other settings WITHOUT resending webhookUrl
    const partialPut = await api(
      `/admin/trackers/${trackerId}/discord`,
      { method: 'PUT', body: JSON.stringify({ showProgress: true, eveningTime: '20:00' }) },
      adminJwt,
      origFetch
    );
    assert.strictEqual(partialPut.status, 200);
    assert.strictEqual(partialPut.data.lastFour, SECRET_URL_1.slice(-4));

    const getRes = await api(`/admin/trackers/${trackerId}/discord`, {}, adminJwt, origFetch);
    assert.strictEqual(getRes.status, 200);
    assert.strictEqual(getRes.data.configured, true);
    assert.strictEqual(getRes.data.lastFour, SECRET_URL_1.slice(-4));
    assert.ok(!getRes.rawText.includes('SecretTokA'));

    // Verify DB & Audit logs do NOT contain plaintext URL
    const dbRow = (await pool.query('SELECT * FROM tracker_discord WHERE tracker_id = $1', [trackerId])).rows[0];
    assert.ok(!JSON.stringify(dbRow).includes('SecretTokA'));
    const auditRows = (await pool.query('SELECT * FROM admin_audit_log WHERE tracker_id = $1', [trackerId])).rows;
    assert.ok(!JSON.stringify(auditRows).includes('SecretTokA'));

    // -------------------------------------------------------------------------
    // Test h: Preview route sends NOTHING and leaves Dec 9 ungenerated until job
    // -------------------------------------------------------------------------
    let routeFetches = [];
    globalThis.fetch = async (url, opts) => {
      if (typeof url === 'string' && url.includes('discord')) {
        routeFetches.push({ url, body: opts?.body ? JSON.parse(opts.body) : null });
        return fakeResponse(204);
      }
      return origFetch(url, opts);
    };

    const previewRes = await api(
      `/admin/trackers/${trackerId}/discord/preview?now=${encodeURIComponent(laInstantMorning.toISOString())}`,
      {},
      adminJwt,
      origFetch
    );
    assert.strictEqual(previewRes.status, 200);
    assert.strictEqual(routeFetches.length, 0, 'Preview must send zero Discord requests');
    assert.strictEqual(previewRes.data.localDate, laToday);
    assert.strictEqual(previewRes.data.wouldPostMorning, true);
    assert.ok(previewRes.data.message.includes('Day 2: today\'s problems'));
    assert.ok(!previewRes.data.message.includes('@everyone'));
    assert.ok(!previewRes.data.message.includes('@here'));

    const logsBeforeJob = (await pool.query('SELECT * FROM tracker_notification_log WHERE tracker_id = $1', [trackerId])).rows;
    assert.strictEqual(logsBeforeJob.length, 0, 'Preview must create zero log rows');

    // Test /discord/test endpoint
    const testRouteRes = await api(`/admin/trackers/${trackerId}/discord/test`, { method: 'POST' }, adminJwt, origFetch);
    assert.strictEqual(testRouteRes.status, 200);
    assert.strictEqual(routeFetches.length, 1);
    assert.strictEqual(routeFetches[0].body.content, 'Test message from DSA Vault');
    assert.strictEqual(routeFetches[0].body.flags, 4);
    assert.deepStrictEqual(routeFetches[0].body.allowed_mentions, { parse: [], users: [] });

    globalThis.fetch = origFetch;

    // -------------------------------------------------------------------------
    // Test f, e, d: Morning window, 3-hour cutoff, concurrent + double idempotency,
    //               and generateAssignments in job
    // -------------------------------------------------------------------------
    const sentMorning = [];
    const mockFetch = async (url, opts) => {
      const parsed = JSON.parse(opts.body);
      sentMorning.push({ url, body: parsed });
      return fakeResponse(204);
    };

    // 07:59 PST -> before morning_time 08:00 -> skip!
    const beforeWindowRes = await runDailyNotifications({
      now: new Date('2026-12-09T15:59:00Z'),
      discordFetch: mockFetch,
      discordSleep: async () => {},
    });
    assert.strictEqual(sentMorning.length, 0, '07:59 PST must be outside 08:00+3h window');
    assert.strictEqual(beforeWindowRes.ok, true);

    // 11:01 PST -> past 3-hour cutoff (08:00..11:00) -> skip!
    await runDailyNotifications({
      now: new Date('2026-12-09T19:01:00Z'),
      discordFetch: mockFetch,
      discordSleep: async () => {},
    });
    assert.strictEqual(sentMorning.length, 0, '11:01 PST must be outside +3h cutoff');

    // 08:30 PST -> inside morning window -> generates Dec 9 assignment and posts ONCE under concurrency + double run!
    const concRes = await Promise.all([
      runDailyNotifications({ now: laInstantMorning, discordFetch: mockFetch, discordSleep: async () => {} }),
      runDailyNotifications({ now: laInstantMorning, discordFetch: mockFetch, discordSleep: async () => {} }),
    ]);
    assert.strictEqual(sentMorning.length, 1, 'Concurrent runs must post morning message exactly once');

    await runDailyNotifications({ now: laInstantMorning, discordFetch: mockFetch, discordSleep: async () => {} });
    assert.strictEqual(sentMorning.length, 1, 'Double run must remain idempotent');

    const morningMsg = sentMorning[0].body;
    assert.ok(morningMsg.content.includes(`Day 2: today's problems`), `Expected Day 2 header, got: ${morningMsg.content}`);
    assert.ok(morningMsg.content.includes(`#${baseLc + 1}`), 'Must include generated today assignment');
    assert.ok(morningMsg.content.includes(`https://leetcode.com/problems/dc-prob-${baseLc + 1}-${suffix}/`));
    assert.ok(!morningMsg.content.includes('@everyone'), 'Dynamic text @everyone neutralized');
    assert.ok(!morningMsg.content.includes('@here'), 'Dynamic text @here neutralized');
    assert.ok(!morningMsg.content.includes('<@999999999999999999>'), 'Dynamic <@id> neutralized');
    assert.ok(!morningMsg.content.includes('Secret Review Problem Title'), 'Must not include reviews');
    assert.ok(!morningMsg.content.includes(userDone.username), 'Must not include vault member names');
    assert.deepStrictEqual(morningMsg.allowed_mentions, { parse: [], users: [] });
    assert.strictEqual(morningMsg.flags, 4);
    assert.ok(concRes[0].ok && concRes[1].ok);

    // -------------------------------------------------------------------------
    // Test g, d, e: Evening progress count excludes catch-up & respects mention opt-in
    // -------------------------------------------------------------------------
    const todayAssignRes = await pool.query(
      `SELECT id FROM tracker_assignments WHERE tracker_id = $1 AND assign_date = $2::date`,
      [trackerId, laToday]
    );
    assert.strictEqual(todayAssignRes.rows.length, 1);
    const todayAssignId = todayAssignRes.rows[0].id;

    // userDone submits today's problem (is_catchup=false) -> 1 of 4 submitted
    // userLateCatchup submits YESTERDAY'S problem as catch-up (is_catchup=true) -> must NOT count toward evening progress!
    await pool.query(
      `INSERT INTO submissions (user_id, assignment_id, submitted_at, solution_url, is_catchup) VALUES
       ($1, $2, $3::timestamptz, 'https://leetcode.com/problems/sol-done-today/', false),
       ($4, $5, $3::timestamptz, 'https://leetcode.com/problems/sol-catchup-yest/', true)`,
      [userDone.id, todayAssignId, '2026-12-09T20:00:00Z', userLateCatchup.id, yestAssign.rows[0].id]
    );

    const laInstantEvening = new Date('2026-12-10T04:30:00Z'); // 20:30 PST on Dec 9 in America/Los_Angeles
    const sentEvening = [];
    await runDailyNotifications({
      now: laInstantEvening,
      discordFetch: async (url, opts) => {
        sentEvening.push({ url, body: JSON.parse(opts.body) });
        return fakeResponse(204);
      },
      discordSleep: async () => {},
    });
    assert.strictEqual(sentEvening.length, 1);
    const eveningBody = sentEvening[0].body;
    assert.ok(eveningBody.content.includes('1 of 4 submitted'), `Catch-up must be excluded from count; got: ${eveningBody.content}`);
    assert.ok(!eveningBody.content.includes('2 of 4'), 'Catch-up submission must not count');
    assert.ok(!eveningBody.content.includes('sol-done-today'), 'Must never include solution links');
    assert.ok(!eveningBody.content.includes(userPendingOptIn.username), 'Must never include usernames');
    assert.ok(!eveningBody.content.includes(userDone.username));

    // allowed_mentions.users ONLY has userPendingOptIn & userLateCatchup (NOT userDone, NOT userPendingOptOut!)
    assert.deepStrictEqual(
      [...eveningBody.allowed_mentions.users].sort(),
      [optInId, catchupUserId].sort()
    );
    assert.ok(eveningBody.content.includes(`<@${optInId}>`));
    assert.ok(eveningBody.content.includes(`<@${catchupUserId}>`));
    assert.ok(!eveningBody.content.includes(`<@${doneOptInId}>`));
    assert.ok(!eveningBody.content.includes(`<@${optOutId}>`));

    // -------------------------------------------------------------------------
    // Test c (job integration), f (spacing >= 1s & skips), k (in-app survives Discord failures)
    // -------------------------------------------------------------------------
    // Create 3 extra trackers at morning_time 08:00 in UTC on 2026-12-15:
    // - trkFail404: 404 disables it, logs scrubbed error, never stops trkOk1 / trkOk2 / in-app
    // - trkOk1 & trkOk2: both post -> verify >= 1000ms spacing sleep between sends!
    // - trkArchived, trkNotifDisabled, trkEmptySheet: all skipped!
    const dec15Utc = new Date('2026-12-15T08:30:00Z');
    const dec15Str = '2026-12-15';

    const createSimpleTracker = async (code, { status = 'active', notif = true, withSheet = true, assignToday = true, discordEnabled = true, url = SECRET_URL_2 } = {}) => {
      const r = await pool.query(
        `INSERT INTO trackers (name, public_code, timezone, per_day, start_date, created_by, status, notifications_enabled)
         VALUES ($1, $2, 'UTC', 1, $3::date, $4, $5, $6) RETURNING id`,
        [`Room ${code}`, code, dec15Str, admin.id, status, notif]
      );
      const tid = r.rows[0].id;
      cleanupTrackerIds.push(tid);
      await pool.query(`INSERT INTO tracker_members (tracker_id, user_id) VALUES ($1, $2)`, [tid, userPendingOptIn.id]);
      if (withSheet) {
        await pool.query(`INSERT INTO tracker_sheet_items (tracker_id, catalog_id, position) VALUES ($1, $2, 1)`, [tid, cleanupCatalogIds[0]]);
        if (assignToday) {
          await pool.query(`INSERT INTO tracker_assignments (tracker_id, assign_date, catalog_id) VALUES ($1, $2::date, $3)`, [tid, dec15Str, cleanupCatalogIds[0]]);
        }
      }
      await pool.query(
        `INSERT INTO tracker_discord (tracker_id, webhook_url_enc, enabled, morning_time)
         VALUES ($1, $2, $3, '08:00')`,
        [tid, encryptWebhookUrl(url), discordEnabled]
      );
      return tid;
    };

    const trkFail404Id = await createSimpleTracker(`F404_${suffix.toUpperCase()}`, { url: SECRET_URL_1 });
    const trkOk1Id = await createSimpleTracker(`OK1_${suffix.toUpperCase()}`, { url: SECRET_URL_2 });
    const trkOk2Id = await createSimpleTracker(`OK2_${suffix.toUpperCase()}`, { url: SECRET_URL_2 });
    const trkArchId = await createSimpleTracker(`ARCH_${suffix.toUpperCase()}`, { status: 'archived', url: SECRET_URL_2 });
    const trkOffId = await createSimpleTracker(`NOFF_${suffix.toUpperCase()}`, { notif: false, url: SECRET_URL_2 });
    const trkEmptyId = await createSimpleTracker(`EMP_${suffix.toUpperCase()}`, { withSheet: false, assignToday: false, url: SECRET_URL_2 });
    const trkDiscOffId = await createSimpleTracker(`DOFF_${suffix.toUpperCase()}`, { discordEnabled: false, url: SECRET_URL_2 });

    // Trigger at 2026-12-15T16:30:00Z = 08:30 PST (morning for userPendingOptIn in America/Los_Angeles)
    //Wait: set trkFail404, trkOk1, trkOk2 morning_time or run at 08:30Z + verify in-app at 16:30Z?
    // Even better: run at 08:30Z AND set userPendingOptIn's morning_time = '00:30' (08:30 UTC = 00:30 PST)!
    await pool.query(
      `INSERT INTO user_notification_prefs (user_id, in_app, morning_enabled, morning_time, evening_enabled)
       VALUES ($1, true, true, '00:30', false)
       ON CONFLICT (user_id) DO UPDATE SET morning_time = '00:30', morning_enabled = true, in_app = true`,
      [userPendingOptIn.id]
    );

    const jobSleeps = [];
    const jobCalls = [];
    const jobResult = await runDailyNotifications({
      now: dec15Utc,
      discordFetch: async (url) => {
        jobCalls.push(url);
        if (url === SECRET_URL_1) {
          // Include secret url inside simulated thrown/status to ensure scrub!
          return fakeResponse(404);
        }
        return fakeResponse(204);
      },
      discordSleep: async (ms) => { jobSleeps.push(ms); },
    });

    assert.strictEqual(jobResult.ok, true);
    assert.ok(jobResult.morningSent >= 1, 'In-app digest must still succeed even when Discord fails');
    assert.strictEqual(jobCalls.length, 3, 'Only the 3 eligible trackers should call fetch (skips archived/notif-off/empty/discord-off)');
    assert.ok(jobSleeps.filter((ms) => ms >= 1000).length >= 2, 'Posts across multiple trackers must space >= 1000ms');

    // Verify 404 disabled trkFail404Id & did not touch trkOk1Id
    const f404After = (await pool.query('SELECT enabled FROM tracker_discord WHERE tracker_id = $1', [trkFail404Id])).rows[0];
    assert.strictEqual(f404After.enabled, false, '404 must auto-disable tracker_discord.enabled');
    const ok1After = (await pool.query('SELECT enabled FROM tracker_discord WHERE tracker_id = $1', [trkOk1Id])).rows[0];
    assert.strictEqual(ok1After.enabled, true);

    const f404Log = (await pool.query('SELECT status, error FROM tracker_notification_log WHERE tracker_id = $1', [trkFail404Id])).rows[0];
    assert.strictEqual(f404Log.status, 'failed');
    assert.ok(!f404Log.error.includes('SecretTokA'), 'Error stored in log must never contain webhook URL');

    // Skipped trackers have 0 log rows
    const skipLogs = (await pool.query(
      'SELECT tracker_id FROM tracker_notification_log WHERE tracker_id = ANY($1)',
      [[trkArchId, trkOffId, trkEmptyId, trkDiscOffId]]
    )).rows;
    assert.strictEqual(skipLogs.length, 0);

    // -------------------------------------------------------------------------
    // Test j: Deleting tracker cascades tracker_discord & tracker_notification_log
    // -------------------------------------------------------------------------
    await pool.query('DELETE FROM trackers WHERE id = $1', [trkOk2Id]);
    const cascadeTd = (await pool.query('SELECT 1 FROM tracker_discord WHERE tracker_id = $1', [trkOk2Id])).rows;
    const cascadeLog = (await pool.query('SELECT 1 FROM tracker_notification_log WHERE tracker_id = $1', [trkOk2Id])).rows;
    assert.strictEqual(cascadeTd.length, 0, 'Deleting tracker must cascade tracker_discord');
    assert.strictEqual(cascadeLog.length, 0, 'Deleting tracker must cascade tracker_notification_log');

    // Assert NO captured log ever contained any secret token
    for (const line of capturedLogs) {
      assert.ok(!line.includes('SecretTokA'), `Captured log leaked SECRET_URL_1: ${line}`);
      assert.ok(!line.includes('SecretTokB'), `Captured log leaked SECRET_URL_2: ${line}`);
    }

    console.log('✅ All Discord Notification, Encryption & Security tests passed!');
  } finally {
    console.log = origLog;
    console.warn = origWarn;
    console.error = origErr;
    globalThis.fetch = origFetch;
    if (origKey === undefined) delete process.env.NOTIFY_ENCRYPTION_KEY;
    else process.env.NOTIFY_ENCRYPTION_KEY = origKey;
    if (origCron === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = origCron;

    if (cleanupTrackerIds.length > 0) {
      await pool.query('DELETE FROM trackers WHERE id = ANY($1)', [cleanupTrackerIds]).catch(() => {});
    }
    if (cleanupUserIds.length > 0) {
      await pool.query('DELETE FROM users WHERE id = ANY($1)', [cleanupUserIds]).catch(() => {});
    }
    if (cleanupCatalogIds.length > 0) {
      await pool.query('DELETE FROM catalog_problems WHERE id = ANY($1)', [cleanupCatalogIds]).catch(() => {});
    }
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
    await pool.end();
  }
}

runTests()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('❌ Test failed:', err);
    process.exit(1);
  });
