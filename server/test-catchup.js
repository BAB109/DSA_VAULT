/**
 * Test Suite: Late-Joiner Catch-Up & Admin counts_from
 *
 * Designed to pass under TZ=UTC, TZ=Asia/Kolkata, and TZ=America/Los_Angeles.
 */

import assert from 'node:assert/strict';
import http from 'node:http';
import jwt from 'jsonwebtoken';
import { pool } from '../db/pool.js';
import app from './server.js';
import { getTodayInTimezone } from './routes/trackers.js';
import { addDays, dateInTz } from './utils/dates.js';
import { getTodaySummary } from './services/todayService.js';
import { buildDigestPayload, buildEveningPayload } from './services/notifications.js';
import { formatShortMonthDay, pickCappedRevisionDate } from './services/trackerBackfillService.js';

let server;
let baseUrl;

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
  console.log(`Starting Late-Joiner Catch-Up Tests [TZ=${process.env.TZ || 'system'}]`);
  console.log(`======================================================\n`);

  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;

  const suffix = `${Math.random().toString(36).slice(2, 6)}${Date.now().toString().slice(-4)}`;
  const cleanupUserIds = [];
  const cleanupTrackerIds = [];
  const cleanupCatalogIds = [];

  try {
    // 1. Setup users (admin + early joiner Alice + late joiner Bob)
    const admin = await registerUser(`cu_adm_${suffix}`);
    cleanupUserIds.push(admin.id);
    await pool.query('UPDATE users SET is_admin = true WHERE id = $1', [admin.id]);
    const adminSecret = process.env.ADMIN_JWT_SECRET || 'vault_admin_jwt_secret_super_secure_32_chars!';
    const adminJwt = jwt.sign(
      { sub: admin.id, scope: 'admin' },
      adminSecret,
      { expiresIn: '1h' }
    );

    const alice = await registerUser(`cu_ali_${suffix}`);
    cleanupUserIds.push(alice.id);
    const bob = await registerUser(`cu_bob_${suffix}`);
    cleanupUserIds.push(bob.id);

    // Match Alice & Bob user timezones to tracker timezone so /api/today & digest align cleanly
    const trackerTz = 'Asia/Kolkata';
    await pool.query(
      `INSERT INTO user_settings (user_id, timezone, timezone_source)
       VALUES ($1, $3, 'user'), ($2, $3, 'user')
       ON CONFLICT (user_id) DO UPDATE SET timezone = EXCLUDED.timezone`,
      [alice.id, bob.id, trackerTz]
    );

    // 2. Seed catalog problems (108 problems so we can also verify the 100-item catch-up cap)
    const baseLc = 750000 + Math.floor(Math.random() * 100000);
    const catalogIds = [];
    for (let i = 0; i < 108; i++) {
      const catRes = await pool.query(
        `INSERT INTO catalog_problems (lc_number, title, slug, difficulty, topic_tags)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING id`,
        [
          baseLc + i,
          `Catchup Problem ${i + 1} ${suffix}`,
          `catchup-prob-${baseLc + i}-${suffix}`,
          i % 3 === 0 ? 'Easy' : i % 3 === 1 ? 'Medium' : 'Hard',
          ['Array'],
        ]
      );
      catalogIds.push(catRes.rows[0].id);
      cleanupCatalogIds.push(catRes.rows[0].id);
    }

    // 3. Create main 5-day tracker (startDate = 4 days ago .. today)
    const todayStr = getTodayInTimezone(trackerTz);
    const startDate = addDays(todayStr, -4); // Day 0 .. Day 4 (5 days total)

    const trkRes = await pool.query(
      `INSERT INTO trackers (name, public_code, timezone, per_day, start_date, created_by, status)
       VALUES ($1, $2, $3, 1, $4::date, $5, 'active')
       RETURNING id`,
      [`Catchup Room ${suffix}`, `CU_${suffix.toUpperCase()}`, trackerTz, startDate, admin.id]
    );
    const trackerId = trkRes.rows[0].id;
    cleanupTrackerIds.push(trackerId);

    // Sheet has 5 items
    for (let i = 0; i < 5; i++) {
      await pool.query(
        `INSERT INTO tracker_sheet_items (tracker_id, catalog_id, position)
         VALUES ($1, $2, $3)`,
        [trackerId, catalogIds[i], i + 1]
      );
    }

    // Pre-generate 5 assignments (day -4, -3, -2, -1, 0)
    const assignments = [];
    for (let i = 0; i < 5; i++) {
      const assignDate = addDays(startDate, i);
      const aRes = await pool.query(
        `INSERT INTO tracker_assignments (tracker_id, assign_date, catalog_id)
         VALUES ($1, $2::date, $3)
         RETURNING id, assign_date::text AS assign_date, catalog_id`,
        [trackerId, assignDate, catalogIds[i]]
      );
      assignments.push(aRes.rows[0]);
    }

    // Alice joined at startDate; Bob joined TODAY (late joiner!)
    const aliceJoinTs = `${startDate}T09:00:00+05:30`;
    await pool.query(
      `INSERT INTO tracker_members (tracker_id, user_id, joined_at)
       VALUES ($1, $2, $3::timestamptz), ($1, $4, CURRENT_TIMESTAMP)`,
      [trackerId, alice.id, aliceJoinTs, bob.id]
    );

    // Alice submits day -4, day -3, day -2, day -1 on-time (streak = 4), and ALSO submits today (day 0) -> Alice spoiler link exists
    for (let i = 0; i < 5; i++) {
      const subTs = `${assignments[i].assign_date}T12:00:00+05:30`;
      await pool.query(
        `INSERT INTO submissions (user_id, assignment_id, submitted_at, solution_url, is_catchup)
         VALUES ($1, $2, $3::timestamptz, $4, false)`,
        [alice.id, assignments[i].id, subTs, `https://leetcode.com/problems/alice-sol-${i}/`]
      );
    }

    // Add catalogIds[0] to Bob's library already so we test myLibrary linking in /catchup
    const bobExistingProbRes = await pool.query(
      `INSERT INTO problems (
         user_id, title, platform, problem_url, difficulty, solving_status,
         solved_at, catalog_id, source, confidence_level, next_revision_at, revision_status
       ) VALUES ($1, $2, 'LeetCode', $3, 'Easy', 'Solved Independently', $4::date, $5, 'manual', 2, $6::date, 'active')
       RETURNING id`,
      [
        bob.id,
        `Catchup Problem 1 ${suffix}`,
        `https://leetcode.com/problems/catchup-prob-${baseLc}-${suffix}/`,
        addDays(todayStr, -10),
        catalogIds[0],
        addDays(todayStr, 2),
      ]
    );
    const bobExistingProbId = bobExistingProbRes.rows[0].id;

    // -------------------------------------------------------------------------
    // Test 1: /pending, /today, /catchup & spoiler rule for late joiner Bob
    // -------------------------------------------------------------------------
    const bobPendingRes = await api(`/trackers/${trackerId}/pending`, {}, bob.token);
    assert.strictEqual(bobPendingRes.status, 200);
    assert.strictEqual(bobPendingRes.data.pending.length, 0, 'Late joiner should have 0 pending problems');

    const bobTodayRes = await api(`/trackers/${trackerId}/today`, {}, bob.token);
    assert.strictEqual(bobTodayRes.status, 200);
    assert.strictEqual(bobTodayRes.data.assignments.length, 1, 'Late joiner should see today assignment');
    const aliceStatusBeforeSubmit = bobTodayRes.data.assignments[0].membersStatus.find((m) => m.userId === alice.id);
    assert.strictEqual(aliceStatusBeforeSubmit.done, true);
    assert.strictEqual(aliceStatusBeforeSubmit.solutionUrl, undefined, 'Spoiler rule: peer link hidden before submit');

    const bobCatchupRes = await api(`/trackers/${trackerId}/catchup`, {}, bob.token);
    assert.strictEqual(bobCatchupRes.status, 200);
    assert.strictEqual(bobCatchupRes.data.effectiveStart, todayStr);
    assert.strictEqual(bobCatchupRes.data.totalCount, 4, '4 earlier problems should be in catch-up');
    assert.strictEqual(bobCatchupRes.data.catchup.length, 4);

    // Verify chronological order & no peer data leaked
    const dates = bobCatchupRes.data.catchup.map((c) => c.assignDate);
    assert.deepStrictEqual(dates, [...dates].sort(), 'Catch-up items must be chronological');
    for (const item of bobCatchupRes.data.catchup) {
      assert.strictEqual(item.membersStatus, undefined, 'Catch-up must never expose peer membersStatus');
      assert.strictEqual(item.submission, undefined);
      assert.ok(item.assignmentId && item.assignDate && item.title && item.difficulty);
    }
    assert.strictEqual(
      bobCatchupRes.data.catchup[0].myLibrary?.problemId,
      bobExistingProbId,
      'Catch-up must include myLibrary link when catalog problem exists in library'
    );
    assert.strictEqual(bobCatchupRes.data.catchup[1].myLibrary, null);

    // -------------------------------------------------------------------------
    // Test 2: Stats before & after catch-up submission (stats & streak unchanged)
    // -------------------------------------------------------------------------
    const membersBeforeRes = await api(`/trackers/${trackerId}/members`, {}, bob.token);
    assert.strictEqual(membersBeforeRes.status, 200);
    const aliceBefore = membersBeforeRes.data.find((m) => m.userId === alice.id);
    const bobBefore = membersBeforeRes.data.find((m) => m.userId === bob.id);

    assert.strictEqual(aliceBefore.released, 5);
    assert.strictEqual(aliceBefore.submitted, 5);
    assert.strictEqual(aliceBefore.streak, 5);
    assert.strictEqual(aliceBefore.catchupTotal, 0);
    assert.strictEqual(aliceBefore.catchupDone, 0);

    assert.strictEqual(bobBefore.released, 1);
    assert.strictEqual(bobBefore.submitted, 0);
    assert.strictEqual(bobBefore.onTime, 0);
    assert.strictEqual(bobBefore.late, 0);
    assert.strictEqual(bobBefore.pending, 0);
    assert.strictEqual(bobBefore.completionPct, 0);
    assert.strictEqual(bobBefore.streak, 0);
    assert.strictEqual(bobBefore.catchupTotal, 4);
    assert.strictEqual(bobBefore.catchupDone, 0);

    // Bob submits catch-up #2 (not yet in library -> should create library problem & schedule revision!)
    const catchupSubRes = await api(
      `/trackers/${trackerId}/assignments/${assignments[1].id}/submit`,
      {
        method: 'POST',
        body: JSON.stringify({ solutionUrl: 'https://leetcode.com/submissions/detail/999001/' }),
      },
      bob.token
    );
    assert.strictEqual(catchupSubRes.status, 201);
    assert.strictEqual(catchupSubRes.data.isCatchup, true);
    assert.strictEqual(catchupSubRes.data.submission.is_catchup, true);
    assert.strictEqual(catchupSubRes.data.libraryCreated, true);
    assert.ok(catchupSubRes.data.nextRevisionAt, 'Catch-up submit should still schedule library revision');
    assert.strictEqual(catchupSubRes.data.onTime, undefined, 'No on-time/late label for catch-up');
    assert.strictEqual(catchupSubRes.data.late, undefined);

    // Check GET /api/problems/:id trackerHistory marks isCatchup: true and isLate: false
    const probDetailRes = await api(`/problems/${catchupSubRes.data.submission.problem_id}`, {}, bob.token);
    assert.strictEqual(probDetailRes.status, 200);
    const th = probDetailRes.data.trackerHistory?.[0];
    assert.ok(th, 'Problem detail should include tracker_history entry');
    assert.strictEqual(th.isCatchup, true);
    assert.strictEqual(th.isLate, false);

    // Bob submits catch-up #1 (existing library row) with revise=true -> existing row stays untouched
    const catchupExistingSubRes = await api(
      `/trackers/${trackerId}/assignments/${assignments[0].id}/submit`,
      {
        method: 'POST',
        body: JSON.stringify({ solutionUrl: 'https://leetcode.com/submissions/detail/999002/' }),
      },
      bob.token
    );
    assert.strictEqual(catchupExistingSubRes.status, 201);
    assert.strictEqual(catchupExistingSubRes.data.isCatchup, true);
    assert.strictEqual(catchupExistingSubRes.data.libraryCreated, false);
    assert.strictEqual(catchupExistingSubRes.data.nextRevisionAt, addDays(todayStr, 2));

    // Verify member stats after 2 catch-up submissions: core stats & streak UNCHANGED, catchupDone = 2
    const membersAfterCatchup = await api(`/trackers/${trackerId}/members`, {}, bob.token);
    const bobAfterCatchup = membersAfterCatchup.data.find((m) => m.userId === bob.id);
    assert.strictEqual(bobAfterCatchup.released, 1, 'catch-up must not change released');
    assert.strictEqual(bobAfterCatchup.submitted, 0, 'catch-up must not change submitted');
    assert.strictEqual(bobAfterCatchup.onTime, 0, 'catch-up must not change onTime');
    assert.strictEqual(bobAfterCatchup.late, 0, 'catch-up must not change late');
    assert.strictEqual(bobAfterCatchup.pending, 0, 'catch-up must not change pending');
    assert.strictEqual(bobAfterCatchup.completionPct, 0, 'catch-up must not change completionPct');
    assert.strictEqual(bobAfterCatchup.streak, 0, 'catch-up must not extend streak');
    assert.strictEqual(bobAfterCatchup.catchupTotal, 4);
    assert.strictEqual(bobAfterCatchup.catchupDone, 2);

    // Catch-up list should now have only the remaining 2 unsubmitted earlier problems
    const bobCatchupAfter = await api(`/trackers/${trackerId}/catchup`, {}, bob.token);
    assert.strictEqual(bobCatchupAfter.status, 200);
    assert.strictEqual(bobCatchupAfter.data.totalCount, 2);

    // Verify unsubmitted catch-up problems do NOT break Bob's streak when Bob solves today on time!
    const bobTodaySub = await api(
      `/trackers/${trackerId}/assignments/${assignments[4].id}/submit`,
      {
        method: 'POST',
        body: JSON.stringify({ solutionUrl: 'https://leetcode.com/submissions/detail/999003/', revise: false }),
      },
      bob.token
    );
    assert.strictEqual(bobTodaySub.status, 201);
    assert.strictEqual(bobTodaySub.data.isCatchup, false);
    assert.strictEqual(bobTodaySub.data.revisionStatus, 'retired');

    const membersAfterToday = await api(`/trackers/${trackerId}/members`, {}, bob.token);
    const bobAfterToday = membersAfterToday.data.find((m) => m.userId === bob.id);
    assert.strictEqual(bobAfterToday.released, 1);
    assert.strictEqual(bobAfterToday.submitted, 1);
    assert.strictEqual(bobAfterToday.onTime, 1);
    assert.strictEqual(bobAfterToday.completionPct, 100);
    assert.strictEqual(bobAfterToday.streak, 1, 'Remaining catch-up items must never break streak');

    // Now Bob has submitted today -> Alice's today link IS visible (normal spoiler rule intact)
    const bobTodayAfterRes = await api(`/trackers/${trackerId}/today`, {}, bob.token);
    const aliceStatusAfterSubmit = bobTodayAfterRes.data.assignments[0].membersStatus.find((m) => m.userId === alice.id);
    assert.strictEqual(aliceStatusAfterSubmit.solutionUrl, 'https://leetcode.com/problems/alice-sol-4/');

    // -------------------------------------------------------------------------
    // Test 3: Today summary & morning/evening digest exclude catch-up
    // -------------------------------------------------------------------------
    // Bob currently has today done (1), 2 unsubmitted catch-up items, 1 upcoming revision (+5/+2/+1 days? Wait: assignments[1] created nextRevisionAt > today, assignments[0] is +2 days).
    // Give Bob an active revision due today so digest builds cleanly
    await pool.query(
      `UPDATE problems SET next_revision_at = $1::date WHERE id = $2`,
      [todayStr, bobExistingProbId]
    );
    const bobTodaySummary = await getTodaySummary(bob.id, new Date());
    assert.strictEqual(bobTodaySummary.summary.trackerPendingCount, 0, '/api/today must exclude catch-up from trackerPendingCount');
    assert.strictEqual(bobTodaySummary.summary.catchupAvailableCount, 2, '/api/today reports catchupAvailableCount separately');
    assert.strictEqual(
      bobTodaySummary.trackerItems.every((it) => it.assignDate >= todayStr),
      true,
      '/api/today must exclude catch-up items'
    );

    const morningPayload = buildDigestPayload(bobTodaySummary, { includeRevisions: true });
    assert.ok(morningPayload, 'Morning digest builds when revisions due');
    assert.ok(morningPayload.title.startsWith('Today: 0 problems, '), `Morning N problems excludes catch-up: ${morningPayload.title}`);
    assert.ok(morningPayload.body.includes('Catch-up available: 2'), 'Morning digest includes neutral Catch-up available line');

    const eveningPayload = buildEveningPayload(bobTodaySummary, { includeRevisions: true });
    assert.ok(eveningPayload, 'Evening reminder builds for pending revision');
    assert.ok(!eveningPayload.body.toLowerCase().includes('catch-up'), 'Evening reminder must ignore catch-up');

    // Reset revision date so it doesn't interfere
    await pool.query(`UPDATE problems SET next_revision_at = $1::date WHERE id = $2`, [addDays(todayStr, 2), bobExistingProbId]);

    // -------------------------------------------------------------------------
    // Test 4: Admin PUT /api/admin/trackers/:id/members/:userId (countsFrom)
    // -------------------------------------------------------------------------
    // Non-admin cannot access admin endpoint
    const nonAdminPut = await api(
      `/admin/trackers/${trackerId}/members/${bob.id}`,
      { method: 'PUT', body: JSON.stringify({ countsFrom: addDays(todayStr, -1) }) },
      bob.token
    );
    assert.strictEqual(nonAdminPut.status, 404);

    // Invalid calendar date rejected
    const badDateRes = await api(
      `/admin/trackers/${trackerId}/members/${bob.id}`,
      { method: 'PUT', body: JSON.stringify({ countsFrom: '2025-02-30' }) },
      adminJwt
    );
    assert.strictEqual(badDateRes.status, 400);

    // Before tracker.start_date rejected
    const beforeStartRes = await api(
      `/admin/trackers/${trackerId}/members/${bob.id}`,
      { method: 'PUT', body: JSON.stringify({ countsFrom: addDays(startDate, -1) }) },
      adminJwt
    );
    assert.strictEqual(beforeStartRes.status, 400);

    // After todayInTrackerTz rejected
    const futureRes = await api(
      `/admin/trackers/${trackerId}/members/${bob.id}`,
      { method: 'PUT', body: JSON.stringify({ countsFrom: addDays(todayStr, 1) }) },
      adminJwt
    );
    assert.strictEqual(futureRes.status, 400);

    // Valid countsFrom set to startDate + 2 (= today - 2):
    // assignments[0], assignments[1] remain catch-up (already submitted by Bob -> catchupTotal=2, catchupDone=2)
    // assignments[2] (today-2), assignments[3] (today-1) move into Pending!
    // assignments[4] (today) stays Today (done)!
    const newCountsFrom = addDays(startDate, 2);
    const setCountsRes = await api(
      `/admin/trackers/${trackerId}/members/${bob.id}`,
      { method: 'PUT', body: JSON.stringify({ countsFrom: newCountsFrom }) },
      adminJwt
    );
    assert.strictEqual(setCountsRes.status, 200);
    assert.strictEqual(setCountsRes.data.countsFrom, newCountsFrom);
    assert.strictEqual(setCountsRes.data.effectiveStart, newCountsFrom);
    assert.strictEqual(setCountsRes.data.member.released, 3);
    assert.strictEqual(setCountsRes.data.member.pending, 2);
    assert.strictEqual(setCountsRes.data.member.submitted, 1);
    assert.strictEqual(setCountsRes.data.member.catchupTotal, 2);
    assert.strictEqual(setCountsRes.data.member.catchupDone, 2);

    // Verify tracker detail & /my expose countsFrom & effectiveStart
    const bobTrackerDetail = await api(`/trackers/${trackerId}`, {}, bob.token);
    assert.strictEqual(bobTrackerDetail.data.countsFrom, newCountsFrom);
    assert.strictEqual(bobTrackerDetail.data.effectiveStart, newCountsFrom);

    const bobMyTrackers = await api('/trackers/my', {}, bob.token);
    const bobMyEntry = bobMyTrackers.data.trackers.find((t) => t.id === trackerId);
    assert.strictEqual(bobMyEntry.countsFrom, newCountsFrom);
    assert.strictEqual(bobMyEntry.effectiveStart, newCountsFrom);

    // Verify /pending and /catchup reflect new effectiveStart
    const bobPendingAfterCounts = await api(`/trackers/${trackerId}/pending`, {}, bob.token);
    assert.strictEqual(bobPendingAfterCounts.data.pending.length, 2);
    const bobCatchupAfterCounts = await api(`/trackers/${trackerId}/catchup`, {}, bob.token);
    assert.strictEqual(bobCatchupAfterCounts.data.totalCount, 0);

    // Verify audit log recorded update_member_counts_from
    const auditRes = await pool.query(
      `SELECT action, details FROM admin_audit_log WHERE tracker_id = $1 AND action = 'update_member_counts_from'`,
      [trackerId]
    );
    assert.strictEqual(auditRes.rows.length, 1);
    assert.strictEqual(auditRes.rows[0].details.countsFrom, newCountsFrom);

    // Reset countsFrom back to null -> restores join date
    const resetRes = await api(
      `/admin/trackers/${trackerId}/members/${bob.id}`,
      { method: 'PUT', body: JSON.stringify({ countsFrom: null }) },
      adminJwt
    );
    assert.strictEqual(resetRes.status, 200);
    assert.strictEqual(resetRes.data.countsFrom, null);
    assert.strictEqual(resetRes.data.effectiveStart, todayStr);
    assert.strictEqual(resetRes.data.member.released, 1);
    assert.strictEqual(resetRes.data.member.pending, 0);
    assert.strictEqual(resetRes.data.member.catchupTotal, 4);
    assert.strictEqual(resetRes.data.member.catchupDone, 2);

    // -------------------------------------------------------------------------
    // Test 5: 100-item cap on GET /api/trackers/:id/catchup
    // -------------------------------------------------------------------------
    const capStartDate = addDays(todayStr, -105);
    const capTrkRes = await pool.query(
      `INSERT INTO trackers (name, public_code, timezone, per_day, start_date, created_by, status)
       VALUES ($1, $2, 'UTC', 1, $3::date, $4, 'active')
       RETURNING id`,
      [`Cap Room ${suffix}`, `CAP_${suffix.toUpperCase()}`, capStartDate, admin.id]
    );
    const capTrackerId = capTrkRes.rows[0].id;
    cleanupTrackerIds.push(capTrackerId);

    for (let i = 0; i < 105; i++) {
      const aDate = addDays(capStartDate, i);
      await pool.query(
        `INSERT INTO tracker_assignments (tracker_id, assign_date, catalog_id) VALUES ($1, $2::date, $3)`,
        [capTrackerId, aDate, catalogIds[i]]
      );
    }
    await pool.query(
      `INSERT INTO tracker_members (tracker_id, user_id, joined_at) VALUES ($1, $2, CURRENT_TIMESTAMP)`,
      [capTrackerId, bob.id]
    );

    const capCatchupRes = await api(`/trackers/${capTrackerId}/catchup`, {}, bob.token);
    assert.strictEqual(capCatchupRes.status, 200);
    assert.strictEqual(capCatchupRes.data.totalCount, 105);
    assert.strictEqual(capCatchupRes.data.catchup.length, 100, 'Catch-up list must cap at 100 items');
    assert.strictEqual(capCatchupRes.data.catchup[0].assignDate, capStartDate);
    assert.strictEqual(capCatchupRes.data.catchup[99].assignDate, addDays(capStartDate, 99));

    // -------------------------------------------------------------------------
    // Test 6: Catch-up daily_revision_goal capping, Case b, normal submit & isolation
    // -------------------------------------------------------------------------
    const carol = await registerUser(`cu_car_${suffix}`);
    cleanupUserIds.push(carol.id);
    const carolUserTz = 'America/Los_Angeles';
    const carolTrackerTz = 'Asia/Kolkata';
    await pool.query(
      `INSERT INTO user_settings (user_id, timezone, timezone_source, daily_revision_goal, interval_stage_1)
       VALUES ($1, $2, 'user', 3, 1)
       ON CONFLICT (user_id) DO UPDATE SET
         timezone = EXCLUDED.timezone,
         daily_revision_goal = EXCLUDED.daily_revision_goal,
         interval_stage_1 = EXCLUDED.interval_stage_1`,
      [carol.id, carolUserTz]
    );

    const carolTodayUser = getTodayInTimezone(carolUserTz);
    const carolTodayTracker = getTodayInTimezone(carolTrackerTz);
    const carolIdealDate = addDays(carolTodayUser, 1);

    // Create tracker with 11 Medium assignments BEFORE carol's join date (catch-up) + 1 assignment TODAY (normal)
    const spikeStartDate = addDays(carolTodayTracker, -11);
    const spikeTrkRes = await pool.query(
      `INSERT INTO trackers (name, public_code, timezone, per_day, start_date, created_by, status)
       VALUES ($1, $2, $3, 1, $4::date, $5, 'active')
       RETURNING id`,
      [`Spike Room ${suffix}`, `SPK_${suffix.toUpperCase()}`, carolTrackerTz, spikeStartDate, admin.id]
    );
    const spikeTrackerId = spikeTrkRes.rows[0].id;
    cleanupTrackerIds.push(spikeTrackerId);

    // Use fresh Medium catalog problems (index 1 mod 3 or explicit inserts)
    const spikeCatalogIds = [];
    for (let i = 0; i < 12; i++) {
      const catRes = await pool.query(
        `INSERT INTO catalog_problems (lc_number, title, slug, difficulty, topic_tags)
         VALUES ($1, $2, $3, 'Medium', ARRAY['Array'])
         RETURNING id`,
        [baseLc + 2000 + i, `Spike Medium ${i + 1} ${suffix}`, `spike-med-${baseLc + 2000 + i}-${suffix}`]
      );
      spikeCatalogIds.push(catRes.rows[0].id);
      cleanupCatalogIds.push(catRes.rows[0].id);
    }

    const spikeAssignments = [];
    for (let i = 0; i < 12; i++) {
      const aDate = addDays(spikeStartDate, i); // 0..10 are < carolTodayTracker; 11 === carolTodayTracker
      const aRes = await pool.query(
        `INSERT INTO tracker_assignments (tracker_id, assign_date, catalog_id)
         VALUES ($1, $2::date, $3)
         RETURNING id, assign_date::text AS assign_date, catalog_id`,
        [spikeTrackerId, aDate, spikeCatalogIds[i]]
      );
      spikeAssignments.push(aRes.rows[0]);
    }

    await pool.query(
      `INSERT INTO tracker_members (tracker_id, user_id, joined_at) VALUES ($1, $2, CURRENT_TIMESTAMP)`,
      [spikeTrackerId, carol.id]
    );

    // Seed existing load for Carol on carolIdealDate:
    // - 1 active problem due on carolIdealDate (counts toward goal 3 -> 2 slots left)
    // - 3 retired problems due on carolIdealDate (must be IGNORED)
    // - 5 active problems for Alice due on carolIdealDate (other user's load must be IGNORED)
    await pool.query(
      `INSERT INTO problems (
         user_id, title, platform, problem_url, difficulty, solving_status,
         solved_at, source, confidence_level, next_revision_at, revision_status
       ) VALUES
         ($1, 'Existing Active Carol', 'LeetCode', 'https://leetcode.com/problems/existing-active-carol/', 'Medium', 'Not Rated', $2::date, 'manual', 1, $3::date, 'active'),
         ($1, 'Retired Carol 1', 'LeetCode', 'https://leetcode.com/problems/retired-c-1/', 'Medium', 'Not Rated', $2::date, 'manual', 1, $3::date, 'retired'),
         ($1, 'Retired Carol 2', 'LeetCode', 'https://leetcode.com/problems/retired-c-2/', 'Medium', 'Not Rated', $2::date, 'manual', 1, $3::date, 'retired'),
         ($1, 'Retired Carol 3', 'LeetCode', 'https://leetcode.com/problems/retired-c-3/', 'Medium', 'Not Rated', $2::date, 'manual', 1, $3::date, 'retired')`,
      [carol.id, carolTodayUser, carolIdealDate]
    );
    for (let j = 0; j < 5; j++) {
      await pool.query(
        `INSERT INTO problems (
           user_id, title, platform, problem_url, difficulty, solving_status,
           solved_at, source, confidence_level, next_revision_at, revision_status
         ) VALUES ($1, $2, 'LeetCode', $3, 'Medium', 'Not Rated', $4::date, 'manual', 1, $5::date, 'active')`,
        [alice.id, `Alice Load ${j}`, `https://leetcode.com/problems/alice-load-${j}-${suffix}/`, carolTodayUser, carolIdealDate]
      );
    }

    // Submit 9 catch-up problems sequentially for Carol (daily_revision_goal = 3)
    const scheduledDates = [];
    const expectedIdealShort = formatShortMonthDay(carolIdealDate);
    for (let i = 0; i < 9; i++) {
      const subRes = await api(
        `/trackers/${spikeTrackerId}/assignments/${spikeAssignments[i].id}/submit`,
        {
          method: 'POST',
          body: JSON.stringify({ solutionUrl: `https://leetcode.com/submissions/detail/7700${i}/`, revise: true }),
        },
        carol.token
      );
      assert.strictEqual(subRes.status, 201);
      assert.strictEqual(subRes.data.isCatchup, true);
      assert.ok(subRes.data.nextRevisionAt >= carolIdealDate, 'Scheduled date must never be earlier than idealDate');
      scheduledDates.push(subRes.data.nextRevisionAt);

      if (i < 2) {
        // First 2 fill remaining slots (2 & 3) on carolIdealDate
        assert.strictEqual(subRes.data.nextRevisionAt, carolIdealDate);
        assert.strictEqual(subRes.data.scheduleReason, null);
      } else {
        // Subsequent submissions overflow cleanly into +1, +2, +3 days
        const expectedDayOffset = Math.floor((i - 2) / 3) + 1;
        const expectedDate = addDays(carolIdealDate, expectedDayOffset);
        assert.strictEqual(subRes.data.nextRevisionAt, expectedDate);
        assert.strictEqual(
          subRes.data.scheduleReason,
          `moved from ${expectedIdealShort} to ${formatShortMonthDay(expectedDate)}: 3 reviews already due`
        );
      }
    }

    // Verify no day has > 3 active reviews for Carol across carolIdealDate..+14
    const carolLoadCheck = await pool.query(
      `SELECT to_char(next_revision_at, 'YYYY-MM-DD') AS rev_date, COUNT(*)::int AS cnt
       FROM problems
       WHERE user_id = $1 AND revision_status = 'active' AND next_revision_at IS NOT NULL
       GROUP BY rev_date
       ORDER BY rev_date ASC`,
      [carol.id]
    );
    for (const row of carolLoadCheck.rows) {
      assert.ok(row.cnt <= 3, `Carol day ${row.rev_date} exceeded goal=3 (got ${row.cnt})`);
    }
    assert.strictEqual(scheduledDates.filter((d) => d === carolIdealDate).length, 2);
    assert.strictEqual(scheduledDates.filter((d) => d === addDays(carolIdealDate, 1)).length, 3);
    assert.strictEqual(scheduledDates.filter((d) => d === addDays(carolIdealDate, 2)).length, 3);
    assert.strictEqual(scheduledDates.filter((d) => d === addDays(carolIdealDate, 3)).length, 1);

    // Case b: existing unscheduled tracker problem row (source='tracker', next_revision_at IS NULL) initialized by catch-up submit
    await pool.query(
      `INSERT INTO problems (
         user_id, title, platform, problem_url, difficulty, solving_status,
         solved_at, catalog_id, source, confidence_level, next_revision_at, revision_status
       ) VALUES ($1, $2, 'LeetCode', $3, 'Medium', 'Not Rated', $4::date, $5, 'tracker', NULL, NULL, 'active')`,
      [carol.id, `Spike Medium 10 ${suffix}`, `https://leetcode.com/problems/spike-med-${baseLc + 2009}-${suffix}/`, carolTodayUser, spikeCatalogIds[9]]
    );
    const caseBCatchupRes = await api(
      `/trackers/${spikeTrackerId}/assignments/${spikeAssignments[9].id}/submit`,
      {
        method: 'POST',
        body: JSON.stringify({ solutionUrl: 'https://leetcode.com/submissions/detail/770099/', revise: true }),
      },
      carol.token
    );
    assert.strictEqual(caseBCatchupRes.status, 201);
    assert.strictEqual(caseBCatchupRes.data.isCatchup, true);
    assert.strictEqual(caseBCatchupRes.data.libraryCreated, false);
    assert.strictEqual(caseBCatchupRes.data.nextRevisionAt, addDays(carolIdealDate, 3));
    assert.strictEqual(
      caseBCatchupRes.data.scheduleReason,
      `moved from ${expectedIdealShort} to ${formatShortMonthDay(addDays(carolIdealDate, 3))}: 3 reviews already due`
    );

    // Normal submit today (spikeAssignments[11], assignDate === carolTodayTracker): NOT catch-up -> unaffected by cap!
    const normalSubmitRes = await api(
      `/trackers/${spikeTrackerId}/assignments/${spikeAssignments[11].id}/submit`,
      {
        method: 'POST',
        body: JSON.stringify({ solutionUrl: 'https://leetcode.com/submissions/detail/770111/', revise: true }),
      },
      carol.token
    );
    assert.strictEqual(normalSubmitRes.status, 201);
    assert.strictEqual(normalSubmitRes.data.isCatchup, false);
    assert.strictEqual(
      normalSubmitRes.data.nextRevisionAt,
      carolIdealDate,
      'Normal submit must land on idealDate regardless of daily_revision_goal'
    );
    assert.strictEqual(normalSubmitRes.data.scheduleReason, null);

    // -------------------------------------------------------------------------
    // Test 7: 14-day horizon bound + 23:30 / 00:30 local boundary determinism
    // -------------------------------------------------------------------------
    const fullLoadMap = {};
    for (let off = 0; off <= 14; off++) {
      fullLoadMap[addDays('2026-12-09', off)] = 3;
    }
    const capped14 = pickCappedRevisionDate({
      baseDate: '2026-12-09',
      dayLoad: { ...fullLoadMap },
      dailyGoal: 3,
      maxAheadDays: 14,
    });
    assert.strictEqual(capped14.scheduledDate, addDays('2026-12-09', 14), 'Never pushes beyond 14 days ahead');
    assert.ok(capped14.scheduledDate >= '2026-12-09', 'Never moves earlier than idealDate');
    assert.strictEqual(capped14.reason, 'moved from Dec 9 to Dec 23: 3 reviews already due');

    // Boundary instants: 23:30 local vs 00:30 local in Asia/Kolkata and America/Los_Angeles
    const boundaryCases = [
      {
        label: 'Asia/Kolkata',
        tz: 'Asia/Kolkata',
        lateNightUtc: '2026-12-09T18:00:00Z', // 23:30 IST on Dec 9 -> ideal Dec 10 (full -> moves Dec 11)
        earlyMorningUtc: '2026-12-09T19:00:00Z', // 00:30 IST on Dec 10 -> ideal Dec 11 (free -> stays Dec 11)
      },
      {
        label: 'America/Los_Angeles',
        tz: 'America/Los_Angeles',
        lateNightUtc: '2026-12-10T07:30:00Z', // 23:30 PST on Dec 9 -> ideal Dec 10 (full -> moves Dec 11)
        earlyMorningUtc: '2026-12-10T08:30:00Z', // 00:30 PST on Dec 10 -> ideal Dec 11 (free -> stays Dec 11)
      },
    ];
    for (const bc of boundaryCases) {
      const solvedLate = dateInTz(new Date(bc.lateNightUtc), bc.tz);
      const solvedEarly = dateInTz(new Date(bc.earlyMorningUtc), bc.tz);
      assert.strictEqual(solvedLate, '2026-12-09', `${bc.label} 23:30 must resolve to Dec 9`);
      assert.strictEqual(solvedEarly, '2026-12-10', `${bc.label} 00:30 must flip to Dec 10`);

      const boundaryLoad = { '2026-12-10': 3 };
      const latePick = pickCappedRevisionDate({
        baseDate: addDays(solvedLate, 1),
        dayLoad: { ...boundaryLoad },
        dailyGoal: 3,
        maxAheadDays: 14,
      });
      assert.strictEqual(latePick.scheduledDate, '2026-12-11');
      assert.strictEqual(latePick.moved, true);
      assert.strictEqual(latePick.reason, 'moved from Dec 10 to Dec 11: 3 reviews already due');

      const earlyPick = pickCappedRevisionDate({
        baseDate: addDays(solvedEarly, 1),
        dayLoad: { ...boundaryLoad },
        dailyGoal: 3,
        maxAheadDays: 14,
      });
      assert.strictEqual(earlyPick.scheduledDate, '2026-12-11');
      assert.strictEqual(earlyPick.moved, false);
      assert.strictEqual(earlyPick.reason, null);
    }

    console.log('✅ All Catch-Up, daily_revision_goal Capping & counts_from tests passed!');
  } finally {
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

runTests().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
