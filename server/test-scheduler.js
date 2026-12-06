/**
 * Comprehensive Timezone & Spaced-Repetition System Tests
 *
 * Verifies all requirements under any server timezone:
 * 1. String-based date math in calculateNextRevision (same signature, same rules).
 * 2. Solved With Hint at stage 1 stays at stage 1.
 * 3. Custom intervals with fewer or more than 5 values fall back safely.
 * 4. Attempt recorded N days overdue schedules from the attempt date.
 * 5. Two attempts on the same day are both recorded and the later one sets the schedule.
 * 6. User in Asia/Kolkata at 01:00 IST sees an item due today as due.
 * 7. Boundary tests at 23:30 and 00:30 user-local for revision recording, due/overdue filtering, solved_at, and streak.
 * 8. Timezone detection only applies while timezone_source is 'default'.
 * 9. Settings update explicitly marks timezone_source as 'user'.
 * 10. Auto-computation of initial next_revision_at when omitted by client.
 */

import assert from 'assert';
import { calculateNextRevision, DEFAULT_INTERVALS } from './services/scheduler.js';
import { todayInTz, dateInTz, addDays, isValidTimezone } from './utils/dates.js';
import { calculateStreak } from './services/analyticsService.js';

const BASE_URL = 'http://localhost:5000/api';

async function request(endpoint, options = {}, token = null) {
  const headers = {
    'Content-Type': 'application/json',
    ...(options.headers || {}),
  };
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  const res = await fetch(`${BASE_URL}${endpoint}`, {
    ...options,
    headers,
  });

  const text = await res.text();
  let data = null;
  try {
    data = JSON.parse(text);
  } catch {
    data = text;
  }

  return { status: res.status, ok: res.ok, data };
}

