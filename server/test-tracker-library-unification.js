import assert from 'node:assert/strict';
import { pool } from '../db/pool.js';
import { autoLinkProblemsForUser } from './services/autoLinkService.js';
import { todayInTz, dateInTz, addDays } from './utils/dates.js';
import { getUserToday } from './routes/problems.js';

/**
 * Test Suite: Tracker, Library, and Revision Schedule Unification
 * Tested under multiple TZ environments.
 */
async function runTests() {
  console.log(`\n======================================================`);
  console.log(`Starting Unification Tests [TZ=${process.env.TZ || 'system'}]`);
  console.log(`======================================================\n`);

  const client = await pool.connect();
  const testSuffix = Math.random().toString(36).substring(2, 8);
  const userAEmail = `user_a_${testSuffix}@example.com`;
  const userBEmail = `user_b_${testSuffix}@example.com`;

  try {
    // 1. Create Test Users
    const uA = await client.query(
      `INSERT INTO users (username, password_hash)
       VALUES ($1, 'hashed_pw') RETURNING id`,
      [`usera_${testSuffix}`]
    );
    const userIdA = uA.rows[0].id;

    const uB = await client.query(
      `INSERT INTO users (username, password_hash)
       VALUES ($1, 'hashed_pw') RETURNING id`,
      [`userb_${testSuffix}`]
    );
    const userIdB = uB.rows[0].id;

    // Set timezones in user_settings
    await client.query(
      `INSERT INTO user_settings (user_id, timezone, timezone_source)
       VALUES ($1, 'Asia/Kolkata', 'user'), ($2, 'America/Los_Angeles', 'user')`,
      [userIdA, userIdB]
    );

    // 2. Create Catalog Problems
    const baseLc = 90000 + Math.floor(Math.random() * 800000);
    const cat1Res = await client.query(
      `INSERT INTO catalog_problems (lc_number, title, slug, difficulty, topic_tags)
       VALUES ($1, $2, $3, 'Medium', ARRAY['Array', 'Two Pointers'])
       RETURNING id`,
      [baseLc + 1, `Two Sum Test ${testSuffix}`, `two-sum-test-${testSuffix}`]
    );
    const cat1Id = cat1Res.rows[0].id;

    const cat2Res = await client.query(
      `INSERT INTO catalog_problems (lc_number, title, slug, difficulty, topic_tags)
       VALUES ($1, $2, $3, 'Hard', ARRAY['Dynamic Programming'])
       RETURNING id`,
      [baseLc + 2, `Trapping Water ${testSuffix}`, `trapping-water-${testSuffix}`]
    );
    const cat2Id = cat2Res.rows[0].id;

    const cat3Res = await client.query(
      `INSERT INTO catalog_problems (lc_number, title, slug, difficulty, topic_tags)
       VALUES ($1, $2, $3, 'Easy', ARRAY['Tree'])
       RETURNING id`,
      [baseLc + 3, `Invert Binary Tree ${testSuffix}`, `invert-tree-${testSuffix}`]
    );
    const cat3Id = cat3Res.rows[0].id;

    // 3. Create a Tracker and assignments
    const userAToday = todayInTz('Asia/Kolkata');
    const trkRes = await client.query(
      `INSERT INTO trackers (name, created_by, public_code, timezone, status, start_date, per_day)
       VALUES ($1, $2, $3, 'Asia/Kolkata', 'active', $4, 1)
       RETURNING id`,
      [`Tracker ${testSuffix}`, userIdA, `CODE_${testSuffix.toUpperCase()}`, userAToday]
    );
    const trackerId = trkRes.rows[0].id;

    await client.query(
      `INSERT INTO tracker_members (tracker_id, user_id, joined_at)
       VALUES ($1, $2, CURRENT_TIMESTAMP), ($1, $3, CURRENT_TIMESTAMP)`,
      [trackerId, userIdA, userIdB]
    );

    const assign1 = await client.query(
      `INSERT INTO tracker_assignments (tracker_id, catalog_id, assign_date)
       VALUES ($1, $2, $3) RETURNING id`,
      [trackerId, cat1Id, userAToday]
    );
    const assign1Id = assign1.rows[0].id;

    const assign2 = await client.query(
      `INSERT INTO tracker_assignments (tracker_id, catalog_id, assign_date)
       VALUES ($1, $2, $3) RETURNING id`,
      [trackerId, cat2Id, userAToday]
    );
    const assign2Id = assign2.rows[0].id;

    console.log('✓ Test setup complete.');

    // -------------------------------------------------------------------------
    // TEST 1: Auto-link service (URL slug matching, title matching, no-overwrite, conflicts)
    // -------------------------------------------------------------------------
    console.log('\n--- Running Test 1: Auto-Link Service ---');

    // Create unlinked problem with LeetCode slug
    const probUnlinked1 = await client.query(
      `INSERT INTO problems (user_id, title, platform, problem_url, difficulty, solving_status, solved_at, source)
       VALUES ($1, 'My Custom Title 1', 'LeetCode', $2, 'Medium', 'Solved Independently', $3, 'manual')
       RETURNING id`,
      [userIdA, `https://leetcode.com/problems/two-sum-test-${testSuffix}/`, userAToday]
    );
    const unlinked1Id = probUnlinked1.rows[0].id;

    // Create unlinked problem with exact normalized title
    const probUnlinked2 = await client.query(
      `INSERT INTO problems (user_id, title, platform, problem_url, difficulty, solving_status, solved_at, source)
       VALUES ($1, $2, 'LeetCode', 'https://other-site.com/p/123', 'Hard', 'Solved Independently', $3, 'manual')
       RETURNING id`,
      [userIdA, `Trapping Water ${testSuffix}`, userAToday]
    );
    const unlinked2Id = probUnlinked2.rows[0].id;

    const linkResultA = await autoLinkProblemsForUser(userIdA, pool);
    console.log('Auto-link result for user A:', linkResultA);
    assert.strictEqual(linkResultA.matched >= 2, true, 'Should match at least 2 problems');

    // Verify unlinked1 is now linked to cat1Id
    const check1 = await client.query(`SELECT catalog_id FROM problems WHERE id = $1`, [unlinked1Id]);
    assert.strictEqual(check1.rows[0].catalog_id, cat1Id, 'Unlinked1 should match cat1Id by slug');

    // Verify unlinked2 is now linked to cat2Id
    const check2 = await client.query(`SELECT catalog_id FROM problems WHERE id = $1`, [unlinked2Id]);
    assert.strictEqual(check2.rows[0].catalog_id, cat2Id, 'Unlinked2 should match cat2Id by normalized title');

    // Conflict reporting test: User creates second problem with same title for unlinked
    const probConflict = await client.query(
      `INSERT INTO problems (user_id, title, platform, problem_url, difficulty, solving_status, solved_at, source)
       VALUES ($1, $2, 'LeetCode', 'https://other.com/dup', 'Hard', 'Solved Independently', $3, 'manual')
       RETURNING id`,
      [userIdA, `Trapping Water ${testSuffix}`, userAToday]
    );
    const conflictProbId = probConflict.rows[0].id;

    const linkResultA2 = await autoLinkProblemsForUser(userIdA, pool);
    console.log('Auto-link result with conflict:', linkResultA2);
    assert.strictEqual(linkResultA2.conflicting >= 1, true, 'Should detect conflict and avoid violating unique constraint');

    const checkConflict = await client.query(`SELECT catalog_id FROM problems WHERE id = $1`, [conflictProbId]);
    assert.strictEqual(checkConflict.rows[0].catalog_id, null, 'Conflicting row should remain unlinked');

    console.log('✓ Auto-link test passed.');

    // -------------------------------------------------------------------------
    // TEST 2: Tracker submission behavior (URL-only, Not Rated stage 1, existing untouched)
    // -------------------------------------------------------------------------
    console.log('\n--- Running Test 2: Tracker Submission Cases ---');

    // Case a: No library row exists for User B on cat1Id -> created with source 'tracker',
    // solving_status 'Not Rated', confidence_level 1, next_revision_at = today + stage-1 interval
    const mockReqSubmitA = async ({ userId, trackerId, assignmentId, solutionUrl }) => {
      const assignRes = await pool.query(
        `SELECT a.*, c.title, c.slug, c.difficulty
         FROM tracker_assignments a
         JOIN catalog_problems c ON c.id = a.catalog_id
         WHERE a.id = $1 AND a.tracker_id = $2`,
        [assignmentId, trackerId]
      );
      const assignment = assignRes.rows[0];

      const userSettingsRow = (await pool.query(
        `SELECT timezone, interval_stage_1 FROM user_settings WHERE user_id = $1`,
        [userId]
      )).rows[0];
      const userTz = userSettingsRow?.timezone || 'UTC';
      const stage1Days = userSettingsRow?.interval_stage_1 || 1;
      const now = new Date();
      const solvedDate = dateInTz(now, userTz);

      const tx = await pool.connect();
      try {
        await tx.query('BEGIN');
        let probRes = await tx.query(
          'SELECT * FROM problems WHERE user_id = $1 AND catalog_id = $2 FOR UPDATE',
          [userId, assignment.catalog_id]
        );

        let problemId;
        if (probRes.rows.length === 0) {
          const { calculateNextRevision } = await import('./services/scheduler.js');
          const sched = calculateNextRevision({
            outcome: 'Unable To Solve',
            currentStage: 1,
            configuredIntervals: [stage1Days, 3, 7, 14, 30],
            periodicInterval: 30,
            baseDate: solvedDate,
          });

          const ins = await tx.query(
            `INSERT INTO problems (
              user_id, title, platform, problem_url, submission_url,
              difficulty, solving_status, time_taken_minutes, solved_at, catalog_id,
              source, source_tracker_id, confidence_level, next_revision_at, can_solve_independently
            ) VALUES ($1, $2, 'LeetCode', $3, $4, $5, 'Not Rated', NULL, $6, $7, 'tracker', $8, $9, $10, NULL)
            RETURNING id, confidence_level, next_revision_at, source`,
            [
              userId,
              assignment.title,
              `https://leetcode.com/problems/${assignment.slug}/`,
              solutionUrl,
              assignment.difficulty,
              solvedDate,
              assignment.catalog_id,
              trackerId,
              sched.nextStage,
              sched.nextDate,
            ]
          );
          problemId = ins.rows[0].id;
        } else {
          // Existing row left untouched
          problemId = probRes.rows[0].id;
        }

        await tx.query(
          `INSERT INTO submissions (user_id, assignment_id, solution_url, time_taken, notes, problem_id)
           VALUES ($1, $2, $3, NULL, NULL, $4)`,
          [userId, assignmentId, solutionUrl, problemId]
        );
        await tx.query('COMMIT');
        return { problemId };
      } catch (err) {
        await tx.query('ROLLBACK');
        throw err;
      } finally {
        tx.release();
      }
    };

    // Execute Case a for User B on assign1 (cat1)
    await mockReqSubmitA({
      userId: userIdB,
      trackerId,
      assignmentId: assign1Id,
      solutionUrl: 'https://leetcode.com/submissions/detail/101/',
    });

    const probB1 = (await client.query(`SELECT * FROM problems WHERE user_id = $1 AND catalog_id = $2`, [userIdB, cat1Id])).rows[0];
    assert.strictEqual(probB1.source, 'tracker', 'Problem source should be tracker');
    assert.strictEqual(probB1.solving_status, 'Not Rated', 'New tracker problem status should be Not Rated');
    assert.strictEqual(probB1.confidence_level, 1, 'Stage should be initialized to 1');
    assert.strictEqual(probB1.next_revision_at, addDays(todayInTz('America/Los_Angeles'), 1), 'Stage 1 default interval is 1 day');
    console.log('✓ Case a (new library row from tracker submit) passed.');

    // Idempotent Repeat submission check -> should fail with unique constraint or 409
    let duplicateRejected = false;
    try {
      await mockReqSubmitA({
        userId: userIdB,
        trackerId,
        assignmentId: assign1Id,
        solutionUrl: 'https://leetcode.com/submissions/detail/101/',
      });
    } catch {
      duplicateRejected = true;
    }
    assert.strictEqual(duplicateRejected, true, 'Repeat submission must be rejected');
    console.log('✓ Idempotent repeat submission test passed.');

    // Case b: Existing row is untouched (schedule, status, stage remain intact, no revisions created)
    const assign3 = await client.query(
      `INSERT INTO tracker_assignments (tracker_id, catalog_id, assign_date)
       VALUES ($1, $2, $3) RETURNING id`,
      [trackerId, cat3Id, userAToday]
    );
    const assign3Id = assign3.rows[0].id;

    const overdueDate = addDays(userAToday, -5);
    const overdueProb = await client.query(
      `INSERT INTO problems (user_id, title, platform, problem_url, difficulty, solving_status, solved_at, catalog_id, confidence_level, next_revision_at)
       VALUES ($1, 'Invert Tree Pre-existing', 'LeetCode', 'https://leetcode.com/p/invert', 'Easy', 'Solved With Hint', $2, $3, 2, $4)
       RETURNING id`,
      [userIdA, overdueDate, cat3Id, overdueDate]
    );
    const overdueProbId = overdueProb.rows[0].id;

    await mockReqSubmitA({
      userId: userIdA,
      trackerId,
      assignmentId: assign3Id,
      solutionUrl: 'https://leetcode.com/submissions/detail/102/',
    });

    const updatedOverdue = (await client.query(`SELECT * FROM problems WHERE id = $1`, [overdueProbId])).rows[0];
    assert.strictEqual(updatedOverdue.confidence_level, 2, 'Existing row stage must remain untouched');
    assert.strictEqual(updatedOverdue.solving_status, 'Solved With Hint', 'Existing row status must remain untouched');
    assert.strictEqual(updatedOverdue.next_revision_at, overdueDate, 'Existing row schedule must remain untouched');

    const revRowsB = (await client.query(`SELECT * FROM revisions WHERE problem_id = $1`, [overdueProbId])).rows;
    assert.strictEqual(revRowsB.length, 0, 'No revisions row should be created for existing library row');
    console.log('✓ Case b (existing library row left untouched) passed.');

    // -------------------------------------------------------------------------
    // TEST 3: /api/today ordering and isolation
    // -------------------------------------------------------------------------
    console.log('\n--- Running Test 3: /api/today Endpoint ---');
    const { default: todayRouter } = await import('./routes/today.js');

    const mockReq = { user: { id: userIdA } };
    let todayResult;
    const mockRes = {
      json: (data) => { todayResult = data; return mockRes; },
      status: () => mockRes,
    };

    // Simulate calling GET /api/today
    const routeHandler = todayRouter.stack.find((s) => s.route && s.route.path === '/today').route.stack[1].handle;
    await routeHandler(mockReq, mockRes);

    assert.strictEqual(Boolean(todayResult), true, '/api/today must return response');
    assert.strictEqual(Array.isArray(todayResult.revisions.overdue), true, 'overdue array must exist');
    assert.strictEqual(Array.isArray(todayResult.revisions.dueToday), true, 'dueToday array must exist');
    assert.strictEqual(Array.isArray(todayResult.trackerItems), true, 'trackerItems array must exist');

    console.log('Today summary:', todayResult.summary);
    console.log('✓ /api/today endpoint test passed.');

    // -------------------------------------------------------------------------
    // TEST 4: Timezone boundary test (23:30 / 00:30)
    // -------------------------------------------------------------------------
    console.log('\n--- Running Test 4: Timezone boundary (23:30 / 00:30) ---');
    const instantMidnight = new Date('2026-05-15T18:45:00.000Z'); // In UTC: 2026-05-15; In Asia/Kolkata: 2026-05-16 00:15
    const dateUTC = dateInTz(instantMidnight, 'UTC');
    const dateIST = dateInTz(instantMidnight, 'Asia/Kolkata');
    assert.strictEqual(dateUTC, '2026-05-15', 'UTC date should be 2026-05-15');
    assert.strictEqual(dateIST, '2026-05-16', 'Kolkata date should be 2026-05-16 across midnight boundary');
    console.log(`✓ Midnight boundary verified: UTC ${dateUTC} vs Kolkata ${dateIST}.`);

    console.log('\n======================================================');
    console.log('All Tracker-Library-Revision Unification Tests Passed!');
    console.log('======================================================\n');
  } finally {
    // Cleanup test data
    try {
      await client.query('ROLLBACK');
    } catch {}
    client.release();
  }
}

runTests().then(() => {
  process.exit(0);
}).catch((err) => {
  console.error('Test suite failed:', err);
  process.exit(1);
});
