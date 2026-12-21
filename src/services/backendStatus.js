/**
 * Centralized Backend Availability & Cold-Start Wake-Up Manager.
 *
 * - Single-flight: at most one /api/health wake-up loop runs at any time.
 * - Uses progressive retry delays: 2s, 3s, 5s, 8s, 10s (capped at 120s total).
 * - Distinguishes CONNECTING, WAKING, CONNECTED, TEMPORARILY_UNAVAILABLE, RATE_LIMITED.
 * - Respects HTTP 429 Retry-After headers without hammering the backend.
 */

export const BACKEND_STATES = {
  CONNECTING: 'CONNECTING',
  WAKING: 'WAKING',
  CONNECTED: 'CONNECTED',
  TEMPORARILY_UNAVAILABLE: 'TEMPORARILY_UNAVAILABLE',
  RATE_LIMITED: 'RATE_LIMITED',
};

export const RETRY_DELAYS_MS = [2000, 3000, 5000, 8000, 10000];
export const MAX_WAKEUP_WINDOW_MS = 120000;
export const HEALTH_CHECK_TIMEOUT_MS = 30000;
export const SLOW_CONNECT_THRESHOLD_MS = 2500;

function getDefaultBaseUrl() {
  try {
    return (typeof import.meta !== 'undefined' && import.meta.env && import.meta.env.VITE_API_URL) || '/api';
  } catch {
    return '/api';
  }
}

/**
 * Parses an HTTP Retry-After header value (seconds or HTTP-date) into clamped seconds.
 */
export function parseRetryAfterSeconds(headerValue, fallbackSeconds = 30) {
  if (!headerValue) return fallbackSeconds;
  const trimmed = String(headerValue).trim();
  if (/^\d+$/.test(trimmed)) {
    const secs = parseInt(trimmed, 10);
    return Math.min(300, Math.max(1, secs));
  }
  const dateMs = Date.parse(trimmed);
  if (!Number.isNaN(dateMs)) {
    const diffSecs = Math.ceil((dateMs - Date.now()) / 1000);
    return Math.min(300, Math.max(1, diffSecs));
  }
  return fallbackSeconds;
}

function isTransientStatus(status) {
  return status === 502 || status === 503 || status === 504;
}

class BackendStatusManager {
  constructor() {
    this._state = {
      status: BACKEND_STATES.CONNECTING,
      attempt: 0,
      elapsedMs: 0,
      nextRetryInMs: 0,
      retryAfterSeconds: null,
      lastError: null,
    };
    this._listeners = new Set();
    this._inFlightPromise = null;
    this._activeAbortController = null;
    this._sleepTimer = null;
    this._sleepResolve = null;
    this._slowTimer = null;
    this._elapsedTimer = null;
    this._cycleId = 0;
  }

  getSnapshot() {
    return { ...this._state };
  }

  subscribe(listener) {
    this._listeners.add(listener);
    return () => {
      this._listeners.delete(listener);
    };
  }

  _emit(patch) {
    this._state = { ...this._state, ...patch };
    const snapshot = this.getSnapshot();
    for (const listener of this._listeners) {
      try {
        listener(snapshot);
      } catch {
        // Ignore subscriber errors
      }
    }
  }

  _clearTimers() {
    if (this._slowTimer) {
      clearTimeout(this._slowTimer);
      this._slowTimer = null;
    }
    if (this._elapsedTimer) {
      clearInterval(this._elapsedTimer);
      this._elapsedTimer = null;
    }
    if (this._sleepTimer) {
      clearTimeout(this._sleepTimer);
      this._sleepTimer = null;
    }
    if (this._sleepResolve) {
      const resolve = this._sleepResolve;
      this._sleepResolve = null;
      resolve(false);
    }
  }

  _abortActiveRequest() {
    if (this._activeAbortController) {
      try {
        this._activeAbortController.abort();
      } catch {
        // Ignore abort errors
      }
      this._activeAbortController = null;
    }
  }

  _sleep(ms, cycleId) {
    return new Promise((resolve) => {
      if (cycleId !== this._cycleId) {
        resolve(false);
        return;
      }
      this._sleepResolve = resolve;
      this._sleepTimer = setTimeout(() => {
        this._sleepTimer = null;
        this._sleepResolve = null;
        resolve(cycleId === this._cycleId);
      }, ms);
    });
  }

  markConnected() {
    this._cycleId += 1;
    this._clearTimers();
    this._abortActiveRequest();
    this._inFlightPromise = null;
    if (this._state.status !== BACKEND_STATES.CONNECTED) {
      this._emit({
        status: BACKEND_STATES.CONNECTED,
        nextRetryInMs: 0,
        retryAfterSeconds: null,
        lastError: null,
      });
    }
  }

  markRateLimited(retryAfterSeconds = 30, message = 'Too many requests. Please wait before trying again.') {
    this._cycleId += 1;
    this._clearTimers();
    this._abortActiveRequest();
    this._inFlightPromise = null;
    this._emit({
      status: BACKEND_STATES.RATE_LIMITED,
      nextRetryInMs: 0,
      retryAfterSeconds,
      lastError: message,
    });
  }

