/**
 * Adaptive Spaced-Repetition Scheduler for DSA Vault
 *
 * Requirements:
 * 1. Pure function matching calculateNextRevision shape + ease, reason, lapseCount, isLeech.
 * 2. Stage progression is the same as classic.
 * 3. Base interval for the new stage multiplied by ease: round(base interval x ease), at least 1 day.
 * 4. Ease update:
 *    - +0.05 after 'Solved Independently' when timeTaken is <= user's median time for difficulty (if median exists)
 *    - -0.10 after 'Solved With Hint'
 *    - -0.15 after 'Reviewed The Solution' or 'Unable To Solve'
 *    - Clamped to [0.80, 1.40]
 * 5. Elapsed-aware:
 *    - If an attempt is overdue (elapsedDays > scheduledInterval) and outcome is 'Solved Independently',
 *      interval basis is min(elapsedDays, 1.5 * baseInterval), never less than baseInterval.
 *      Then interval = round(intervalBasis * ease).
 * 6. Lapses & Leech detection:
 *    - lapse_count increments on 'Reviewed The Solution' or 'Unable To Solve'.
 *    - A problem is a leech when it has 3 or more lapses among its last 6 attempts.
 *    - Leech problems cap their interval at 7 days.
 * 7. Load balancing:
 *    - If target day count > 1.5 * dailyGoal:
 *      choose least-loaded day in [target - 2, target + 2], never earlier than tomorrow (baseDate + 1).
 *      Deterministic tie-break: closest to target, then later date.
 * 8. Human-readable reason string returned for storage in revisions.schedule_reason.
 */

import { addDays, todayInTz } from '../utils/dates.js';
import { DEFAULT_INTERVALS, DEFAULT_PERIODIC_INTERVAL } from './scheduler.js';

export const MIN_EASE = 0.80;
export const MAX_EASE = 1.40;

/**
 * Calculates next revision under adaptive policy.
 *
 * @param {Object} options
 * @param {string} options.outcome - One of the revision outcomes
 * @param {number} [options.currentStage=1] - 1..5
 * @param {number} [options.currentEase=1.00] - 0.80..1.40
 * @param {number} [options.timeTaken] - Time taken for this attempt in minutes
 * @param {number} [options.medianTimeTaken] - User's median time for this difficulty in minutes
 * @param {number} [options.scheduledInterval] - Interval that was previously scheduled (days)
 * @param {number} [options.elapsedDays] - Actual days elapsed since last scheduled date (if overdue)
 * @param {number} [options.lapseCount=0] - Total lapses to date
 * @param {Array<string>} [options.recentOutcomes=[]] - Outcomes of the last N attempts (for leech check)
 * @param {number[]} [options.configuredIntervals=DEFAULT_INTERVALS] - Configured intervals
 * @param {number} [options.periodicInterval=DEFAULT_PERIODIC_INTERVAL]
 * @param {Date|string} [options.baseDate=new Date()]
 * @param {number} [options.dailyGoal=3] - User's daily revision goal (problems/day)
 * @param {Record<string, number>} [options.scheduledCounts={}] - Map of 'YYYY-MM-DD' -> count of scheduled problems
 * @returns {{
 *   nextDate: string,
 *   nextStage: number,
 *   intervalDays: number,
 *   ease: number,
 *   lapseCount: number,
 *   isLeech: boolean,
 *   reason: string
 * }}
 */
