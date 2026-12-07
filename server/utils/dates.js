/**
 * Timezone and Date Utility Library for DSA Vault
 *
 * Guarantees correct date computations in any timezone, independent of server machine TZ.
 * All scheduling date arithmetic works on 'YYYY-MM-DD' strings, never local-time Date arithmetic.
 */

/**
 * Checks whether an IANA timezone string is valid.
 *
 * @param {string} tz - IANA timezone identifier (e.g. 'Asia/Kolkata', 'UTC')
 * @returns {boolean}
 */
export function isValidTimezone(tz) {
  if (!tz || typeof tz !== 'string') return false;
  try {
    Intl.DateTimeFormat(undefined, { timeZone: tz.trim() });
    return true;
  } catch {
    return false;
  }
}

/**
 * Formats a given instant (Date or timestamp) into 'YYYY-MM-DD' in the specified timezone.
 * Defaults to 'UTC' if timezone is invalid or unrecognized.
 *
 * @param {Date|number|string} [instant=new Date()]
 * @param {string} [tz='UTC']
 * @returns {string} 'YYYY-MM-DD'
 */
export function dateInTz(instant = new Date(), tz = 'UTC') {
  const targetTz = isValidTimezone(tz) ? tz.trim() : 'UTC';
  const d = instant instanceof Date ? instant : new Date(instant);
  try {
    const formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone: targetTz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    return formatter.format(d);
  } catch {
    // en-CA formatter format is always YYYY-MM-DD
    return new Date(d.getTime()).toISOString().slice(0, 10);
  }
}

/**
 * Computes today's date ('YYYY-MM-DD') in the specified timezone.
 *
 * @param {string} [tz='UTC']
 * @returns {string} 'YYYY-MM-DD'
 */
export function todayInTz(tz = 'UTC') {
  return dateInTz(new Date(), tz);
}

/**
 * Backwards-compatible alias for todayInTz with date fallback.
 *
 * @param {string} timezone
 * @param {Date} [date=new Date()]
 * @returns {string} 'YYYY-MM-DD'
 */
export function getTodayInTimezone(timezone, date = new Date()) {
  return dateInTz(date, timezone);
}

/**
 * Adds (or subtracts) n calendar days to a 'YYYY-MM-DD' date string.
 * Uses UTC Date construction to guarantee clean, daylight-saving-safe string arithmetic.
 *
 * @param {string} dateStr - 'YYYY-MM-DD'
 * @param {number} n - Number of days to add
 * @returns {string} 'YYYY-MM-DD'
 */
export function addDays(dateStr, n) {
  if (!dateStr || typeof dateStr !== 'string') {
    dateStr = todayInTz('UTC');
  }
  const parts = dateStr.slice(0, 10).split('-').map(Number);
  const y = parts[0];
  const m = parts[1];
  const d = parts[2];
  if (isNaN(y) || isNaN(m) || isNaN(d)) {
    throw new Error(`Invalid date string for addDays: ${dateStr}`);
  }
  const dt = new Date(Date.UTC(y, m - 1, d + n));
  return dt.toISOString().slice(0, 10);
}

/**
 * Backwards-compatible alias for addDays.
 *
 * @param {string} dateStr
 * @param {number} n
 * @returns {string} 'YYYY-MM-DD'
 */
export function addDaysString(dateStr, n) {
  return addDays(dateStr, n);
}

/**
 * Extracts local wall-clock time components for an instant in the given timezone.
 *
 * @param {Date|number|string} [instant=new Date()]
 * @param {string} [tz='UTC']
 * @returns {{ hours: number, minutes: number, seconds: number, totalMinutes: number, totalSeconds: number, hhmm: string }}
 */
export function timeInTz(instant = new Date(), tz = 'UTC') {
  const safeTz = isValidTimezone(tz) ? tz.trim() : 'UTC';
  const dt = instant instanceof Date ? instant : new Date(instant);
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: safeTz,
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(dt);

  const map = {};
  for (const p of parts) {
    map[p.type] = p.value;
  }

  let hours = parseInt(map.hour, 10);
  if (Number.isNaN(hours) || hours === 24) hours = 0;
  const minutes = parseInt(map.minute, 10) || 0;
  const seconds = parseInt(map.second, 10) || 0;

  return {
    hours,
    minutes,
    seconds,
    totalMinutes: hours * 60 + minutes,
    totalSeconds: hours * 3600 + minutes * 60 + seconds,
    hhmm: `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`,
  };
}

/**
 * Checks whether a string is a valid calendar 'YYYY-MM-DD' date (rejects e.g. 2026-02-30).
 *
 * @param {string} str
 * @returns {boolean}
 */
export function isValidCalendarDate(str) {
  if (typeof str !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(str)) return false;
  const [y, m, d] = str.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}
