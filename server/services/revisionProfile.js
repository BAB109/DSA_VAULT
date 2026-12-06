/**
 * Revision Profile & Lifecycle Policy for DSA Vault
 *
 * Defines:
 * - Difficulty-calibrated initial confidence stage (START_STAGE):
 *   Easy problems start at stage 2 (skipping the shortest 1-day review),
 *   while Medium and Hard start at stage 1.
 * - Mastery auto-graduation thresholds (GRADUATE_AFTER):
 *   Consecutive 'Solved Independently' review outcomes required before
 *   automatically retiring a problem as mastered ('graduated').
 * - Stage-to-interval helper `intervalForStage(stage, userIntervals)` for
 *   initial scheduling, resume, and backfill without relying on fake outcomes.
 */

import { DEFAULT_INTERVALS } from './scheduler.js';

/**
 * Initial spaced-repetition stage assigned when a tracker problem enters revision.
 * Keys match catalog / problem difficulty values.
 */
export const START_STAGE = Object.freeze({
  Easy: 2,
  Medium: 1,
  Hard: 1,
});

/**
 * Number of consecutive latest 'Solved Independently' completed revisions
 * required for automatic graduation into 'retired' (retired_reason = 'graduated').
 */
export const GRADUATE_AFTER = Object.freeze({
  Easy: 2,
  Medium: 4,
  Hard: 5,
});

/**
 * Normalize user intervals array with safe element-wise & whole-array fallback
 * to DEFAULT_INTERVALS ([1, 3, 7, 14, 30]).
 *
 * @param {number[]|{intervals?: number[]}} [userIntervals]
 * @returns {number[]}
 */
export function normalizeIntervals(userIntervals) {
  const raw = Array.isArray(userIntervals)
    ? userIntervals
    : Array.isArray(userIntervals?.intervals)
      ? userIntervals.intervals
      : [];

  return DEFAULT_INTERVALS.map((fallbackVal, idx) => {
    const parsed = parseInt(raw[idx], 10);
    return !Number.isNaN(parsed) && parsed > 0 ? parsed : fallbackVal;
  });
}

/**
 * Resolve the configured interval (in days) for a 1-based stage number.
 * Uses userIntervals[stage - 1] with a safe fallback to DEFAULT_INTERVALS.
 *
 * @param {number} stage - 1-based stage index (clamped to [1, intervals.length])
 * @param {number[]|{intervals?: number[]}} [userIntervals] - User intervals array or config object
 * @returns {number} Positive integer interval in days
 */
export function intervalForStage(stage, userIntervals) {
  const intervals = normalizeIntervals(userIntervals);
  const parsedStage = parseInt(stage, 10);
  const safeStage = !Number.isNaN(parsedStage) && parsedStage >= 1 ? parsedStage : 1;
  const clampedIdx = Math.min(intervals.length - 1, safeStage - 1);
  return intervals[clampedIdx];
}

/**
 * Resolve initial stage for a difficulty level (defaults to 1 if unknown).
 *
 * @param {string} difficulty - 'Easy' | 'Medium' | 'Hard'
 * @returns {number}
 */
export function getStartStage(difficulty) {
  return START_STAGE[difficulty] ?? 1;
}

/**
 * Resolve consecutive independent-review count needed to auto-graduate.
 *
 * @param {string} difficulty - 'Easy' | 'Medium' | 'Hard'
 * @returns {number}
 */
export function getGraduateThreshold(difficulty) {
  return GRADUATE_AFTER[difficulty] ?? GRADUATE_AFTER.Medium;
}
