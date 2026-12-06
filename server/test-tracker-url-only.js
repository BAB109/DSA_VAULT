/**
 * Test Suite: URL-Only Tracker Submissions, 'Not Rated' Status, Edit Link, & Spoiler Protection
 *
 * Tests under TZ=UTC, Asia/Kolkata, and America/Los_Angeles:
 * 1. URL required and validated (missing, empty, javascript:, data: -> 400 INVALID_URL; outcome/confidence/timeTaken/notes ignored)
 * 2. New library row gets solving_status='Not Rated', source='tracker', submission_url, solved_at in user's tz,
 *    confidence_level=1, next_revision_at = today in user's tz + configured stage-1 interval
 * 3. Timezone boundary math at 23:30 and 00:30 local in UTC, Asia/Kolkata, America/Los_Angeles
 * 4. Existing library row is completely untouched (schedule, status, stage unchanged; no revisions added)
 * 5. Repeat submit returns 409; concurrent submits create only one library row (23505 recovery)
 * 6. 'Not Rated' is excluded from analytics rates (independentSolvingRate, hintRate, byDifficulty, topicProgress),
 *    and a real review outcome replaces 'Not Rated'
 * 7. PUT /api/trackers/:id/submissions/:submissionId works for submitter only (other members/non-members get 404)
 * 8. Spoiler protection: peers' solutionUrl is omitted until caller submits that same assignment; admin sees all
 */

