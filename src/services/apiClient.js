/**
 * Centralized API client for DSA Vault frontend.
 * - Handles base URL configuration from VITE_API_URL or relative /api
 * - Automatically injects JWT Bearer token from sessionStorage
 * - Applies sensible per-request timeouts (default 15s)
 * - Retries only safe, idempotent requests on transient failures (network, 502/503/504)
 * - Respects HTTP 429 Retry-After without hammering the server
 * - Handles token expiration / 401 unauthorized errors gracefully
 */

import { backendStatus, parseRetryAfterSeconds } from './backendStatus.js';

function getDefaultBaseUrl() {
  try {
    return (typeof import.meta !== 'undefined' && import.meta.env && import.meta.env.VITE_API_URL) || '/api';
  } catch {
    return '/api';
  }
}

export const DEFAULT_REQUEST_TIMEOUT_MS = 15000;
const IDEMPOTENT_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const TRANSIENT_RETRY_STATUSES = new Set([502, 503, 504]);
const RETRY_BACKOFF_MS = [1000, 2500];

export class ApiError extends Error {
  constructor(message, status, data = null, extra = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.data = data;
    if (extra.retryAfter !== undefined) this.retryAfter = extra.retryAfter;
    if (extra.isTimeout !== undefined) this.isTimeout = extra.isTimeout;
    if (extra.isAborted !== undefined) this.isAborted = extra.isAborted;
  }
}

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new ApiError('Request was cancelled.', 0, null, { isAborted: true }));
      return;
    }
    const timer = setTimeout(() => {
      if (signal) signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new ApiError('Request was cancelled.', 0, null, { isAborted: true }));
    };
    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }
  });
}

async function fetchWithTimeout(fetchImpl, url, fetchOptions, timeoutMs, externalSignal) {
  const controller = new AbortController();
  let timedOut = false;

  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      throw new ApiError('Request was cancelled.', 0, null, { isAborted: true });
    }
    externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  }

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  try {
    return await fetchImpl(url, { ...fetchOptions, signal: controller.signal });
  } catch (err) {
    if (externalSignal?.aborted) {
      throw new ApiError('Request was cancelled.', 0, null, { isAborted: true });
    }
    if (timedOut || err?.name === 'AbortError') {
      throw new ApiError(
        'Request timed out. The server may be starting up or temporarily busy.',
        408,
        null,
        { isTimeout: true }
      );
    }
    throw new ApiError(
      'Unable to connect to the server. Please check your network connection.',
      0
    );
  } finally {
    clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}

/**
 * Low-level request wrapper with timeout and controlled transient retries.
 */
export async function apiClient(endpoint, options = {}) {
  const {
    timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS,
    retry,
    maxRetries,
    fetchImpl = (typeof fetch !== 'undefined' ? fetch : null),
    baseUrl = getDefaultBaseUrl(),
    signal: externalSignal,
    ...fetchOptions
  } = options;

  if (!fetchImpl) {
    throw new ApiError('Fetch API is not available.', 0);
  }

  const method = (fetchOptions.method || 'GET').toUpperCase();
  const isSafeToRetry = typeof retry === 'boolean' ? retry : IDEMPOTENT_METHODS.has(method);
  const allowedRetries = isSafeToRetry ? (typeof maxRetries === 'number' ? maxRetries : RETRY_BACKOFF_MS.length) : 0;

  const url = `${baseUrl.replace(/\/+$/, '')}${endpoint.startsWith('/') ? endpoint : `/${endpoint}`}`;

  // Retrieve stored session token
  let token = null;
  try {
    if (typeof sessionStorage !== 'undefined') {
      const rawSession = sessionStorage.getItem('dsa_vault_session');
      if (rawSession) {
        const parsed = JSON.parse(rawSession);
        token = parsed.token;
      }
    }
  } catch {
    // Ignore storage parse errors
  }

  const headers = {
    'Content-Type': 'application/json',
    ...(fetchOptions.headers || {}),
  };

  if (!headers['Authorization'] && token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  const config = {
    ...fetchOptions,
    method,
    headers,
  };

  let attempt = 0;

  while (true) {
    let response;
    try {
      response = await fetchWithTimeout(fetchImpl, url, config, timeoutMs, externalSignal);
    } catch (err) {
      if (err.isAborted) {
        throw err;
      }
      if (attempt < allowedRetries && (err.status === 0 || err.isTimeout)) {
        const delayMs = RETRY_BACKOFF_MS[Math.min(attempt, RETRY_BACKOFF_MS.length - 1)];
        attempt += 1;
        await sleep(delayMs, externalSignal);
        continue;
      }
      throw err;
    }

    let data = null;
    const contentType = response.headers?.get?.('content-type');
    if (contentType && contentType.includes('application/json')) {
      try {
        data = await response.json();
      } catch {
        data = null;
      }
    } else {
      try {
        data = await response.text();
      } catch {
        data = null;
      }
    }

    if (response.ok) {
      backendStatus.markConnected();
      return data;
    }

    // Handle 429 Too Many Requests: never auto-retry in a loop, respect Retry-After
    if (response.status === 429) {
      const retryAfter = parseRetryAfterSeconds(response.headers?.get?.('Retry-After'), 30);
      const message =
        (data && typeof data === 'object' && (data.message || data.error)) ||
        'Too many requests. Please wait before trying again.';
      // Only switch global backend gate to RATE_LIMITED for edge/non-login throttling
      if (!endpoint.startsWith('/auth/login')) {
        backendStatus.markRateLimited(retryAfter, message);
      }
      throw new ApiError(message, 429, data, { retryAfter });
    }

    // Retry transient 502/503/504 only for safe/idempotent requests
    if (TRANSIENT_RETRY_STATUSES.has(response.status) && attempt < allowedRetries) {
      const delayMs = RETRY_BACKOFF_MS[Math.min(attempt, RETRY_BACKOFF_MS.length - 1)];
      attempt += 1;
      await sleep(delayMs, externalSignal);
      continue;
    }

    // If token expired or unauthorized on private endpoint, clear session and dispatch auth event
    if (response.status === 401 && !endpoint.startsWith('/auth/login') && !endpoint.startsWith('/auth/register')) {
      try {
        if (typeof sessionStorage !== 'undefined') {
          sessionStorage.removeItem('dsa_vault_session');
        }
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('auth:expired'));
        }
      } catch {
        // Ignore storage/window errors
      }
    }

    const message =
      (data && typeof data === 'object' && (data.message || data.error)) ||
      `Request failed with status ${response.status}`;
    throw new ApiError(message, response.status, data);
  }
}

export default apiClient;