  /**
   * Ensures the backend is awake and reachable via GET /api/health.
   * Deduplicates concurrent callers onto a single wake-up loop.
   * Returns true if CONNECTED, false otherwise.
   */
  ensureBackendReady(options = {}) {
    const {
      force = false,
      fetchImpl = (typeof fetch !== 'undefined' ? fetch : null),
      baseUrl = getDefaultBaseUrl(),
      retryDelaysMs = RETRY_DELAYS_MS,
      maxWindowMs = MAX_WAKEUP_WINDOW_MS,
      timeoutMs = HEALTH_CHECK_TIMEOUT_MS,
      slowThresholdMs = SLOW_CONNECT_THRESHOLD_MS,
    } = options;

    if (!force && this._state.status === BACKEND_STATES.CONNECTED) {
      return Promise.resolve(true);
    }

    if (this._inFlightPromise && !force) {
      return this._inFlightPromise;
    }

    if (force) {
      this._cycleId += 1;
      this._clearTimers();
      this._abortActiveRequest();
      this._inFlightPromise = null;
    }

    const cycleId = ++this._cycleId;
    const startedAt = Date.now();
    const healthUrl = `${baseUrl.replace(/\/+$/, '')}/health`;

    this._emit({
      status: BACKEND_STATES.CONNECTING,
      attempt: 0,
      elapsedMs: 0,
      nextRetryInMs: 0,
      retryAfterSeconds: null,
      lastError: null,
    });

    this._slowTimer = setTimeout(() => {
      if (cycleId === this._cycleId && this._state.status === BACKEND_STATES.CONNECTING) {
        this._emit({ status: BACKEND_STATES.WAKING });
      }
    }, slowThresholdMs);

    this._elapsedTimer = setInterval(() => {
      if (cycleId !== this._cycleId) return;
      this._emit({ elapsedMs: Date.now() - startedAt });
    }, 1000);

    const runLoop = async () => {
      let attempt = 0;

      try {
        while (cycleId === this._cycleId) {
          attempt += 1;
          const elapsedMs = Date.now() - startedAt;
          this._emit({ attempt, elapsedMs, nextRetryInMs: 0 });

          if (!fetchImpl) {
            this._emit({
              status: BACKEND_STATES.TEMPORARILY_UNAVAILABLE,
              lastError: 'Fetch API is not available.',
            });
            return false;
          }

          const controller = new AbortController();
          this._activeAbortController = controller;
          const reqTimeout = setTimeout(() => controller.abort(), timeoutMs);

          let shouldRetry = false;
          let errorMessage = 'Unable to reach the server.';

          try {
            const response = await fetchImpl(healthUrl, {
              method: 'GET',
              headers: { Accept: 'application/json' },
              cache: 'no-store',
              signal: controller.signal,
            });

            clearTimeout(reqTimeout);
            if (this._activeAbortController === controller) {
              this._activeAbortController = null;
            }

            if (cycleId !== this._cycleId) return false;

            if (response.ok) {
              this.markConnected();
              return true;
            }

            if (response.status === 429) {
              const retryAfter = parseRetryAfterSeconds(response.headers?.get?.('Retry-After'), 30);
              this.markRateLimited(retryAfter);
              return false;
            }

            if (isTransientStatus(response.status)) {
              shouldRetry = true;
              errorMessage = `Server returned status ${response.status}.`;
            } else {
              errorMessage = `Unexpected server response (${response.status}).`;
              shouldRetry = false;
            }
          } catch (err) {
            clearTimeout(reqTimeout);
            if (this._activeAbortController === controller) {
              this._activeAbortController = null;
            }
            if (cycleId !== this._cycleId) return false;

            shouldRetry = true;
            errorMessage = err?.name === 'AbortError'
              ? 'Health check timed out while waiting for server.'
              : 'Unable to reach the server.';
          }

          const nowElapsed = Date.now() - startedAt;
          if (!shouldRetry || nowElapsed >= maxWindowMs) {
            this._clearTimers();
            this._emit({
              status: BACKEND_STATES.TEMPORARILY_UNAVAILABLE,
              elapsedMs: nowElapsed,
              nextRetryInMs: 0,
              lastError: errorMessage,
            });
            return false;
          }

          const delayIndex = Math.min(attempt - 1, retryDelaysMs.length - 1);
          const plannedDelay = retryDelaysMs[delayIndex];
          const remainingBudget = maxWindowMs - nowElapsed;
          const waitMs = Math.min(plannedDelay, Math.max(0, remainingBudget));

          if (waitMs <= 0) {
            this._clearTimers();
            this._emit({
              status: BACKEND_STATES.TEMPORARILY_UNAVAILABLE,
              elapsedMs: nowElapsed,
              nextRetryInMs: 0,
              lastError: errorMessage,
            });
            return false;
          }

          this._emit({
            status: BACKEND_STATES.WAKING,
            elapsedMs: nowElapsed,
            nextRetryInMs: waitMs,
            lastError: errorMessage,
          });

          const continued = await this._sleep(waitMs, cycleId);
          if (!continued) return false;
        }
        return false;
      } finally {
        if (cycleId === this._cycleId) {
          this._clearTimers();
          this._inFlightPromise = null;
        }
      }
    };

    const promise = runLoop();
    this._inFlightPromise = promise;
    return promise;
  }

  retryNow(options = {}) {
    return this.ensureBackendReady({ ...options, force: true });
  }

  reset() {
    this._cycleId += 1;
    this._clearTimers();
    this._abortActiveRequest();
    this._inFlightPromise = null;
    this._emit({
      status: BACKEND_STATES.CONNECTING,
      attempt: 0,
      elapsedMs: 0,
      nextRetryInMs: 0,
      retryAfterSeconds: null,
      lastError: null,
    });
  }
}

export const backendStatus = new BackendStatusManager();
export { BackendStatusManager };