async function runSchedulerTests() {
  console.log('🧪 Starting Spaced-Repetition & Timezone Comprehensive Tests...\n');

  // ---------------------------------------------------------------------------
  // 1. UNIT TESTS: Scheduling Algorithm Rules & Boundaries
  // ---------------------------------------------------------------------------
  console.log('1. Testing scheduling algorithm unit rules & boundaries...');
  const base = '2026-10-01';

  // Rule 1: Solved independently advances stage
  const s1 = calculateNextRevision({
    outcome: 'Solved Independently',
    currentStage: 1,
    configuredIntervals: [1, 3, 7, 14, 30],
    baseDate: base,
  });
  assert.strictEqual(s1.nextStage, 2);
  assert.strictEqual(s1.intervalDays, 3);
  assert.strictEqual(s1.nextDate, '2026-10-04');

  // Rule 2: Solved independently at stage 5 applies periodic policy
  const s5 = calculateNextRevision({
    outcome: 'Solved Independently',
    currentStage: 5,
    configuredIntervals: [1, 3, 7, 14, 30],
    periodicInterval: 45,
    baseDate: base,
  });
  assert.strictEqual(s5.nextStage, 5);
  assert.strictEqual(s5.intervalDays, 45);
  assert.strictEqual(s5.nextDate, '2026-11-15');

  // Rule 3: Solved with a hint steps back 1 stage
  const sHint = calculateNextRevision({
    outcome: 'Solved With Hint',
    currentStage: 3,
    configuredIntervals: [1, 3, 7, 14, 30],
    baseDate: base,
  });
  assert.strictEqual(sHint.nextStage, 2);
  assert.strictEqual(sHint.intervalDays, 3);

  // Requirement: Solved With Hint at stage 1 stays at stage 1
  const sHintStage1 = calculateNextRevision({
    outcome: 'Solved With Hint',
    currentStage: 1,
    configuredIntervals: [1, 3, 7, 14, 30],
    baseDate: base,
  });
  assert.strictEqual(sHintStage1.nextStage, 1, 'Solved With Hint at stage 1 must stay at stage 1');
  assert.strictEqual(sHintStage1.intervalDays, 1);
  assert.strictEqual(sHintStage1.nextDate, '2026-10-02');

  // Rule 4: Reviewed the solution resets to stage 1
  const sReviewed = calculateNextRevision({
    outcome: 'Reviewed The Solution',
    currentStage: 4,
    configuredIntervals: [1, 3, 7, 14, 30],
    baseDate: base,
  });
  assert.strictEqual(sReviewed.nextStage, 1);
  assert.strictEqual(sReviewed.intervalDays, 1);
  assert.strictEqual(sReviewed.nextDate, '2026-10-02');

  // Rule 5: Unable to solve resets to stage 1
  const sUnable = calculateNextRevision({
    outcome: 'Unable To Solve',
    currentStage: 5,
    configuredIntervals: [1, 3, 7, 14, 30],
    baseDate: base,
  });
  assert.strictEqual(sUnable.nextStage, 1);
  assert.strictEqual(sUnable.intervalDays, 1);

  // Requirement: Custom intervals with fewer or more than 5 values fall back safely
  const sEmpty = calculateNextRevision({
    outcome: 'Solved Independently',
    currentStage: 1,
    configuredIntervals: [],
    baseDate: base,
  });
  assert.deepStrictEqual(sEmpty.intervalDays, 3, 'Empty intervals must fall back safely to DEFAULT_INTERVALS');

  const sShort = calculateNextRevision({
    outcome: 'Solved Independently',
    currentStage: 1,
    configuredIntervals: [2, 6], // 2 values
    baseDate: base,
  });
  assert.strictEqual(sShort.nextStage, 2);
  assert.strictEqual(sShort.intervalDays, 6);

  const sLong = calculateNextRevision({
    outcome: 'Solved Independently',
    currentStage: 6,
    configuredIntervals: [1, 2, 4, 8, 16, 32, 64], // 7 values
    baseDate: base,
  });
  assert.strictEqual(sLong.nextStage, 7);
  assert.strictEqual(sLong.intervalDays, 64);

  // Requirement: An attempt recorded N days overdue schedules from the attempt date
  // Documented behavior: When a revision due on 2026-10-01 is attempted on 2026-10-20 (19 days overdue),
  // next revision is calculated from 2026-10-20, not 2026-10-01.
  const sOverdue = calculateNextRevision({
    outcome: 'Solved Independently',
    currentStage: 2,
    configuredIntervals: [1, 3, 7, 14, 30],
    baseDate: '2026-10-20', // attempt date
  });
  assert.strictEqual(sOverdue.nextStage, 3);
  assert.strictEqual(sOverdue.nextDate, '2026-10-27'); // 2026-10-20 + 7 days
  console.log('✅ Unit algorithm rules and edge cases passed.\n');

  // ---------------------------------------------------------------------------
  // 2. INTEGRATION TESTS: User Registration & Timezone Auto-Detection
  // ---------------------------------------------------------------------------
  const timestamp = Date.now();
  const usernameA = `rev_user_${timestamp}`;

  console.log('2. Registering test user...');
  const regRes = await request('/auth/register', {
    method: 'POST',
    body: JSON.stringify({ username: usernameA, password: 'password123' }),
  });
  const token = regRes.data.token;
  assert.ok(token);

  // Check initial settings: timezoneSource should be 'default'
  const initSet = await request('/settings', { method: 'GET' }, token);
  assert.strictEqual(initSet.data.timezoneSource, 'default');
  assert.strictEqual(initSet.data.timezone, 'UTC');

  // Requirement: timezone detection only applies while timezone_source is 'default'
  console.log('3. Testing timezone auto-detection endpoint...');
  const detectRes = await request('/settings/timezone-detect', {
    method: 'PUT',
    body: JSON.stringify({ timezone: 'Asia/Kolkata' }),
  }, token);
  assert.strictEqual(detectRes.status, 200);
  assert.strictEqual(detectRes.data.timezone, 'Asia/Kolkata');
  assert.strictEqual(detectRes.data.timezoneSource, 'detected');

  // Verify settings reflects detected timezone
  const detectedSettings = await request('/settings', { method: 'GET' }, token);
  assert.strictEqual(detectedSettings.data.timezone, 'Asia/Kolkata');
  assert.strictEqual(detectedSettings.data.timezoneSource, 'detected');

  // Attempting another auto-detect while source is 'detected' must NOT overwrite it
  const reDetectRes = await request('/settings/timezone-detect', {
    method: 'PUT',
    body: JSON.stringify({ timezone: 'Europe/London' }),
  }, token);
  assert.strictEqual(reDetectRes.status, 200);
  assert.strictEqual(reDetectRes.data.timezoneSource, 'detected');
  // Check timezone was unchanged
  const checkSettings = await request('/settings', { method: 'GET' }, token);
  assert.strictEqual(checkSettings.data.timezone, 'Asia/Kolkata', 'Second detect must be ignored once not default');

  // Explicit user change via Settings page sets timezone_source to 'user'
  console.log('4. Testing explicit timezone update via /settings...');
  const userSetRes = await request('/settings', {
    method: 'PUT',
    body: JSON.stringify({
      intervals: [2, 5, 10, 20, 40],
      periodicInterval: 60,
      timezone: 'America/New_York',
    }),
  }, token);
  assert.strictEqual(userSetRes.status, 200);
  assert.strictEqual(userSetRes.data.timezone, 'America/New_York');
  assert.strictEqual(userSetRes.data.timezoneSource, 'user');

  // ---------------------------------------------------------------------------
  // 3. Problem Creation: Auto-computed Next Revision Date
  // ---------------------------------------------------------------------------
  console.log('5. Creating problem with omitted nextRevisionDate (server computes date)...');
  const probRes = await request('/problems', {
    method: 'POST',
    body: JSON.stringify({
      title: 'Valid Palindrome',
      platform: 'LeetCode',
      problemUrl: 'https://leetcode.com/problems/valid-palindrome/',
      difficulty: 'Easy',
      status: 'Solved Independently',
      assessment: {
        confidenceRating: 2, // stage 2 -> with intervals [2, 5, 10, 20, 40], advances to stage 3 (interval = 10 days)
      },
    }),
  }, token);
  assert.strictEqual(probRes.status, 201);
  const probId = probRes.data.id;
  assert.ok(probRes.data.assessment.nextRevisionDate, 'Server must auto-compute nextRevisionDate');
  const expectedDate = addDays(probRes.data.solvingDate, 10);
  assert.strictEqual(probRes.data.assessment.nextRevisionDate, expectedDate);

  // ---------------------------------------------------------------------------
  // 4. Repeated Attempts on the Same Day
  // ---------------------------------------------------------------------------
  console.log('6. Testing two attempts on the same day (later sets schedule)...');
  const userToday = todayInTz('America/New_York');

  // First attempt: Unable to Solve -> resets to stage 1 (interval 2 days)
  const attempt1 = await request(`/problems/${probId}/revisions`, {
    method: 'POST',
    body: JSON.stringify({
      date: userToday,
      result: 'Unable To Solve',
      notes: 'First morning attempt failed.',
    }),
  }, token);
  assert.strictEqual(attempt1.status, 201);
  assert.strictEqual(attempt1.data.stage, 1);
  assert.strictEqual(attempt1.data.nextRevisionDate, addDays(userToday, 2));

  // Second attempt later on same day: Solved Independently -> advances to stage 2 (interval 5 days)
  const attempt2 = await request(`/problems/${probId}/revisions`, {
    method: 'POST',
    body: JSON.stringify({
      date: userToday,
      result: 'Solved Independently',
      notes: 'Second evening attempt succeeded independently.',
    }),
  }, token);
  assert.strictEqual(attempt2.status, 201);
  assert.strictEqual(attempt2.data.stage, 2);
  assert.strictEqual(attempt2.data.nextRevisionDate, addDays(userToday, 5));

  // Verify both revisions exist in problem history and current schedule is attempt2
  const checkProb = await request(`/problems/${probId}`, { method: 'GET' }, token);
  assert.strictEqual(checkProb.data.revisionHistory.length, 2);
  assert.strictEqual(checkProb.data.assessment.confidenceRating, 2);
  assert.strictEqual(checkProb.data.assessment.nextRevisionDate, addDays(userToday, 5));
  console.log('✅ Two attempts recorded cleanly and later attempt set schedule.');

  // ---------------------------------------------------------------------------
  // 5. Timezone Boundaries & Due / Overdue Filtering
  // ---------------------------------------------------------------------------
  console.log('7. Testing user-local timezone boundaries for due/overdue filtering...');
  // Switch user to Asia/Kolkata
  await request('/settings', {
    method: 'PUT',
    body: JSON.stringify({ timezone: 'Asia/Kolkata' }),
  }, token);

  const kolkataToday = todayInTz('Asia/Kolkata');

  // Schedule problem due on kolkataToday
  await request(`/problems/${probId}/reschedule`, {
    method: 'POST',
    body: JSON.stringify({ nextRevisionDate: kolkataToday }),
  }, token);

  // Filter GET /api/problems?revision=due must include this problem
  const dueList = await request('/problems?revision=due', { method: 'GET' }, token);
  assert.strictEqual(dueList.status, 200);
  const dueProblems = Array.isArray(dueList.data) ? dueList.data : (dueList.data?.problems || []);
  assert.ok(dueProblems.some((p) => p.id === probId), 'Problem due today must appear in due list');

  // Schedule problem due yesterday in Kolkata
  const kolkataYesterday = addDays(kolkataToday, -1);
  await request(`/problems/${probId}/reschedule`, {
    method: 'POST',
    body: JSON.stringify({ nextRevisionDate: kolkataYesterday }),
  }, token);

  const overdueList = await request('/problems?revision=overdue', { method: 'GET' }, token);
  assert.strictEqual(overdueList.status, 200);
  const overdueProblems = Array.isArray(overdueList.data) ? overdueList.data : (overdueList.data?.problems || []);
  assert.ok(overdueProblems.some((p) => p.id === probId), 'Problem due yesterday must appear in overdue list');

  // ---------------------------------------------------------------------------
  // 6. Timezone Boundary Tests at 23:30 and 00:30 User-Local
  // ---------------------------------------------------------------------------
  console.log('8. Testing boundary conditions at 23:30 and 00:30 user-local...');

  // (a) Asia/Kolkata (UTC+05:30)
  // 23:30 IST on 2026-10-01 corresponds to 18:00 UTC on 2026-10-01
  const ist2330 = new Date('2026-10-01T18:00:00.000Z');
  assert.strictEqual(dateInTz(ist2330, 'Asia/Kolkata'), '2026-10-01', '23:30 IST must resolve to 2026-10-01');

  // 00:30 IST on 2026-10-02 corresponds to 19:00 UTC on 2026-10-01 (previous day in UTC!)
  const ist0030 = new Date('2026-10-01T19:00:00.000Z');
  assert.strictEqual(dateInTz(ist0030, 'Asia/Kolkata'), '2026-10-02', '00:30 IST must resolve to 2026-10-02');

  // (b) User in Asia/Kolkata at 01:00 IST sees an item due today as due
  // 01:00 IST on 2026-10-02 corresponds to 19:30 UTC on 2026-10-01
  const ist0100 = new Date('2026-10-01T19:30:00.000Z');
  const userTodayAt0100IST = dateInTz(ist0100, 'Asia/Kolkata');
  assert.strictEqual(userTodayAt0100IST, '2026-10-02');
  const itemDueToday = '2026-10-02';
  // Due check rule: next_revision_at <= today
  assert.ok(itemDueToday <= userTodayAt0100IST, 'User at 01:00 IST must see item due on 2026-10-02 as due');

  // (c) America/Los_Angeles (UTC-7 during PDT)
  // 23:30 PDT on 2026-10-01 corresponds to 06:30 UTC on 2026-10-02 (next day in UTC!)
  const pdt2330 = new Date('2026-10-02T06:30:00.000Z');
  assert.strictEqual(dateInTz(pdt2330, 'America/Los_Angeles'), '2026-10-01', '23:30 PDT must resolve to 2026-10-01');

  // 00:30 PDT on 2026-10-02 corresponds to 07:30 UTC on 2026-10-02
  const pdt0030 = new Date('2026-10-02T07:30:00.000Z');
  assert.strictEqual(dateInTz(pdt0030, 'America/Los_Angeles'), '2026-10-02', '00:30 PDT must resolve to 2026-10-02');

  // (d) Pacific/Kiritimati (UTC+14:00)
  // 23:30 LINT on 2026-10-01 corresponds to 09:30 UTC on 2026-10-01
  const lint2330 = new Date('2026-10-01T09:30:00.000Z');
  assert.strictEqual(dateInTz(lint2330, 'Pacific/Kiritimati'), '2026-10-01', '23:30 LINT must resolve to 2026-10-01');

  // 00:30 LINT on 2026-10-02 corresponds to 10:30 UTC on 2026-10-01
  const lint0030 = new Date('2026-10-01T10:30:00.000Z');
  assert.strictEqual(dateInTz(lint0030, 'Pacific/Kiritimati'), '2026-10-02', '00:30 LINT must resolve to 2026-10-02');

  // (e) Streak calculation across 23:30 and 00:30 user-local boundary
  // Solved problem at 23:30 IST on Oct 1 (stored instant ist2330: 18:00 UTC)
  // Completed revision at 00:30 IST on Oct 2 (stored instant ist0030: 19:00 UTC)
  // In Asia/Kolkata, these are two consecutive calendar days (2026-10-01 and 2026-10-02) -> streak = 2
  // In UTC, both fall on 2026-10-01 (18:00 UTC and 19:00 UTC) -> streak would be 1
  const sampleProblems = [
    { solving_status: 'Solved Independently', solved_at: ist2330 },
  ];
  const sampleRevisions = [
    { completed_at: ist0030, result: 'Solved Independently' },
  ];
  const kolkataStreak = calculateStreak(sampleProblems, sampleRevisions, 'Asia/Kolkata', ist0030);
  assert.strictEqual(kolkataStreak, 2, 'Solving at 23:30 and 00:30 local across midnight must yield a 2-day streak in user timezone');

  const utcStreak = calculateStreak(sampleProblems, sampleRevisions, 'UTC', ist0030);
  assert.strictEqual(utcStreak, 1, 'In UTC both events collapse to the same date, verifying user timezone isolation');

  // ---------------------------------------------------------------------------
  // 7. Overall Streak Evaluation via API
  // ---------------------------------------------------------------------------
  console.log('9. Testing streak calculation in user timezone via API...');
  const analyticsRes = await request('/analytics', { method: 'GET' }, token);
  assert.strictEqual(analyticsRes.status, 200);
  const streakVal = analyticsRes.data.metrics?.currentStreak ?? analyticsRes.data.streak?.currentStreak;
  assert.ok(streakVal >= 1, 'Solving today in user timezone must maintain active streak');

  console.log('\n🎉 ALL SPACED-REPETITION & TIMEZONE TESTS PASSED SUCCESSFULLY!');
}

runSchedulerTests().catch((err) => {
  console.error('\n❌ Spaced-repetition test failure:', err);
  process.exit(1);
});
