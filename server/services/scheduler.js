/**
 * Spaced-Repetition Scheduling Algorithm for DSA Vault
 *
 * Configurable intervals (default in days): [1, 3, 7, 14, 30]
 * Post-completion periodic interval: 30 days
 *
 * Outcomes:
 * 1. 'Solved Independently':
 *    - Advance to next configured interval stage (e.g. 1 -> 3 -> 7 -> 14 -> 30).
 *    - Beyond the final interval (stage >= 5), schedule periodically by periodic_interval (default 30 days).
 *
 * 2. 'Solved With Hint':
 *    - Step back by 1 interval stage (minimum 1 day) to reinforce understanding without starting completely over.
 *
 * 3. 'Reviewed The Solution':
 *    - Reset to early retry interval (stage 1, e.g. 1 day) to verify independent reproduction within 24-48 hours.
 *
 * 4. 'Unable To Solve':
 *    - Immediate early retry (1 day) and flags need for approach review.
 */

import { addDays, todayInTz } from '../utils/dates.js';

export const DEFAULT_INTERVALS = [1, 3, 7, 14, 30];
export const DEFAULT_PERIODIC_INTERVAL = 30;

export const REVISION_OUTCOMES = [
  'Solved Independently',
  'Solved With Hint',
  'Reviewed The Solution',
  'Unable To Solve',
];

/**
 * Calculates the next revision date and interval stage based on outcome.
 *
 * Date Math Guarantee:
 * Scheduling date arithmetic works purely on 'YYYY-MM-DD' strings via addDays,
 * eliminating all local-time Date drift or server timezone dependencies.
 *
 * Overdue Behavior:
 * When a revision is recorded N days overdue, nextDate is calculated from baseDate
 * (the attempt date), not from the overdue target date.
 *
 * @param {Object} options
 * @param {string} options.outcome - One of the 4 revision outcomes
 * @param {number} [options.currentStage=1] - Current interval stage index (1-based: 1, 2, 3, 4, 5...)
 * @param {number[]} [options.configuredIntervals=DEFAULT_INTERVALS] - Array of interval days
 * @param {number} [options.periodicInterval=DEFAULT_PERIODIC_INTERVAL] - Periodic repeat interval
 * @param {Date|string} [options.baseDate=new Date()] - Reference date for calculation ('YYYY-MM-DD' or Date)
 * @returns {{ nextDate: string, nextStage: number, intervalDays: number }}
 */
export function calculateNextRevision({
  outcome,
  currentStage = 1,
  configuredIntervals = DEFAULT_INTERVALS,
  periodicInterval = DEFAULT_PERIODIC_INTERVAL,
  baseDate = new Date(),
}) {
  // Safe normalization of configured intervals:
  // Must be an array of positive numbers; fallback to DEFAULT_INTERVALS if invalid or empty
  const rawIntervals = Array.isArray(configuredIntervals)
    ? configuredIntervals.map((n) => parseInt(n, 10)).filter((n) => !isNaN(n) && n > 0)
    : [];

  const intervals = rawIntervals.length > 0 ? rawIntervals : DEFAULT_INTERVALS;
  const periodic = !isNaN(parseInt(periodicInterval, 10)) && parseInt(periodicInterval, 10) > 0
    ? parseInt(periodicInterval, 10)
    : DEFAULT_PERIODIC_INTERVAL;

  const maxStage = intervals.length;
  // Ensure currentStage is at least 1
  const safeStage = Math.max(1, parseInt(currentStage, 10) || 1);
  let nextStage = safeStage;
  let intervalDays = intervals[0];

  switch (outcome) {
    case 'Solved Independently':
      if (safeStage >= maxStage) {
        // Beyond final stage, apply periodic revision policy
        nextStage = maxStage;
        intervalDays = periodic || intervals[maxStage - 1];
      } else {
        nextStage = safeStage + 1;
        intervalDays = intervals[nextStage - 1];
      }
      break;

    case 'Solved With Hint':
      // Fallback by 1 stage, minimum stage 1
      nextStage = Math.max(1, safeStage - 1);
      intervalDays = intervals[nextStage - 1];
      break;

    case 'Reviewed The Solution':
    case 'Unable To Solve':
    default:
      // Reset to stage 1 for immediate consolidation
      nextStage = 1;
      intervalDays = intervals[0];
      break;
  }

  // Determine baseDateStr strictly as 'YYYY-MM-DD' without local timezone shift
  let baseDateStr;
  if (typeof baseDate === 'string' && /^\d{4}-\d{2}-\d{2}/.test(baseDate.trim())) {
    baseDateStr = baseDate.trim().slice(0, 10);
  } else if (baseDate instanceof Date && !isNaN(baseDate.getTime())) {
    baseDateStr = baseDate.toISOString().slice(0, 10);
  } else {
    baseDateStr = todayInTz('UTC');
  }

  // Pure string-based date addition via addDays
  const nextDate = addDays(baseDateStr, intervalDays);

  return {
    nextDate,
    nextStage,
    intervalDays,
  };
}