export function calculateNextRevisionAdaptive({
  outcome,
  currentStage = 1,
  currentEase = 1.00,
  timeTaken,
  medianTimeTaken,
  scheduledInterval,
  elapsedDays,
  lapseCount = 0,
  recentOutcomes = [],
  configuredIntervals = DEFAULT_INTERVALS,
  periodicInterval = DEFAULT_PERIODIC_INTERVAL,
  baseDate = new Date(),
  dailyGoal = 3,
  scheduledCounts = {},
}) {
  // Normalize configured intervals
  const rawIntervals = Array.isArray(configuredIntervals)
    ? configuredIntervals.map((n) => parseInt(n, 10)).filter((n) => !isNaN(n) && n > 0)
    : [];
  const intervals = rawIntervals.length > 0 ? rawIntervals : DEFAULT_INTERVALS;
  const periodic = !isNaN(parseInt(periodicInterval, 10)) && parseInt(periodicInterval, 10) > 0
    ? parseInt(periodicInterval, 10)
    : DEFAULT_PERIODIC_INTERVAL;

  const maxStage = intervals.length;
  const safeStage = Math.max(1, parseInt(currentStage, 10) || 1);
  let nextStage = safeStage;
  let baseInterval = intervals[0];

  // 1. Stage progression (same as classic)
  switch (outcome) {
    case 'Solved Independently':
      if (safeStage >= maxStage) {
        nextStage = maxStage;
        baseInterval = periodic || intervals[maxStage - 1];
      } else {
        nextStage = safeStage + 1;
        baseInterval = intervals[nextStage - 1];
      }
      break;

    case 'Solved With Hint':
      nextStage = Math.max(1, safeStage - 1);
      baseInterval = intervals[nextStage - 1];
      break;

    case 'Reviewed The Solution':
    case 'Unable To Solve':
    default:
      nextStage = 1;
      baseInterval = intervals[0];
      break;
  }

  // 2. Ease calculation
  let ease = parseFloat(currentEase);
  if (isNaN(ease)) ease = 1.00;

  let easeDelta = 0;
  if (outcome === 'Solved Independently') {
    // +0.05 when time_taken is at or below user's median for that difficulty
    if (
      timeTaken != null &&
      medianTimeTaken != null &&
      !isNaN(timeTaken) &&
      !isNaN(medianTimeTaken) &&
      timeTaken <= medianTimeTaken
    ) {
      easeDelta = +0.05;
    }
  } else if (outcome === 'Solved With Hint') {
    easeDelta = -0.10;
  } else if (outcome === 'Reviewed The Solution' || outcome === 'Unable To Solve') {
    easeDelta = -0.15;
  }

  ease = Math.round((ease + easeDelta) * 100) / 100;
  ease = Math.max(MIN_EASE, Math.min(MAX_EASE, ease));

  // 3. Lapse count & Leech detection
  let newLapseCount = parseInt(lapseCount, 10) || 0;
  const isLapse = outcome === 'Reviewed The Solution' || outcome === 'Unable To Solve';
  if (isLapse) {
    newLapseCount += 1;
  }

  // A problem is a leech when it has 3 or more lapses among its last 6 attempts
  // recentOutcomes includes up to 5 previous attempts plus current outcome
  const allOutcomes = [...recentOutcomes, outcome];
  const last6 = allOutcomes.slice(-6);
  const lapsesInLast6 = last6.filter((o) => o === 'Reviewed The Solution' || o === 'Unable To Solve').length;
  const isLeech = lapsesInLast6 >= 3;

  // 4. Elapsed-aware calculation for overdue independent solves
  let intervalBasis = baseInterval;
  let overdueBoostApplied = false;
  if (
    outcome === 'Solved Independently' &&
    elapsedDays != null &&
    !isNaN(elapsedDays) &&
    elapsedDays > (scheduledInterval || baseInterval)
  ) {
    // interval basis is min(elapsed days, 1.5 x base interval), never less than the base
    const maxOverdueBasis = 1.5 * baseInterval;
    intervalBasis = Math.max(baseInterval, Math.min(elapsedDays, maxOverdueBasis));
    overdueBoostApplied = intervalBasis > baseInterval;
  }

  // Initial adaptive interval = round(intervalBasis x ease), at least 1 day
  let intervalDays = Math.max(1, Math.round(intervalBasis * ease));

  // Leeches cap their interval at 7 days
  let leechCapped = false;
  if (isLeech && intervalDays > 7) {
    intervalDays = 7;
    leechCapped = true;
  }

  // 5. Base date normalization ('YYYY-MM-DD')
  let baseDateStr;
  if (typeof baseDate === 'string' && /^\d{4}-\d{2}-\d{2}/.test(baseDate.trim())) {
    baseDateStr = baseDate.trim().slice(0, 10);
  } else if (baseDate instanceof Date && !isNaN(baseDate.getTime())) {
    baseDateStr = baseDate.toISOString().slice(0, 10);
  } else {
    baseDateStr = todayInTz('UTC');
  }

  const tomorrowStr = addDays(baseDateStr, 1);
  const targetDateStr = addDays(baseDateStr, intervalDays);

  // 6. Load Balancing
  // If target day already has > 1.5 x daily revision goal due:
  // choose least-loaded day within [target - 2, target + 2], never earlier than tomorrow.
  const loadCap = 1.5 * (parseInt(dailyGoal, 10) || 3);
  const targetCount = (scheduledCounts && scheduledCounts[targetDateStr]) || 0;
  let selectedDateStr = targetDateStr;
  let loadBalanced = false;

  if (targetCount > loadCap) {
    const candidateDays = [-2, -1, 1, 2];
    let bestDate = targetDateStr;
    let minLoad = targetCount;
    let minDistance = 0;

    for (const offset of candidateDays) {
      const candidateDate = addDays(targetDateStr, offset);
      // Never earlier than tomorrow
      if (candidateDate < tomorrowStr) continue;

      const candidateLoad = (scheduledCounts && scheduledCounts[candidateDate]) || 0;
      const distance = Math.abs(offset);

      // Deterministic tie-break:
      // 1. Lower load
      // 2. If load equal: smaller distance to target
      // 3. If distance equal: later date (offset > 0 over offset < 0)
      if (
        candidateLoad < minLoad ||
        (candidateLoad === minLoad && distance < minDistance) ||
        (candidateLoad === minLoad && distance === minDistance && offset > 0)
      ) {
        minLoad = candidateLoad;
        bestDate = candidateDate;
        minDistance = distance;
      }
    }

    if (bestDate !== targetDateStr) {
      selectedDateStr = bestDate;
      loadBalanced = true;
    }
  }

  // 7. Human-readable Reason string
  // Format example:
  // "Next review in 7 days: solved independently, stage 3 to 4, ease 1.10"
  // Plus details if leech, overdue boost, or load balanced
  const outcomeLabel = outcome.toLowerCase();
  const parts = [`${outcomeLabel}`];
  if (safeStage !== nextStage) {
    parts.push(`stage ${safeStage} to ${nextStage}`);
  } else {
    parts.push(`stage ${nextStage}`);
  }
  parts.push(`ease ${ease.toFixed(2)}`);

  if (overdueBoostApplied) {
    parts.push(`elapsed-aware basis ${intervalBasis.toFixed(1)}d`);
  }
  if (leechCapped) {
    parts.push('leech capped at 7d');
  } else if (isLeech) {
    parts.push('leech warning');
  }
  if (loadBalanced) {
    parts.push(`load balanced to ${selectedDateStr}`);
  }

  // Compute final difference in days between baseDateStr and selectedDateStr
  const finalIntervalDays = Math.max(1, Math.round(
    (new Date(`${selectedDateStr}T00:00:00Z`).getTime() - new Date(`${baseDateStr}T00:00:00Z`).getTime()) /
    (24 * 60 * 60 * 1000)
  ));

  const reason = `Next review in ${finalIntervalDays} day${finalIntervalDays === 1 ? '' : 's'}: ${parts.join(', ')}`;

  return {
    nextDate: selectedDateStr,
    nextStage,
    intervalDays: finalIntervalDays,
    ease,
    lapseCount: newLapseCount,
    isLeech,
    reason,
  };
}
