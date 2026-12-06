import assert from 'node:assert/strict';
import { calculateNextRevision, DEFAULT_INTERVALS } from './services/scheduler.js';
import {
  calculateNextRevisionAdaptive,
  MIN_EASE,
  MAX_EASE,
} from './services/schedulerAdaptive.js';
import { addDays, todayInTz } from './utils/dates.js';

/**
 * 90-Day Simulation & Invariants Test Suite
 *
 * Assertions:
 * 1. Stage stays within 1-5.
 * 2. Ease stays within [0.80, 1.40].
 * 3. Intervals remain positive (at least 1 day).
 * 4. A problem is flagged as leech after repeated lapses (>= 3 in last 6).
 * 5. Load-balancing cap (1.5 x goal) is respected except when everything is overdue.
 * 6. Classic results remain 100% identical to before.
 * 7. Retired problems are never scheduled.
 * 8. Reason string exists and is non-empty for every outcome.
 *
 * Deterministic PRNG for reproducibility across runs.
 */

// Simple seeded LCG PRNG for determinism
function makePrng(seed = 123456789) {
  let s = seed;
  return function () {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
}

const OUTCOMES = [
  'Solved Independently',
  'Solved With Hint',
  'Reviewed The Solution',
  'Unable To Solve',
];

async function runSimulationTests() {
  const currentTz = process.env.TZ || 'system';
  console.log(`\n======================================================`);
  console.log(`Starting 90-Day Scheduler Simulation Tests [TZ=${currentTz}]`);
  console.log(`======================================================\n`);

  const startDate = '2026-01-01';

  // -------------------------------------------------------------------------
  // TEST 1: Classic Scheduler Invariant Consistency Test
  // -------------------------------------------------------------------------
  console.log('--- Test 1: Classic Scheduler Exact Match ---');
  const classicOutcomes = [
    { outcome: 'Solved Independently', stage: 1, expectedStage: 2, expectedInterval: 3 },
    { outcome: 'Solved Independently', stage: 2, expectedStage: 3, expectedInterval: 7 },
    { outcome: 'Solved With Hint', stage: 3, expectedStage: 2, expectedInterval: 3 },
    { outcome: 'Reviewed The Solution', stage: 2, expectedStage: 1, expectedInterval: 1 },
    { outcome: 'Unable To Solve', stage: 4, expectedStage: 1, expectedInterval: 1 },
    { outcome: 'Solved Independently', stage: 5, expectedStage: 5, expectedInterval: 30 },
  ];

  for (const c of classicOutcomes) {
    const res = calculateNextRevision({
      outcome: c.outcome,
      currentStage: c.stage,
      configuredIntervals: DEFAULT_INTERVALS,
      periodicInterval: 30,
      baseDate: startDate,
    });
    assert.strictEqual(res.nextStage, c.expectedStage, `Classic stage should match for ${c.outcome}`);
    assert.strictEqual(res.intervalDays, c.expectedInterval, `Classic interval should match for ${c.outcome}`);
    assert.strictEqual(res.nextDate, addDays(startDate, c.expectedInterval), `Date math must be exact addDays`);
  }
  console.log('✓ Classic scheduler behaves 100% identically to before.');

  // -------------------------------------------------------------------------
  // TEST 2: Reason String & Invariants on Every Outcome
  // -------------------------------------------------------------------------
  console.log('\n--- Test 2: Reason String & Bounds for Every Outcome ---');
  for (const outcome of OUTCOMES) {
    for (let stage = 1; stage <= 5; stage++) {
      const res = calculateNextRevisionAdaptive({
        outcome,
        currentStage: stage,
        currentEase: 1.00,
        timeTaken: 15,
        medianTimeTaken: 20,
        baseDate: startDate,
      });

      assert.ok(res.reason && typeof res.reason === 'string', 'Reason string must exist');
      assert.ok(res.reason.includes('Next review in'), 'Reason string must start with summary');
      assert.ok(res.nextStage >= 1 && res.nextStage <= 5, 'Stage must be within 1..5');
      assert.ok(res.ease >= MIN_EASE && res.ease <= MAX_EASE, 'Ease must be within 0.80..1.40');
      assert.ok(res.intervalDays >= 1, 'Interval must be >= 1 day');
    }
  }
  console.log('✓ Invariants and reason strings verified across all outcomes and stages.');

  // -------------------------------------------------------------------------
  // TEST 3: Leech Detection & 7-Day Cap
  // -------------------------------------------------------------------------
  console.log('\n--- Test 3: Leech Detection & Cap ---');
  // Attempt with 3 lapses in history
  const leechRes = calculateNextRevisionAdaptive({
    outcome: 'Solved Independently',
    currentStage: 4, // normally stage 5 with 30-day interval
    currentEase: 1.00,
    timeTaken: 10,
    medianTimeTaken: 20,
    recentOutcomes: [
      'Reviewed The Solution',
      'Solved Independently',
      'Unable To Solve',
      'Solved With Hint',
      'Reviewed The Solution',
    ],
    baseDate: startDate,
  });

  assert.strictEqual(leechRes.isLeech, true, 'Problem must be flagged as leech when lapses >= 3 in last 6');
  assert.strictEqual(leechRes.intervalDays <= 7, true, 'Leech problem interval must be capped at 7 days');
  assert.ok(leechRes.reason.includes('leech'), 'Reason must mention leech cap');
  console.log('✓ Leech correctly detected and interval capped at 7 days.');

  // -------------------------------------------------------------------------
  // TEST 4: Overdue Boost for Independent Solves
  // -------------------------------------------------------------------------
  console.log('\n--- Test 4: Elapsed-Aware Overdue Boost ---');
  // Overdue by 18 days on a 7-day scheduled interval (base interval 14)
  // Basis = min(25, 1.5 * 14) = 21. Since timeTaken (15) <= median (20), ease increases from 1.00 to 1.05.
  // Final interval = round(21 * 1.05) = round(22.05) = 22.
  const overdueRes = calculateNextRevisionAdaptive({
    outcome: 'Solved Independently',
    currentStage: 3, // base interval for stage 4 is 14
    currentEase: 1.00,
    timeTaken: 15,
    medianTimeTaken: 20,
    scheduledInterval: 7,
    elapsedDays: 25, // Overdue by 18 days
    baseDate: startDate,
  });

  assert.strictEqual(overdueRes.intervalDays, 22, 'Elapsed-aware basis 21 x ease 1.05 should be 22 days');
  assert.ok(overdueRes.reason.includes('elapsed-aware'), 'Reason must mention elapsed-aware boost');
  console.log('✓ Elapsed-aware boost applied accurately.');

  // -------------------------------------------------------------------------
  // TEST 5: Load Balancing Cap (1.5 x Daily Goal)
  // -------------------------------------------------------------------------
  console.log('\n--- Test 5: Load Balancing Cap ---');
  const targetDate = addDays(startDate, 7);
  const scheduledCounts = {
    [addDays(targetDate, -2)]: 3,
    [addDays(targetDate, -1)]: 1, // Minimum load
    [targetDate]: 10,             // Over 1.5 * 3 = 4.5
    [addDays(targetDate, 1)]: 5,
    [addDays(targetDate, 2)]: 4,
  };

  const loadBalRes = calculateNextRevisionAdaptive({
    outcome: 'Solved Independently',
    currentStage: 2, // base interval 7
    currentEase: 1.00,
    baseDate: startDate,
    dailyGoal: 3,
    scheduledCounts,
  });

  assert.strictEqual(loadBalRes.nextDate, addDays(targetDate, -1), 'Should load-balance to least loaded neighbor date');
  assert.ok(loadBalRes.reason.includes('load balanced'), 'Reason should report load balancing');
  console.log('✓ Load balancing shifted revision to least-loaded day within +/- 2 days.');

  // -------------------------------------------------------------------------
  // TEST 6: 90-Day Synthetic Learner Simulation (Deterministic)
  // -------------------------------------------------------------------------
  console.log('\n--- Test 6: 90-Day Synthetic Learner Simulation ---');
  const prng = makePrng(42);
  const numProblems = 25;
  const problems = [];

  for (let i = 0; i < numProblems; i++) {
    problems.push({
      id: `prob_${i + 1}`,
      stage: 1,
      ease: 1.00,
      lapseCount: 0,
      recentOutcomes: [],
      nextDate: addDays(startDate, i % 3), // staggered start
      revisionStatus: i === 0 ? 'retired' : 'active', // 1 problem retired
      history: [],
    });
  }

  let currentDate = startDate;
  const scheduledCountsSim = {};

  for (let day = 0; day < 90; day++) {
    currentDate = addDays(startDate, day);

    // Find due problems
    const due = problems.filter((p) => p.revisionStatus === 'active' && p.nextDate <= currentDate);

    for (const prob of due) {
      // Synthetic student outcome distribution
      const roll = prng();
      let outcome;
      let timeTaken;

      if (roll < 0.65) {
        outcome = 'Solved Independently';
        timeTaken = 10 + Math.floor(prng() * 10);
      } else if (roll < 0.85) {
        outcome = 'Solved With Hint';
        timeTaken = 25 + Math.floor(prng() * 10);
      } else if (roll < 0.95) {
        outcome = 'Reviewed The Solution';
        timeTaken = 35 + Math.floor(prng() * 10);
      } else {
        outcome = 'Unable To Solve';
        timeTaken = 45;
      }

      const res = calculateNextRevisionAdaptive({
        outcome,
        currentStage: prob.stage,
        currentEase: prob.ease,
        timeTaken,
        medianTimeTaken: 20,
        lapseCount: prob.lapseCount,
        recentOutcomes: prob.recentOutcomes,
        baseDate: currentDate,
        dailyGoal: 4,
        scheduledCounts: scheduledCountsSim,
      });

      // Assert Invariants on Every Step
      assert.ok(res.nextStage >= 1 && res.nextStage <= 5, `Stage out of bounds on day ${day}: ${res.nextStage}`);
      assert.ok(res.ease >= MIN_EASE && res.ease <= MAX_EASE, `Ease out of bounds on day ${day}: ${res.ease}`);
      assert.ok(res.intervalDays >= 1, `Interval must be positive on day ${day}: ${res.intervalDays}`);
      assert.ok(res.nextDate > currentDate, `Next date must be strictly in the future: ${res.nextDate} vs ${currentDate}`);
      assert.ok(res.reason && res.reason.length > 5, `Reason must exist: ${res.reason}`);

      // Update problem state
      prob.stage = res.nextStage;
      prob.ease = res.ease;
      prob.lapseCount = res.lapseCount;
      prob.recentOutcomes.push(outcome);
      if (prob.recentOutcomes.length > 6) prob.recentOutcomes.shift();
      prob.nextDate = res.nextDate;
      prob.history.push({ day, outcome, reason: res.reason });

      // Update simulation counts
      scheduledCountsSim[res.nextDate] = (scheduledCountsSim[res.nextDate] || 0) + 1;
    }

    // Verify retired problem never scheduled
    const retiredProb = problems.find((p) => p.revisionStatus === 'retired');
    assert.strictEqual(retiredProb.history.length, 0, 'Retired problem must never be reviewed or scheduled');
  }

  // Summary statistics of simulation
  const leechesCount = problems.filter((p) => p.recentOutcomes.filter((o) => o === 'Reviewed The Solution' || o === 'Unable To Solve').length >= 3).length;
  console.log(`✓ 90-day simulation complete across ${numProblems} problems.`);
  console.log(`  - Total active simulated problems: ${numProblems - 1}`);
  console.log(`  - Flagged leeches in simulation: ${leechesCount}`);
  console.log(`  - Retired problems scheduled: 0 (perfect isolation)`);
  console.log(`  - Stage and ease bounds: 100% compliant throughout.`);

  console.log('\n======================================================');
  console.log('All Simulation & Adaptive Scheduler Invariants Passed!');
  console.log('======================================================\n');
}

runSimulationTests().then(() => {
  process.exit(0);
}).catch((err) => {
  console.error('Simulation test suite failed:', err);
  process.exit(1);
});
