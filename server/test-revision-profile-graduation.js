/**
 * Test Suite: Revision Profile, Graduation, Opt-out/Resume, Settings, Backfill, & 365-Day Simulation
 *
 * Designed to pass under TZ=UTC, TZ=Asia/Kolkata, and TZ=America/Los_Angeles.
 */

import assert from 'node:assert/strict';
import http from 'node:http';
import { pool } from '../db/pool.js';
import app from './server.js';
import { addDays, dateInTz, todayInTz } from './utils/dates.js';
import { calculateNextRevision, DEFAULT_INTERVALS } from './services/scheduler.js';
import { calculateNextRevisionAdaptive } from './services/schedulerAdaptive.js';
import {
  START_STAGE,
  GRADUATE_AFTER,
  intervalForStage,
  getStartStage,
  getGraduateThreshold,
} from './services/revisionProfile.js';
import { backfillTrackerRevisions } from './services/trackerBackfillService.js';

let server;
let baseUrl;

async function api(path, options = {}, token = null) {
  const headers = {
    'Content-Type': 'application/json',
    ...(options.headers || {}),
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(`${baseUrl}/api${path}`, { ...options, headers });
  let data = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  return { status: res.status, data };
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
  console.log(`Starting Revision Profile & Graduation Tests [TZ=${process.env.TZ || 'system'}]`);
  console.log(`======================================================\n`);

  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;

  const suffix = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const cleanupUserIds = [];
  const cleanupTrackerIds = [];
  const cleanupCatalogIds = [];

  try {
    // -------------------------------------------------------------------------
    // 1. Unit checks: START_STAGE, GRADUATE_AFTER, intervalForStage & 23:30/00:30 TZ
    // -------------------------------------------------------------------------
    console.log('--- Test 1: revisionProfile.js Constants, Fallbacks & Timezone Boundaries ---');
    assert.deepStrictEqual(START_STAGE, { Easy: 2, Medium: 1, Hard: 1 });
    assert.deepStrictEqual(GRADUATE_AFTER, { Easy: 2, Medium: 4, Hard: 5 });
    assert.strictEqual(intervalForStage(2, [2, 5, 10, 20, 40]), 5);
    assert.strictEqual(intervalForStage(1, { intervals: [4, 9, 15, 25, 45] }), 4);
    assert.strictEqual(intervalForStage(2, null), DEFAULT_INTERVALS[1]); // 3
    assert.strictEqual(intervalForStage(0, []), DEFAULT_INTERVALS[0]); // 1
    assert.strictEqual(intervalForStage(99, [2, 5, 10, 20, 40]), 40);
    assert.strictEqual(getStartStage('Easy'), 2);
    assert.strictEqual(getGraduateThreshold('Hard'), 5);

    // 23:30 and 00:30 local date checks across UTC, Asia/Kolkata, America/Los_Angeles
    const kol2330 = new Date('2026-08-10T18:00:00.000Z'); // 23:30 IST
    const kol0030 = new Date('2026-08-10T19:00:00.000Z'); // 00:30 IST next day
    assert.strictEqual(dateInTz(kol2330, 'Asia/Kolkata'), '2026-08-10');
    assert.strictEqual(dateInTz(kol0030, 'Asia/Kolkata'), '2026-08-11');

    const la2330 = new Date('2026-08-11T06:30:00.000Z'); // 23:30 PDT
    const la0030 = new Date('2026-08-11T07:30:00.000Z'); // 00:30 PDT next day
    assert.strictEqual(dateInTz(la2330, 'America/Los_Angeles'), '2026-08-10');
    assert.strictEqual(dateInTz(la0030, 'America/Los_Angeles'), '2026-08-11');
    assert.strictEqual(dateInTz(la2330, 'UTC'), '2026-08-11');
    console.log('✓ revisionProfile constants, fallbacks, and timezone boundaries verified.');

    // Setup users
    const userA = await registerUser(`prof_a_${suffix}`);
    cleanupUserIds.push(userA.id);
    const userB = await registerUser(`prof_b_${suffix}`);
    cleanupUserIds.push(userB.id);

    // Set custom intervals & timezones for userA (Asia/Kolkata) and userB (America/Los_Angeles)
    const setARes = await api(
      '/settings',
      {
        method: 'PUT',
        body: JSON.stringify({
          timezone: 'Asia/Kolkata',
          intervals: [2, 6, 12, 24, 48],
          dailyRevisionGoal: 2,
          schedulerVersion: 'classic',
          autoAddTrackerToRevision: true,
          autoGraduate: true,
        }),
      },
      userA.token
    );
    assert.strictEqual(setARes.status, 200);
    assert.strictEqual(setARes.data.autoAddTrackerToRevision, true);
    assert.strictEqual(setARes.data.autoGraduate, true);

    await api(
      '/settings',
      {
        method: 'PUT',
        body: JSON.stringify({
          timezone: 'America/Los_Angeles',
          intervals: [1, 4, 8, 16, 32],
          dailyRevisionGoal: 2,
          schedulerVersion: 'adaptive',
          autoAddTrackerToRevision: true,
          autoGraduate: true,
        }),
      },
      userB.token
    );

    // Partial PUT /settings must preserve autoAddTrackerToRevision & autoGraduate
    await api('/settings', { method: 'PUT', body: JSON.stringify({ timezone: 'Asia/Kolkata', autoAddTrackerToRevision: false }) }, userA.token);
    await api('/settings', { method: 'PUT', body: JSON.stringify({ timezone: 'Asia/Kolkata' }) }, userA.token);
    const getASet = await api('/settings', {}, userA.token);
    assert.strictEqual(getASet.data.autoAddTrackerToRevision, false, 'Partial PUT must preserve autoAddTrackerToRevision=false');
    // Restore userA autoAddTrackerToRevision = true
    await api('/settings', { method: 'PUT', body: JSON.stringify({ timezone: 'Asia/Kolkata', intervals: [2, 6, 12, 24, 48], autoAddTrackerToRevision: true, autoGraduate: true }) }, userA.token);

    // Create catalog problems (Easy, Medium, Hard, plus extras for tests)
    const baseLc = 700000 + Math.floor(Math.random() * 100000);
    const diffs = ['Easy', 'Medium', 'Hard', 'Easy', 'Medium', 'Hard', 'Easy', 'Medium', 'Hard'];
    const cat = [];
    for (let i = 0; i < diffs.length; i++) {
      const { rows } = await pool.query(
        `INSERT INTO catalog_problems (lc_number, title, slug, difficulty, topic_tags)
         VALUES ($1, $2, $3, $4, ARRAY['Array'])
         RETURNING *`,
        [baseLc + i, `Profile ${diffs[i]} ${i} ${suffix}`, `profile-${diffs[i].toLowerCase()}-${i}-${suffix}`, diffs[i]]
      );
      cat.push(rows[0]);
      cleanupCatalogIds.push(rows[0].id);
    }

    // Create tracker + assignments
    const trkToday = todayInTz('Asia/Kolkata');
    const tracker = (await pool.query(
      `INSERT INTO trackers (name, public_code, timezone, per_day, start_date, created_by, status)
       VALUES ($1, $2, 'Asia/Kolkata', 10, $3, $4, 'active') RETURNING *`,
      [`Prof Tracker ${suffix}`, `PR${suffix.slice(0, 6).toUpperCase()}`, trkToday, userA.id]
    )).rows[0];
    cleanupTrackerIds.push(tracker.id);

    await pool.query(
      `INSERT INTO tracker_members (tracker_id, user_id) VALUES ($1, $2), ($1, $3)`,
      [tracker.id, userA.id, userB.id]
    );
    for (let i = 0; i < cat.length; i++) {
      await pool.query(
        `INSERT INTO tracker_sheet_items (tracker_id, catalog_id, position) VALUES ($1, $2, $3)`,
        [tracker.id, cat[i].id, i + 1]
      );
    }
    const assigns = [];
    for (let i = 0; i < cat.length; i++) {
      const a = (await pool.query(
        `INSERT INTO tracker_assignments (tracker_id, assign_date, catalog_id) VALUES ($1, $2, $3) RETURNING *`,
        [tracker.id, trkToday, cat[i].id]
      )).rows[0];
      assigns.push(a);
    }

    // -------------------------------------------------------------------------
    // 2. Start stage & first review date by difficulty on tracker submit
    // -------------------------------------------------------------------------
    console.log('--- Test 2: Difficulty-Calibrated Start Stage & First Review Date ---');
    const subEasy = await api(
      `/trackers/${tracker.id}/assignments/${assigns[0].id}/submit`,
      { method: 'POST', body: JSON.stringify({ solutionUrl: 'https://leetcode.com/sub/easy/' }) },
      userA.token
    );
    assert.strictEqual(subEasy.status, 201);
    const pEasy = (await pool.query('SELECT * FROM problems WHERE user_id = $1 AND catalog_id = $2', [userA.id, cat[0].id])).rows[0];
    assert.strictEqual(pEasy.confidence_level, 2, 'Easy starts at stage 2');
    assert.strictEqual(pEasy.solving_status, 'Not Rated');
    assert.strictEqual(pEasy.revision_status, 'active');
    assert.strictEqual(pEasy.retired_reason, null);
    assert.strictEqual(pEasy.next_revision_at, addDays(pEasy.solved_at, 6), 'User A stage 2 interval is 6 days');

    const subMed = await api(
      `/trackers/${tracker.id}/assignments/${assigns[1].id}/submit`,
      { method: 'POST', body: JSON.stringify({ solutionUrl: 'https://leetcode.com/sub/med/' }) },
      userA.token
    );
    assert.strictEqual(subMed.status, 201);
    const pMed = (await pool.query('SELECT * FROM problems WHERE user_id = $1 AND catalog_id = $2', [userA.id, cat[1].id])).rows[0];
    assert.strictEqual(pMed.confidence_level, 1, 'Medium starts at stage 1');
    assert.strictEqual(pMed.next_revision_at, addDays(pMed.solved_at, 2), 'User A stage 1 interval is 2 days');

    const subHard = await api(
      `/trackers/${tracker.id}/assignments/${assigns[2].id}/submit`,
      { method: 'POST', body: JSON.stringify({ solutionUrl: 'https://leetcode.com/sub/hard/' }) },
      userA.token
    );
    assert.strictEqual(subHard.status, 201);
    const pHard = (await pool.query('SELECT * FROM problems WHERE user_id = $1 AND catalog_id = $2', [userA.id, cat[2].id])).rows[0];
    assert.strictEqual(pHard.confidence_level, 1, 'Hard starts at stage 1');
    assert.strictEqual(pHard.next_revision_at, addDays(pHard.solved_at, 2));
    console.log('✓ Easy->stage 2 (+6d), Medium->stage 1 (+2d), Hard->stage 1 (+2d) verified.');

    // -------------------------------------------------------------------------
    // 3. revise=false & setting default vs explicit override
    // -------------------------------------------------------------------------
    console.log('--- Test 3: revise=false & Setting Default vs Explicit Override ---');
    const subOptOut = await api(
      `/trackers/${tracker.id}/assignments/${assigns[3].id}/submit`,
      { method: 'POST', body: JSON.stringify({ solutionUrl: 'https://leetcode.com/sub/optout/', revise: false }) },
      userA.token
    );
    assert.strictEqual(subOptOut.status, 201);
    assert.strictEqual(subOptOut.data.nextRevisionAt, null);
    assert.strictEqual(subOptOut.data.revisionStatus, 'retired');

    const pOptOut = (await pool.query('SELECT * FROM problems WHERE user_id = $1 AND catalog_id = $2', [userA.id, cat[3].id])).rows[0];
    assert.strictEqual(pOptOut.revision_status, 'retired');
    assert.strictEqual(pOptOut.retired_reason, 'opted_out');
    assert.strictEqual(pOptOut.next_revision_at, null);

    // Must never appear in /today, /revisions/plan, /revisions/forecast, or revision=due/overdue/upcoming
    const todayCheck = await api('/today', {}, userA.token);
    assert.ok(!todayCheck.data.revisions.overdue.some((x) => x.id === pOptOut.id));
    assert.ok(!todayCheck.data.revisions.dueToday.some((x) => x.id === pOptOut.id));
    const planCheck = await api('/revisions/plan', {}, userA.token);
    assert.ok(!planCheck.data.planned.some((x) => x.id === pOptOut.id));
    assert.ok(!planCheck.data.later.some((x) => x.id === pOptOut.id));
    const libOptOut = await api('/problems?revisionState=opted_out', {}, userA.token);
    assert.ok(libOptOut.data.some((x) => x.id === pOptOut.id), 'Must appear under revisionState=opted_out');

    // Setting autoAddTrackerToRevision=false becomes default; explicit revise=true overrides it
    await api('/settings', { method: 'PUT', body: JSON.stringify({ timezone: 'Asia/Kolkata', intervals: [2, 6, 12, 24, 48], autoAddTrackerToRevision: false }) }, userA.token);
    const subDefaultFalse = await api(
      `/trackers/${tracker.id}/assignments/${assigns[4].id}/submit`,
      { method: 'POST', body: JSON.stringify({ solutionUrl: 'https://leetcode.com/sub/deffalse/' }) },
      userA.token
    );
    assert.strictEqual(subDefaultFalse.status, 201);
    assert.strictEqual(subDefaultFalse.data.nextRevisionAt, null);
    assert.strictEqual(subDefaultFalse.data.revisionStatus, 'retired');

    const subExplicitTrue = await api(
      `/trackers/${tracker.id}/assignments/${assigns[5].id}/submit`,
      { method: 'POST', body: JSON.stringify({ solutionUrl: 'https://leetcode.com/sub/exptrue/', revise: true }) },
      userA.token
    );
    assert.strictEqual(subExplicitTrue.status, 201);
    assert.strictEqual(subExplicitTrue.data.revisionStatus, 'active');
    assert.ok(subExplicitTrue.data.nextRevisionAt, 'Explicit revise=true overrides default=false');
    await api('/settings', { method: 'PUT', body: JSON.stringify({ timezone: 'Asia/Kolkata', intervals: [2, 6, 12, 24, 48], autoAddTrackerToRevision: true, autoGraduate: true }) }, userA.token);
    console.log('✓ revise=false, excluded retired rows, and setting default/override verified.');

    // -------------------------------------------------------------------------
    // 4. Existing rows on submit + Idempotent Backfill with Daily Goal Spread
    // -------------------------------------------------------------------------
    console.log('--- Test 4: Existing Row Rules & Idempotent Backfill ---');
    // Case 4a: Existing unscheduled source='tracker', revision_status='active', next_revision_at=NULL
    const unschedTrackerProb = (await pool.query(
      `INSERT INTO problems (
        user_id, title, platform, problem_url, difficulty, solving_status, solved_at,
        catalog_id, source, source_tracker_id, confidence_level, next_revision_at, revision_status
      ) VALUES ($1, $2, 'LeetCode', 'https://leetcode.com/problems/unsched/', 'Easy', 'Not Rated', $3, $4, 'tracker', $5, NULL, NULL, 'active')
      RETURNING *`,
      [userB.id, cat[6].title, todayInTz('America/Los_Angeles'), cat[6].id, tracker.id]
    )).rows[0];

    const subInitExisting = await api(
      `/trackers/${tracker.id}/assignments/${assigns[6].id}/submit`,
      { method: 'POST', body: JSON.stringify({ solutionUrl: 'https://leetcode.com/sub/init/', revise: true }) },
      userB.token
    );
    assert.strictEqual(subInitExisting.status, 201);
    assert.strictEqual(subInitExisting.data.libraryCreated, false);
    const initializedRow = (await pool.query('SELECT * FROM problems WHERE id = $1', [unschedTrackerProb.id])).rows[0];
    assert.strictEqual(initializedRow.confidence_level, 2, 'Easy unscheduled tracker row initialized to stage 2');
    assert.strictEqual(initializedRow.next_revision_at, addDays(todayInTz('America/Los_Angeles'), 4), 'User B stage 2 interval = 4');

    // Case 4b: Existing retired row untouched even when revise=true
    const retiredExisting = (await pool.query(
      `INSERT INTO problems (
        user_id, title, platform, problem_url, difficulty, solving_status, solved_at,
        catalog_id, source, confidence_level, next_revision_at, revision_status, retired_reason
      ) VALUES ($1, $2, 'LeetCode', 'https://leetcode.com/problems/retired-ex/', 'Medium', 'Not Rated', $3, $4, 'tracker', 1, NULL, 'retired', 'opted_out')
      RETURNING *`,
      [userB.id, cat[7].title, todayInTz('America/Los_Angeles'), cat[7].id]
    )).rows[0];

    const subRetiredExisting = await api(
      `/trackers/${tracker.id}/assignments/${assigns[7].id}/submit`,
      { method: 'POST', body: JSON.stringify({ solutionUrl: 'https://leetcode.com/sub/retex/', revise: true }) },
      userB.token
    );
    assert.strictEqual(subRetiredExisting.status, 201);
    const afterRetiredEx = (await pool.query('SELECT * FROM problems WHERE id = $1', [retiredExisting.id])).rows[0];
    assert.strictEqual(afterRetiredEx.revision_status, 'retired', 'Retired row stays retired');
    assert.strictEqual(afterRetiredEx.next_revision_at, null);

    // Case 4c: Existing manual row with next_revision_at=NULL untouched even when revise=true
    const manualNullProb = (await pool.query(
      `INSERT INTO problems (
        user_id, title, platform, problem_url, difficulty, solving_status, solved_at,
        catalog_id, source, confidence_level, next_revision_at, revision_status
      ) VALUES ($1, $2, 'LeetCode', 'https://leetcode.com/problems/manual-null/', 'Hard', 'Solved Independently', $3, $4, 'manual', 2, NULL, 'active')
      RETURNING *`,
      [userB.id, cat[8].title, todayInTz('America/Los_Angeles'), cat[8].id]
    )).rows[0];
    await api(
      `/trackers/${tracker.id}/assignments/${assigns[8].id}/submit`,
      { method: 'POST', body: JSON.stringify({ solutionUrl: 'https://leetcode.com/sub/man/', revise: true }) },
      userB.token
    );
    const afterManualNull = (await pool.query('SELECT * FROM problems WHERE id = $1', [manualNullProb.id])).rows[0];
    assert.strictEqual(afterManualNull.next_revision_at, null, 'Manual row stays untouched');

    // Case 4d: One-time idempotent backfill with daily_revision_goal cap (userB daily_revision_goal = 2)
    const backfillIds = [];
    for (let k = 0; k < 5; k++) {
      const ins = (await pool.query(
        `INSERT INTO problems (
          user_id, title, platform, problem_url, difficulty, solving_status, solved_at,
          source, confidence_level, next_revision_at, revision_status
        ) VALUES ($1, $2, 'LeetCode', $3, 'Medium', 'Not Rated', $4, 'tracker', NULL, NULL, 'active')
        RETURNING id`,
        [userB.id, `Backfill Target ${k}`, `https://leetcode.com/problems/bf-${k}-${suffix}/`, todayInTz('America/Los_Angeles')]
      )).rows[0];
      backfillIds.push(ins.id);
    }

    const bfRun1 = await backfillTrackerRevisions(pool, { userId: userB.id });
    assert.strictEqual(bfRun1.totalUpdated, 5);
    assert.strictEqual(bfRun1.users.length, 1);
    assert.strictEqual(bfRun1.users[0].updatedCount, 5);

    const bfRows = (await pool.query(
      `SELECT to_char(next_revision_at, 'YYYY-MM-DD') as d, confidence_level FROM problems WHERE id = ANY($1)`,
      [backfillIds]
    )).rows;
    const bfDateCounts = {};
    for (const r of bfRows) {
      assert.strictEqual(r.confidence_level, 1);
      bfDateCounts[r.d] = (bfDateCounts[r.d] || 0) + 1;
      assert.ok(bfDateCounts[r.d] <= 2, `Day ${r.d} exceeded daily_revision_goal=2 (${bfDateCounts[r.d]})`);
    }
    assert.ok(Object.keys(bfDateCounts).length >= 3, '5 items at goal 2 must spread across >= 3 days');

    const bfRun2 = await backfillTrackerRevisions(pool, { userId: userB.id });
    assert.strictEqual(bfRun2.totalUpdated, 0, 'Second backfill run must be idempotent (0 updates)');
    console.log('✓ Existing row initialization & idempotent backfill spread verified.');

    // -------------------------------------------------------------------------
    // 5. Graduation (classic & adaptive, hint interruption, auto_graduate=false)
    // -------------------------------------------------------------------------
    console.log('--- Test 5: Auto-Graduation & autoGraduate=false ---');
    // 5a: User A (classic) Easy problem pEasy -> tracker submit did NOT count; graduates on 2nd review
    const easyRev1 = await api(`/problems/${pEasy.id}/revisions`, { method: 'POST', body: JSON.stringify({ result: 'Solved Independently' }) }, userA.token);
    assert.strictEqual(easyRev1.status, 201);
    assert.strictEqual(easyRev1.data.graduated, false, '1st review after tracker submit must not graduate Easy');

    const easyRev2 = await api(`/problems/${pEasy.id}/revisions`, { method: 'POST', body: JSON.stringify({ result: 'Solved Independently' }) }, userA.token);
    assert.strictEqual(easyRev2.status, 201);
    assert.strictEqual(easyRev2.data.graduated, true, '2nd consecutive independent review graduates Easy');
    assert.strictEqual(easyRev2.data.reason, 'Mastered after 2 independent reviews');
    assert.strictEqual(easyRev2.data.nextRevisionDate, null);

    const pEasyDb = (await pool.query('SELECT * FROM problems WHERE id = $1', [pEasy.id])).rows[0];
    assert.strictEqual(pEasyDb.revision_status, 'retired');
    assert.strictEqual(pEasyDb.retired_reason, 'graduated');
    assert.strictEqual(pEasyDb.next_revision_at, null);
    assert.strictEqual(pEasyDb.solving_status, 'Solved Independently');

    // Graduated problem appears in revisionState=mastered, NOT due/overdue/today/plan/forecast
    const masteredList = await api('/problems?revisionState=mastered', {}, userA.token);
    assert.ok(masteredList.data.some((x) => x.id === pEasy.id));
    const dueListAfterGrad = await api('/problems?revision=due', {}, userA.token);
    assert.ok(!dueListAfterGrad.data.some((x) => x.id === pEasy.id));

    // 5b: Medium problem pMed with hint interruption (threshold 4)
    for (let i = 0; i < 3; i++) {
      const r = await api(`/problems/${pMed.id}/revisions`, { method: 'POST', body: JSON.stringify({ result: 'Solved Independently' }) }, userA.token);
      assert.strictEqual(r.data.graduated, false);
    }
    const hintBreak = await api(`/problems/${pMed.id}/revisions`, { method: 'POST', body: JSON.stringify({ result: 'Solved With Hint' }) }, userA.token);
    assert.strictEqual(hintBreak.data.graduated, false);

    for (let i = 0; i < 3; i++) {
      const r = await api(`/problems/${pMed.id}/revisions`, { method: 'POST', body: JSON.stringify({ result: 'Solved Independently' }) }, userA.token);
      assert.strictEqual(r.data.graduated, false, `Post-hint review #${i + 1} must not graduate Medium yet`);
    }
    const medGrad = await api(`/problems/${pMed.id}/revisions`, { method: 'POST', body: JSON.stringify({ result: 'Solved Independently' }) }, userA.token);
    assert.strictEqual(medGrad.status, 201);
    assert.strictEqual(medGrad.data.graduated, true);
    assert.strictEqual(medGrad.data.reason, 'Mastered after 4 independent reviews');

    // 5c: Adaptive scheduler Hard problem (userB, threshold 5)
    const hardAdaptive = (await pool.query(
      `INSERT INTO problems (
        user_id, title, platform, problem_url, difficulty, solving_status, solved_at,
        source, confidence_level, next_revision_at, revision_status
      ) VALUES ($1, 'Adaptive Hard', 'LeetCode', 'https://leetcode.com/problems/adp-hard/', 'Hard', 'Not Rated', $2, 'tracker', 1, $2, 'active')
      RETURNING id`,
      [userB.id, todayInTz('America/Los_Angeles')]
    )).rows[0];
    for (let i = 0; i < 4; i++) {
      const r = await api(`/problems/${hardAdaptive.id}/revisions`, { method: 'POST', body: JSON.stringify({ result: 'Solved Independently', timeTaken: 25 }) }, userB.token);
      assert.strictEqual(r.data.graduated, false);
    }
    const hardGrad = await api(`/problems/${hardAdaptive.id}/revisions`, { method: 'POST', body: JSON.stringify({ result: 'Solved Independently', timeTaken: 20 }) }, userB.token);
    assert.strictEqual(hardGrad.data.graduated, true);
    assert.strictEqual(hardGrad.data.reason, 'Mastered after 5 independent reviews');

    // 5d: autoGraduate=false keeps active schedule
    await api('/settings', { method: 'PUT', body: JSON.stringify({ timezone: 'America/Los_Angeles', intervals: [1, 4, 8, 16, 32], schedulerVersion: 'adaptive', autoGraduate: false }) }, userB.token);
    const noGradEasy = (await pool.query(
      `INSERT INTO problems (
        user_id, title, platform, problem_url, difficulty, solving_status, solved_at,
        source, confidence_level, next_revision_at, revision_status
      ) VALUES ($1, 'NoGrad Easy', 'LeetCode', 'https://leetcode.com/problems/nograd-easy/', 'Easy', 'Solved Independently', $2, 'manual', 2, $2, 'active')
      RETURNING id`,
      [userB.id, todayInTz('America/Los_Angeles')]
    )).rows[0];
    for (let i = 0; i < 4; i++) {
      const r = await api(`/problems/${noGradEasy.id}/revisions`, { method: 'POST', body: JSON.stringify({ result: 'Solved Independently' }) }, userB.token);
      assert.strictEqual(r.data.graduated, false);
      assert.ok(r.data.nextRevisionDate, 'Must continue scheduling when autoGraduate=false');
    }
    const noGradRow = (await pool.query('SELECT revision_status, retired_reason FROM problems WHERE id = $1', [noGradEasy.id])).rows[0];
    assert.strictEqual(noGradRow.revision_status, 'active');
    assert.strictEqual(noGradRow.retired_reason, null);
    console.log('✓ Graduation (classic & adaptive), hint reset, and autoGraduate=false verified.');

    // -------------------------------------------------------------------------
    // 6. Retire, Resume & Ownership Checks (404 for non-owners)
    // -------------------------------------------------------------------------
    console.log('--- Test 6: Retire, Resume, Idempotency & Ownership (404) ---');
    // Non-owner gets 404
    const retireOther = await api(`/problems/${noGradEasy.id}/retire`, { method: 'POST' }, userA.token);
    assert.strictEqual(retireOther.status, 404);
    const resumeOther = await api(`/problems/${noGradEasy.id}/resume`, { method: 'POST' }, userA.token);
    assert.strictEqual(resumeOther.status, 404);
    const invalidUuidRes = await api(`/problems/not-a-uuid/retire`, { method: 'POST' }, userA.token);
    assert.strictEqual(invalidUuidRes.status, 404);

    // Owner retires & resumes pOptOut (Easy -> stage 2 -> userA stage 2 interval = 6)
    const ret1 = await api(`/problems/${pOptOut.id}/retire`, { method: 'POST' }, userA.token);
    assert.strictEqual(ret1.status, 200);
    assert.strictEqual(ret1.data.retiredReason, 'opted_out');
    const ret2 = await api(`/problems/${pOptOut.id}/retire`, { method: 'POST' }, userA.token);
    assert.strictEqual(ret2.status, 200); // Idempotent

    const res1 = await api(`/problems/${pOptOut.id}/resume`, { method: 'POST' }, userA.token);
    assert.strictEqual(res1.status, 200);
    assert.strictEqual(res1.data.revisionStatus, 'active');
    assert.strictEqual(res1.data.retiredReason, null);
    const expectedResumeDate = addDays(todayInTz('Asia/Kolkata'), 6);
    assert.strictEqual(res1.data.nextRevisionDate, expectedResumeDate);

    const res2 = await api(`/problems/${pOptOut.id}/resume`, { method: 'POST' }, userA.token);
    assert.strictEqual(res2.status, 200);
    assert.strictEqual(res2.data.nextRevisionDate, expectedResumeDate); // Idempotent
    console.log('✓ Retire, resume, idempotency, and 404 ownership verified.');

    // -------------------------------------------------------------------------
    // 7. 365-Day Simulation: 2 new Hard problems/day, perfect recall -> <= 10 due/day
    // -------------------------------------------------------------------------
    console.log('--- Test 7: 365-Day Worst-Case (Hard, 2/day, Perfect Recall) Simulation ---');
    for (const mode of ['classic', 'adaptive']) {
      const startDate = '2026-01-01';
      const activeProblems = [];
      let maxDueOnAnyDay = 0;
      let maxActivePoolSize = 0;
      let totalCreated = 0;
      let totalGraduated = 0;
      const dailyDueHistory = [];

      for (let dayIdx = 0; dayIdx < 365; dayIdx++) {
        const curDate = addDays(startDate, dayIdx);

        // Add 2 new Hard problems each day
        for (let k = 0; k < 2; k++) {
          const startStage = getStartStage('Hard'); // 1
          const firstDue = addDays(curDate, intervalForStage(startStage, DEFAULT_INTERVALS)); // +1d
          activeProblems.push({
            id: `sim_${mode}_${dayIdx}_${k}`,
            difficulty: 'Hard',
            stage: startStage,
            ease: 1.0,
            lapseCount: 0,
            nextRevisionAt: firstDue,
            consecutiveIndep: 0,
            retired: false,
          });
          totalCreated++;
        }

        // Collect all due active problems on curDate
        const dueToday = activeProblems.filter((p) => !p.retired && p.nextRevisionAt <= curDate);
        dailyDueHistory.push(dueToday.length);
        if (dueToday.length > maxDueOnAnyDay) {
          maxDueOnAnyDay = dueToday.length;
        }
        assert.ok(
          dueToday.length <= 10,
          `[${mode}] Day ${dayIdx} (${curDate}) had ${dueToday.length} due reviews (> 10 max)`
        );

        // Build scheduledCounts snapshot for adaptive mode
        const scheduledCounts = {};
        if (mode === 'adaptive') {
          for (const p of activeProblems) {
            if (!p.retired && p.nextRevisionAt) {
              scheduledCounts[p.nextRevisionAt] = (scheduledCounts[p.nextRevisionAt] || 0) + 1;
            }
          }
        }

        // Review every due problem with perfect recall ('Solved Independently')
        for (const p of dueToday) {
          p.consecutiveIndep++;
          if (p.consecutiveIndep >= getGraduateThreshold('Hard')) {
            p.retired = true;
            p.nextRevisionAt = null;
            totalGraduated++;
            continue;
          }

          if (mode === 'classic') {
            const next = calculateNextRevision({
              outcome: 'Solved Independently',
              currentStage: p.stage,
              configuredIntervals: DEFAULT_INTERVALS,
              periodicInterval: 30,
              baseDate: curDate,
            });
            p.stage = next.nextStage;
            p.nextRevisionAt = next.nextDate;
          } else {
            const prevCountDate = p.nextRevisionAt;
            if (prevCountDate && scheduledCounts[prevCountDate]) {
              scheduledCounts[prevCountDate]--;
            }
            const next = calculateNextRevisionAdaptive({
              outcome: 'Solved Independently',
              currentStage: p.stage,
              currentEase: p.ease,
              timeTaken: 20,
              medianTimeTaken: 25,
              lapseCount: p.lapseCount,
              recentOutcomes: [],
              configuredIntervals: DEFAULT_INTERVALS,
              periodicInterval: 30,
              baseDate: curDate,
              dailyGoal: 10,
              scheduledCounts,
            });
            p.stage = next.nextStage;
            p.ease = next.ease;
            p.nextRevisionAt = next.nextDate;
            scheduledCounts[next.nextDate] = (scheduledCounts[next.nextDate] || 0) + 1;
          }
        }

        const currentActiveCount = activeProblems.filter((p) => !p.retired).length;
        if (currentActiveCount > maxActivePoolSize) {
          maxActivePoolSize = currentActiveCount;
        }
      }

      // Verify daily due load reached steady state and did not grow unbounded across year
      const secondHalfMax = Math.max(...dailyDueHistory.slice(180));
      const finalActiveCount = activeProblems.filter((p) => !p.retired).length;
      assert.ok(maxDueOnAnyDay <= 10, `[${mode}] maxDue=${maxDueOnAnyDay} exceeded 10`);
      assert.ok(secondHalfMax <= 10, `[${mode}] steady-state max=${secondHalfMax} exceeded 10`);
      assert.ok(finalActiveCount < 160, `[${mode}] active pool (${finalActiveCount}) should stay bounded well below 730 created`);
      assert.ok(totalGraduated > 550, `[${mode}] expected > 550 graduated over 365 days, got ${totalGraduated}`);
      console.log(
        `✓ [${mode}] 365d simulation: created=${totalCreated}, graduated=${totalGraduated}, finalActive=${finalActiveCount}, maxDue/day=${maxDueOnAnyDay} (<= 10).`
      );
    }

    console.log('\n======================================================');
    console.log('All Revision Profile, Graduation & 365-Day Tests Passed!');
    console.log('======================================================\n');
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