import assert from 'node:assert/strict';
import http from 'node:http';
import jwt from 'jsonwebtoken';
import { pool } from '../db/pool.js';
import app from './server.js';
import { todayInTz, dateInTz, addDays } from './utils/dates.js';
import { computeUserAnalytics } from './services/analyticsService.js';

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
  console.log(`Starting Tracker URL-Only & Spoiler Tests [TZ=${process.env.TZ || 'system'}]`);
  console.log(`======================================================\n`);

  // Bind ephemeral port so it never collides with running server on 5000
  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  baseUrl = `http://127.0.0.1:${addr.port}`;

  const suffix = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const cleanupUserIds = [];
  const cleanupTrackerIds = [];
  const cleanupCatalogIds = [];

  try {
    // 1. Create Admin, Member A (Asia/Kolkata, stage1=2), Member B (America/Los_Angeles, stage1=4), Outsider C
    const admin = await registerUser(`url_admin_${suffix}`);
    cleanupUserIds.push(admin.id);
    await pool.query('UPDATE users SET is_admin = true WHERE id = $1', [admin.id]);
    const ADMIN_SECRET = process.env.ADMIN_JWT_SECRET || 'vault_admin_jwt_secret_super_secure_32_chars!';
    const adminJwt = jwt.sign({ sub: admin.id, scope: 'admin' }, ADMIN_SECRET, { expiresIn: '1h' });

    const userA = await registerUser(`url_userA_${suffix}`);
    cleanupUserIds.push(userA.id);
    const userB = await registerUser(`url_userB_${suffix}`);
    cleanupUserIds.push(userB.id);
    const outsider = await registerUser(`url_out_${suffix}`);
    cleanupUserIds.push(outsider.id);

    // Configure user timezones and custom stage-1 & stage-2 intervals
    await pool.query(
      `INSERT INTO user_settings (user_id, timezone, timezone_source, interval_stage_1, interval_stage_2)
       VALUES ($1, 'Asia/Kolkata', 'user', 2, 5), ($2, 'America/Los_Angeles', 'user', 4, 9)
       ON CONFLICT (user_id) DO UPDATE SET timezone = EXCLUDED.timezone, interval_stage_1 = EXCLUDED.interval_stage_1, interval_stage_2 = EXCLUDED.interval_stage_2`,
      [userA.id, userB.id]
    );

    // 2. Create catalog items (first is Easy -> START_STAGE=2; others Medium -> START_STAGE=1)
    const baseLc = 800000 + Math.floor(Math.random() * 100000);
    const catRows = [];
    for (let i = 1; i <= 4; i++) {
      const diff = i === 1 ? 'Easy' : 'Medium';
      const { rows } = await pool.query(
        `INSERT INTO catalog_problems (lc_number, title, slug, difficulty, topic_tags)
         VALUES ($1, $2, $3, $4, ARRAY['Array', 'Hash Map'])
         RETURNING *`,
        [baseLc + i, `URL Only Test ${i} ${suffix}`, `url-only-test-${i}-${suffix}`, diff]
      );
      catRows.push(rows[0]);
      cleanupCatalogIds.push(rows[0].id);
    }

    // 3. Create 2 trackers (today & yesterday) and add userA & userB
    const kolkataToday = todayInTz('Asia/Kolkata');
    const trkRes1 = await pool.query(
      `INSERT INTO trackers (name, public_code, timezone, per_day, start_date, created_by, status)
       VALUES ($1, $2, 'Asia/Kolkata', 2, $3, $4, 'active') RETURNING *`,
      [`Tracker One ${suffix}`, `U1${suffix.slice(0, 6).toUpperCase()}`, kolkataToday, admin.id]
    );
    const tracker1 = trkRes1.rows[0];
    cleanupTrackerIds.push(tracker1.id);

    const trkRes2 = await pool.query(
      `INSERT INTO trackers (name, public_code, timezone, per_day, start_date, created_by, status)
       VALUES ($1, $2, 'Asia/Kolkata', 2, $3, $4, 'active') RETURNING *`,
      [`Tracker Two ${suffix}`, `U2${suffix.slice(0, 6).toUpperCase()}`, kolkataToday, admin.id]
    );
    const tracker2 = trkRes2.rows[0];
    cleanupTrackerIds.push(tracker2.id);

    for (const trkId of [tracker1.id, tracker2.id]) {
      await pool.query(
        `INSERT INTO tracker_members (tracker_id, user_id, joined_at)
         VALUES ($1, $2, CURRENT_TIMESTAMP), ($1, $3, CURRENT_TIMESTAMP)`,
        [trkId, userA.id, userB.id]
      );
    }

    // Populate tracker_sheet_items for tracker1 & tracker2 so /today does not report sheetEmpty
    await pool.query(
      `INSERT INTO tracker_sheet_items (tracker_id, catalog_id, position)
       VALUES ($1, $2, 1), ($1, $3, 2), ($4, $5, 1)`,
      [tracker1.id, catRows[0].id, catRows[1].id, tracker2.id, catRows[3].id]
    );

    // Create assignments in tracker1 for today
    const assign1 = (await pool.query(
      `INSERT INTO tracker_assignments (tracker_id, assign_date, catalog_id)
       VALUES ($1, $2, $3) RETURNING *`,
      [tracker1.id, kolkataToday, catRows[0].id]
    )).rows[0];
    const assign2 = (await pool.query(
      `INSERT INTO tracker_assignments (tracker_id, assign_date, catalog_id)
       VALUES ($1, $2, $3) RETURNING *`,
      [tracker1.id, kolkataToday, catRows[1].id]
    )).rows[0];
    // Tracker 2 also has catRows[3] for concurrency 23505 test
    const assignConcurrency1 = (await pool.query(
      `INSERT INTO tracker_assignments (tracker_id, assign_date, catalog_id)
       VALUES ($1, $2, $3) RETURNING *`,
      [tracker1.id, addDays(kolkataToday, -1), catRows[3].id]
    )).rows[0];
    const assignConcurrency2 = (await pool.query(
      `INSERT INTO tracker_assignments (tracker_id, assign_date, catalog_id)
       VALUES ($1, $2, $3) RETURNING *`,
      [tracker2.id, kolkataToday, catRows[3].id]
    )).rows[0];

    // -------------------------------------------------------------------------
    // TEST 1: URL required and validated (400 on bad schemes / missing / empty)
    // -------------------------------------------------------------------------
    console.log('--- Test 1: URL Validation ---');
    for (const badBody of [
      {},
      { solutionUrl: '' },
      { solutionUrl: '   ' },
      { solutionUrl: 'not-a-url' },
      { solutionUrl: 'javascript:alert(1)' },
      { solutionUrl: 'data:text/html,<script>alert(1)</script>' },
      { solutionUrl: 'ftp://example.com/file' },
    ]) {
      const r = await api(
        `/trackers/${tracker1.id}/assignments/${assign1.id}/submit`,
        { method: 'POST', body: JSON.stringify(badBody) },
        userA.token
      );
      assert.strictEqual(r.status, 400, `Expected 400 for body ${JSON.stringify(badBody)}, got ${r.status}`);
      assert.strictEqual(r.data.error, 'INVALID_URL');
    }
    console.log('✓ Invalid / missing / unsafe URLs rejected with 400 INVALID_URL.');

    // -------------------------------------------------------------------------
    // TEST 2: New library row created with 'Not Rated', stage 1, user-tz stage-1 interval
    // & ignoring outcome, confidence, timeTaken, notes if sent
    // -------------------------------------------------------------------------
    console.log('--- Test 2: New Library Row + Ignored Extra Fields ---');
    const urlA1 = 'https://leetcode.com/problems/url-only-test-1/submissions/111/';
    const submitA1 = await api(
      `/trackers/${tracker1.id}/assignments/${assign1.id}/submit`,
      {
        method: 'POST',
        body: JSON.stringify({
          solutionUrl: urlA1,
          outcome: 'Solved Independently',
          confidence: 5,
          timeTaken: 45,
          notes: 'Should be ignored!',
        }),
      },
      userA.token
    );
    assert.strictEqual(submitA1.status, 201);
    assert.strictEqual(submitA1.data.libraryCreated, true);

    const probA1 = (await pool.query(
      'SELECT * FROM problems WHERE user_id = $1 AND catalog_id = $2',
      [userA.id, catRows[0].id]
    )).rows[0];
    assert.ok(probA1, 'Library problem row must be created');
    assert.strictEqual(probA1.solving_status, 'Not Rated', 'Status must be Not Rated despite outcome sent');
    assert.strictEqual(probA1.confidence_level, 2, 'Easy tracker problem must start at stage 2 despite confidence=5 sent');
    assert.strictEqual(probA1.source, 'tracker');
    assert.strictEqual(probA1.source_tracker_id, tracker1.id);
    assert.strictEqual(probA1.submission_url, urlA1);
    assert.strictEqual(probA1.time_taken_minutes, null, 'timeTaken should be ignored');

    const expectedSolvedA = dateInTz(new Date(submitA1.data.submission.submitted_at), 'Asia/Kolkata');
    const expectedNextA = addDays(expectedSolvedA, 5); // User A has interval_stage_2 = 5 for Easy (stage 2)
    assert.strictEqual(probA1.solved_at, expectedSolvedA);
    assert.strictEqual(probA1.next_revision_at, expectedNextA);
    assert.strictEqual(submitA1.data.nextRevisionAt, expectedNextA);

    const revCheckA1 = (await pool.query('SELECT * FROM revisions WHERE problem_id = $1', [probA1.id])).rows;
    assert.strictEqual(revCheckA1.length, 0, 'Initial tracker submit must not create a revisions row');
    console.log(`✓ User A (Asia/Kolkata, Easy stage-2=5) got 'Not Rated', stage 2, solved_at=${expectedSolvedA}, next_revision_at=${expectedNextA}.`);

    // -------------------------------------------------------------------------
    // TEST 3: Timezone boundaries at 23:30 and 00:30 local
    // -------------------------------------------------------------------------
    console.log('--- Test 3: 23:30 & 00:30 Local Timezone Boundaries ---');
    // 2026-06-15 23:30 Asia/Kolkata (UTC+5:30) -> 2026-06-15 18:00:00Z
    // 2026-06-16 00:30 Asia/Kolkata (UTC+5:30) -> 2026-06-15 19:00:00Z
    const ist2330 = new Date('2026-06-15T18:00:00.000Z');
    const ist0030 = new Date('2026-06-15T19:00:00.000Z');
    assert.strictEqual(dateInTz(ist2330, 'Asia/Kolkata'), '2026-06-15');
    assert.strictEqual(dateInTz(ist0030, 'Asia/Kolkata'), '2026-06-16');

    // 2026-06-15 23:30 America/Los_Angeles (PDT, UTC-7) -> 2026-06-16 06:30:00Z
    // 2026-06-16 00:30 America/Los_Angeles (PDT, UTC-7) -> 2026-06-16 07:30:00Z
    const la2330 = new Date('2026-06-16T06:30:00.000Z');
    const la0030 = new Date('2026-06-16T07:30:00.000Z');
    assert.strictEqual(dateInTz(la2330, 'America/Los_Angeles'), '2026-06-15');
    assert.strictEqual(dateInTz(la0030, 'America/Los_Angeles'), '2026-06-16');
    assert.strictEqual(dateInTz(la2330, 'UTC'), '2026-06-16');
    console.log('✓ 23:30 & 00:30 boundaries verified across UTC, Asia/Kolkata, America/Los_Angeles.');

    // -------------------------------------------------------------------------
    // TEST 4: Existing library row left completely untouched
    // -------------------------------------------------------------------------
    console.log('--- Test 4: Existing Library Row Untouched ---');
    const existingSolvedDate = addDays(todayInTz('America/Los_Angeles'), -10);
    const existingNextRevDate = addDays(todayInTz('America/Los_Angeles'), -2);
    const preExistingB = (await pool.query(
      `INSERT INTO problems (
        user_id, title, platform, problem_url, submission_url, difficulty,
        solving_status, solved_at, catalog_id, source, confidence_level, next_revision_at
      ) VALUES ($1, $2, 'LeetCode', 'https://leetcode.com/p/pre', 'https://old.link/1', 'Medium',
                'Solved With Hint', $3, $4, 'manual', 3, $5)
      RETURNING *`,
      [userB.id, catRows[1].title, existingSolvedDate, catRows[1].id, existingNextRevDate]
    )).rows[0];

    const submitB2 = await api(
      `/trackers/${tracker1.id}/assignments/${assign2.id}/submit`,
      { method: 'POST', body: JSON.stringify({ solutionUrl: 'https://leetcode.com/submissions/detail/222/' }) },
      userB.token
    );
    assert.strictEqual(submitB2.status, 201);
    assert.strictEqual(submitB2.data.libraryCreated, false);
    assert.strictEqual(submitB2.data.submission.problem_id, preExistingB.id);

    const afterExistingB = (await pool.query('SELECT * FROM problems WHERE id = $1', [preExistingB.id])).rows[0];
    assert.strictEqual(afterExistingB.solving_status, 'Solved With Hint', 'Status must stay untouched');
    assert.strictEqual(afterExistingB.confidence_level, 3, 'Stage must stay untouched');
    assert.strictEqual(afterExistingB.next_revision_at, existingNextRevDate, 'Next revision date must stay untouched');
    assert.strictEqual(afterExistingB.submission_url, 'https://old.link/1', 'Existing submission_url must stay untouched');
    assert.strictEqual(afterExistingB.source, 'manual', 'Source must stay untouched');

    const revsB2 = (await pool.query('SELECT * FROM revisions WHERE problem_id = $1', [preExistingB.id])).rows;
    assert.strictEqual(revsB2.length, 0, 'No revisions row added when linking existing problem');
    console.log('✓ Existing library row schedule, status, stage, and revisions left completely untouched.');

    // -------------------------------------------------------------------------
    // TEST 5: Repeat submit -> 409; Two concurrent submits create ONE library row
    // -------------------------------------------------------------------------
    console.log('--- Test 5: Idempotency (409) & Concurrent Submits (23505 Recovery) ---');
    const repeatA1 = await api(
      `/trackers/${tracker1.id}/assignments/${assign1.id}/submit`,
      { method: 'POST', body: JSON.stringify({ solutionUrl: 'https://leetcode.com/submissions/detail/999/' }) },
      userA.token
    );
    assert.strictEqual(repeatA1.status, 409);
    assert.strictEqual(repeatA1.data.error, 'ALREADY_SUBMITTED');

    // Concurrent submits on SAME assignment by User A (assign2) -> one 201, one 409
    const [parSame1, parSame2] = await Promise.all([
      api(`/trackers/${tracker1.id}/assignments/${assign2.id}/submit`, {
        method: 'POST',
        body: JSON.stringify({ solutionUrl: 'https://leetcode.com/submissions/detail/c1/' }),
      }, userA.token),
      api(`/trackers/${tracker1.id}/assignments/${assign2.id}/submit`, {
        method: 'POST',
        body: JSON.stringify({ solutionUrl: 'https://leetcode.com/submissions/detail/c2/' }),
      }, userA.token),
    ]);
    const sameStatuses = [parSame1.status, parSame2.status].sort();
    assert.deepStrictEqual(sameStatuses, [201, 409], `Expected [201, 409], got ${JSON.stringify(sameStatuses)}`);

    // Concurrent submits across TWO different trackers for SAME catalog problem (catRows[3]) for User B -> 23505 recovery!
    const [parCross1, parCross2] = await Promise.all([
      api(`/trackers/${tracker1.id}/assignments/${assignConcurrency1.id}/submit`, {
        method: 'POST',
        body: JSON.stringify({ solutionUrl: 'https://leetcode.com/submissions/detail/x1/' }),
      }, userB.token),
      api(`/trackers/${tracker2.id}/assignments/${assignConcurrency2.id}/submit`, {
        method: 'POST',
        body: JSON.stringify({ solutionUrl: 'https://leetcode.com/submissions/detail/x2/' }),
      }, userB.token),
    ]);
    assert.strictEqual(parCross1.status, 201, `Cross-tracker concurrent submit 1 failed: ${JSON.stringify(parCross1.data)}`);
    assert.strictEqual(parCross2.status, 201, `Cross-tracker concurrent submit 2 failed: ${JSON.stringify(parCross2.data)}`);

    const { rows: concProbs } = await pool.query(
      'SELECT * FROM problems WHERE user_id = $1 AND catalog_id = $2',
      [userB.id, catRows[3].id]
    );
    assert.strictEqual(concProbs.length, 1, 'Concurrent cross-tracker submits must create exactly ONE problems row');
    assert.strictEqual(concProbs[0].confidence_level, 1);
    assert.strictEqual(concProbs[0].solving_status, 'Not Rated');
    const laToday = dateInTz(new Date(), 'America/Los_Angeles');
    assert.strictEqual(concProbs[0].next_revision_at, addDays(laToday, 4), 'User B stage-1 interval = 4');
    console.log('✓ Repeat 409 and concurrent submits creating 1 row verified.');

    // -------------------------------------------------------------------------
    // TEST 6: 'Not Rated' excluded from analytics rates & replaced on real review
    // -------------------------------------------------------------------------
    console.log('--- Test 6: Analytics Excludes Not Rated & Real Review Replaces It ---');
    // Unit check on computeUserAnalytics
    const unitAnalytics = computeUserAnalytics({
      problems: [
        { id: '1', difficulty: 'Easy', solving_status: 'Solved Independently', solved_at: kolkataToday, topics: ['Array'] },
        { id: '2', difficulty: 'Easy', solving_status: 'Not Rated', solved_at: kolkataToday, topics: ['Array', 'DP'] },
        { id: '3', difficulty: 'Medium', solving_status: 'Solved With Hint', solved_at: kolkataToday, topics: ['Array'] },
      ],
      revisions: [],
      timeZone: 'Asia/Kolkata',
    });
    assert.strictEqual(unitAnalytics.metrics.totalProblems, 3);
    assert.strictEqual(unitAnalytics.metrics.notRatedCount, 1);
    assert.strictEqual(unitAnalytics.metrics.independentSolvingRate, 50, '1/2 rated problems = 50% (Not Rated excluded)');
    assert.strictEqual(unitAnalytics.metrics.hintRate, 50, '1/2 rated problems = 50% (Not Rated excluded)');
    const dpProg = unitAnalytics.topicProgress.find((t) => t.topic === 'DP');
    assert.strictEqual(dpProg.independentRate, 0, 'Topic with only Not Rated problem has 0% rate');
    const arrProg = unitAnalytics.topicProgress.find((t) => t.topic === 'Array');
    assert.strictEqual(arrProg.independentRate, 50, 'Array rate is 1/2 rated = 50%');

    // Live /api/analytics for User A before review (User A has 2 'Not Rated' problems from tracker submits)
    const analyticsBefore = await api('/analytics?tz=Asia%2FKolkata', {}, userA.token);
    assert.strictEqual(analyticsBefore.status, 200);
    assert.strictEqual(analyticsBefore.data.metrics.totalProblems, 2);
    assert.strictEqual(analyticsBefore.data.metrics.notRatedCount, 2);
    assert.strictEqual(analyticsBefore.data.metrics.independentSolvingRate, 0);
    assert.strictEqual(analyticsBefore.data.metrics.hintRate, 0);

    // Record a real review outcome on probA1 -> replaces 'Not Rated'
    const revRes = await api(
      `/problems/${probA1.id}/revisions`,
      { method: 'POST', body: JSON.stringify({ result: 'Solved With Hint' }) },
      userA.token
    );
    assert.strictEqual(revRes.status, 201);

    const probA1AfterRev = (await pool.query('SELECT solving_status FROM problems WHERE id = $1', [probA1.id])).rows[0];
    assert.strictEqual(probA1AfterRev.solving_status, 'Solved With Hint', 'Real review outcome must replace Not Rated');

    const analyticsAfter = await api('/analytics?tz=Asia%2FKolkata', {}, userA.token);
    assert.strictEqual(analyticsAfter.data.metrics.notRatedCount, 1);
    assert.strictEqual(analyticsAfter.data.metrics.hintRate, 100, '1/1 rated problem is Solved With Hint -> 100%');
    console.log('✓ Not Rated excluded from analytics rates and replaced on real review outcome.');

    // -------------------------------------------------------------------------
    // TEST 7: PUT /api/trackers/:id/submissions/:submissionId (submitter only)
    // -------------------------------------------------------------------------
    console.log('--- Test 7: Edit Submission Link Permissions & Validation ---');
    const subA1Id = submitA1.data.submission.id;

    // Non-member (outsider) -> 404
    const editOutsider = await api(
      `/trackers/${tracker1.id}/submissions/${subA1Id}`,
      { method: 'PUT', body: JSON.stringify({ solutionUrl: 'https://leetcode.com/edited/1/' }) },
      outsider.token
    );
    assert.strictEqual(editOutsider.status, 404, 'Non-member editing submission must get 404');

    // Another member (User B) -> 404
    const editPeer = await api(
      `/trackers/${tracker1.id}/submissions/${subA1Id}`,
      { method: 'PUT', body: JSON.stringify({ solutionUrl: 'https://leetcode.com/edited/2/' }) },
      userB.token
    );
    assert.strictEqual(editPeer.status, 404, 'Another member editing submission must get 404');

    // Invalid URL by submitter -> 400
    const editBadUrl = await api(
      `/trackers/${tracker1.id}/submissions/${subA1Id}`,
      { method: 'PUT', body: JSON.stringify({ solutionUrl: 'javascript:alert(2)' }) },
      userA.token
    );
    assert.strictEqual(editBadUrl.status, 400);

    // Valid edit by submitter -> 200
    const newUrlA1 = 'https://github.com/userA/solutions/two-sum';
    const editOk = await api(
      `/trackers/${tracker1.id}/submissions/${subA1Id}`,
      { method: 'PUT', body: JSON.stringify({ solutionUrl: newUrlA1 }) },
      userA.token
    );
    assert.strictEqual(editOk.status, 200);
    assert.strictEqual(editOk.data.submission.solution_url, newUrlA1);

    const probA1UpdatedLink = (await pool.query('SELECT submission_url FROM problems WHERE id = $1', [probA1.id])).rows[0];
    assert.strictEqual(probA1UpdatedLink.submission_url, newUrlA1);
    console.log('✓ Edit endpoint enforces submitter-only access (404 otherwise) & URL validation.');

    // -------------------------------------------------------------------------
    // TEST 8: Spoiler protection (peers' solutionUrl hidden until caller submits; admin sees all)
    // -------------------------------------------------------------------------
    console.log('--- Test 8: Spoiler Protection ---');
    // Right now:
    // assign1: User A submitted (newUrlA1), User B has NOT submitted!
    // assign2: BOTH User A and User B have submitted!
    const todayForB = await api(`/trackers/${tracker1.id}/today`, {}, userB.token);
    assert.strictEqual(todayForB.status, 200);

    const bViewAssign1 = todayForB.data.assignments.find((a) => a.assignmentId === assign1.id);
    assert.ok(bViewAssign1, 'assign1 must be in /today');
    assert.strictEqual(bViewAssign1.submission, null, 'User B has not submitted assign1');
    const aStatusForB1 = bViewAssign1.membersStatus.find((m) => m.userId === userA.id);
    assert.strictEqual(aStatusForB1.done, true);
    assert.strictEqual('solutionUrl' in aStatusForB1, false, 'Spoiler! solutionUrl MUST be omitted before User B submits assign1');

    // Meanwhile for assign2 (where User B HAS submitted), User B sees User A's solutionUrl!
    const bViewAssign2 = todayForB.data.assignments.find((a) => a.assignmentId === assign2.id);
    const aStatusForB2 = bViewAssign2.membersStatus.find((m) => m.userId === userA.id);
    assert.strictEqual(aStatusForB2.done, true);
    assert.ok(aStatusForB2.solutionUrl, 'User B submitted assign2, so peer solutionUrl must be included');

    // Now User B submits assign1 -> Peer solutionUrl becomes visible on subsequent /today call!
    const urlB1 = 'https://leetcode.com/submissions/detail/b1/';
    const submitB1 = await api(
      `/trackers/${tracker1.id}/assignments/${assign1.id}/submit`,
      { method: 'POST', body: JSON.stringify({ solutionUrl: urlB1 }) },
      userB.token
    );
    assert.strictEqual(submitB1.status, 201);

    const todayForBAfter = await api(`/trackers/${tracker1.id}/today`, {}, userB.token);
    const bViewAssign1After = todayForBAfter.data.assignments.find((a) => a.assignmentId === assign1.id);
    const aStatusForB1After = bViewAssign1After.membersStatus.find((m) => m.userId === userA.id);
    assert.strictEqual(aStatusForB1After.solutionUrl, newUrlA1, 'After submitting, User B sees User A solutionUrl');

    // Admin sees all submissions via /api/admin/trackers/:id/submissions without submitting anything
    const adminSubs = await api(`/admin/trackers/${tracker1.id}/submissions`, {}, adminJwt);
    assert.strictEqual(adminSubs.status, 200);
    assert.ok(adminSubs.data.some((s) => s.userId === userA.id && s.solutionUrl === newUrlA1));
    assert.ok(adminSubs.data.some((s) => s.userId === userB.id && s.solutionUrl === urlB1));
    console.log('✓ Spoiler protection verified: hidden until submit, unlocked after submit, admin sees all.');

    console.log('\n======================================================');
    console.log('All Tracker URL-Only & Spoiler Protection Tests Passed!');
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
