import assert from 'assert';
import http from 'http';
import { BackendStatusManager, BACKEND_STATES } from '../src/services/backendStatus.js';
import { apiClient, ApiError } from '../src/services/apiClient.js';

// ── 1. Backend /api/health, CORS, and Auth HTTP Verification ───────────────────
async function runBackendHttpTests() {
  process.env.NODE_ENV = 'test';
  process.env.CLIENT_URL = 'https://dsa-vault-liart.vercel.app';

  const { default: app } = await import('./server.js');
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}/api`;

  try {
    // 1.1 GET /api/health
    const healthRes = await fetch(`${baseUrl}/health`);
    assert.strictEqual(healthRes.status, 200, 'GET /api/health should return 200');
    assert.strictEqual(healthRes.headers.get('cache-control'), 'no-store');
    const healthJson = await healthRes.json();
    assert.strictEqual(healthJson.status, 'ok');
    assert.strictEqual(healthJson.service, 'dsa-vault-api');
    assert.ok(typeof healthJson.timestamp === 'string' && !Number.isNaN(Date.parse(healthJson.timestamp)));
    assert.strictEqual(healthJson.env, undefined, 'Must not expose env');
    assert.strictEqual(healthJson.uptime, undefined, 'Must not expose uptime');
    console.log('  ✅ GET /api/health returns 200 { status: "ok", service: "dsa-vault-api", timestamp }');

    // 1.2 OPTIONS preflight for allowed Vercel origin
    const preflightOk = await fetch(`${baseUrl}/auth/me`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://dsa-vault-liart.vercel.app',
        'Access-Control-Request-Method': 'GET',
      },
    });
    assert.strictEqual(preflightOk.status, 204);
    assert.strictEqual(
      preflightOk.headers.get('access-control-allow-origin'),
      'https://dsa-vault-liart.vercel.app'
    );
    console.log('  ✅ OPTIONS /api/auth/me returns 204 with Access-Control-Allow-Origin for Vercel origin');

    // 1.3 OPTIONS preflight for disallowed origin
    const preflightBad = await fetch(`${baseUrl}/auth/me`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://evil.example.com',
        'Access-Control-Request-Method': 'GET',
      },
    });
    assert.strictEqual(preflightBad.headers.get('access-control-allow-origin'), null);
    console.log('  ✅ OPTIONS /api/auth/me omits Access-Control-Allow-Origin for disallowed origin');

    // 1.4 Invalid password returns 401 immediately
    const badLogin = await fetch(`${baseUrl}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'demo', password: 'wrongpassword123' }),
    });
    assert.strictEqual(badLogin.status, 401);
    console.log('  ✅ POST /api/auth/login with invalid password returns 401');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

// ── 2. BackendStatusManager Unit Tests ─────────────────────────────────────────
async function runBackendStatusTests() {
  // 2.1 Backend already running -> immediate CONNECTED
  {
    const mgr = new BackendStatusManager();
    let calls = 0;
    const ok = await mgr.ensureBackendReady({
      baseUrl: 'https://api.example.test/api',
      fetchImpl: async () => {
        calls += 1;
        return new Response(JSON.stringify({ status: 'ok' }), { status: 200 });
      },
    });
    assert.strictEqual(ok, true);
    assert.strictEqual(calls, 1);
    assert.strictEqual(mgr.getSnapshot().status, BACKEND_STATES.CONNECTED);
    console.log('  ✅ Backend already running -> immediate CONNECTED');
  }

  // 2.2 Backend sleeping (503 twice, then 200) -> WAKING then CONNECTED
  {
    const mgr = new BackendStatusManager();
    const states = [];
    mgr.subscribe((s) => states.push(s.status));
    let calls = 0;
    const ok = await mgr.ensureBackendReady({
      baseUrl: 'https://api.example.test/api',
      retryDelaysMs: [10, 10, 10],
      maxWindowMs: 2000,
      slowThresholdMs: 5,
      fetchImpl: async () => {
        calls += 1;
        if (calls < 3) {
          return new Response('Service Unavailable', { status: 503 });
        }
        return new Response(JSON.stringify({ status: 'ok' }), { status: 200 });
      },
    });
    assert.strictEqual(ok, true);
    assert.strictEqual(calls, 3);
    assert.ok(states.includes(BACKEND_STATES.WAKING));
    assert.strictEqual(mgr.getSnapshot().status, BACKEND_STATES.CONNECTED);
    console.log('  ✅ Backend sleeping (503 -> 503 -> 200) -> WAKING then CONNECTED');
  }

  // 2.3 Backend returns 429 with Retry-After -> RATE_LIMITED, stops retrying
  {
    const mgr = new BackendStatusManager();
    let calls = 0;
    const ok = await mgr.ensureBackendReady({
      baseUrl: 'https://api.example.test/api',
      retryDelaysMs: [10, 10],
      fetchImpl: async () => {
        calls += 1;
        return new Response('Too Many Requests', {
          status: 429,
          headers: { 'Retry-After': '45' },
        });
      },
    });
    assert.strictEqual(ok, false);
    assert.strictEqual(calls, 1, 'Must stop immediately on 429');
    assert.strictEqual(mgr.getSnapshot().status, BACKEND_STATES.RATE_LIMITED);
    assert.strictEqual(mgr.getSnapshot().retryAfterSeconds, 45);
    console.log('  ✅ Backend 429 -> RATE_LIMITED with Retry-After=45 and no retry storm');
  }

  // 2.4 Backend permanently unavailable -> TEMPORARILY_UNAVAILABLE after maxWindowMs
  {
    const mgr = new BackendStatusManager();
    let calls = 0;
    const ok = await mgr.ensureBackendReady({
      baseUrl: 'https://api.example.test/api',
      retryDelaysMs: [15, 15],
      maxWindowMs: 40,
      fetchImpl: async () => {
        calls += 1;
        throw new TypeError('Failed to fetch');
      },
    });
    assert.strictEqual(ok, false);
    assert.ok(calls >= 2);
    assert.strictEqual(mgr.getSnapshot().status, BACKEND_STATES.TEMPORARILY_UNAVAILABLE);
    console.log('  ✅ Backend permanently unavailable -> stops at TEMPORARILY_UNAVAILABLE');
  }

  // 2.5 Multiple concurrent callers -> single-flight
  {
    const mgr = new BackendStatusManager();
    let calls = 0;
    const fetchImpl = async () => {
      calls += 1;
      await new Promise((r) => setTimeout(r, 25));
      return new Response(JSON.stringify({ status: 'ok' }), { status: 200 });
    };
    const [a, b, c] = await Promise.all([
      mgr.ensureBackendReady({ baseUrl: 'https://api.example.test/api', fetchImpl }),
      mgr.ensureBackendReady({ baseUrl: 'https://api.example.test/api', fetchImpl }),
      mgr.ensureBackendReady({ baseUrl: 'https://api.example.test/api', fetchImpl }),
    ]);
    assert.deepStrictEqual([a, b, c], [true, true, true]);
    assert.strictEqual(calls, 1, 'Concurrent callers must share one health-check loop');
    console.log('  ✅ Concurrent callers share single health-check loop');
  }
}

// ── 3. apiClient Retry & Timeout Unit Tests ────────────────────────────────────
async function runApiClientTests() {
  // 3.1 GET retries on 503 then succeeds
  {
    let calls = 0;
    const data = await apiClient('/problems', {
      baseUrl: 'https://api.example.test/api',
      fetchImpl: async () => {
        calls += 1;
        if (calls === 1) return new Response('Unavailable', { status: 503 });
        return new Response(JSON.stringify({ items: [1] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      },
    });
    assert.strictEqual(calls, 2);
    assert.deepStrictEqual(data, { items: [1] });
    console.log('  ✅ apiClient GET retries 503 and recovers');
  }

  // 3.2 GET on 429 does NOT retry and preserves retryAfter
  {
    let calls = 0;
    let caught = null;
    try {
      await apiClient('/problems', {
        baseUrl: 'https://api.example.test/api',
        fetchImpl: async () => {
          calls += 1;
          return new Response('Too Many Requests', {
            status: 429,
            headers: { 'Retry-After': '60' },
          });
        },
      });
    } catch (err) {
      caught = err;
    }
    assert.strictEqual(calls, 1);
    assert.ok(caught instanceof ApiError);
    assert.strictEqual(caught.status, 429);
    assert.strictEqual(caught.retryAfter, 60);
    console.log('  ✅ apiClient does not retry 429 and exposes retryAfter=60');
  }

  // 3.3 POST /auth/login never retries on 401 or 503
  {
    for (const status of [401, 503]) {
      let calls = 0;
      let caught = null;
      try {
        await apiClient('/auth/login', {
          method: 'POST',
          baseUrl: 'https://api.example.test/api',
          body: JSON.stringify({ username: 'demo', password: 'bad' }),
          fetchImpl: async () => {
            calls += 1;
            return new Response(JSON.stringify({ error: 'ERR' }), {
              status,
              headers: { 'content-type': 'application/json' },
            });
          },
        });
      } catch (err) {
        caught = err;
      }
      assert.strictEqual(calls, 1, `POST /auth/login must not retry on ${status}`);
      assert.strictEqual(caught.status, status);
    }
    console.log('  ✅ apiClient POST /auth/login does not retry on 401 or 503');
  }

  // 3.4 Request timeout aborts with 408
  {
    let caught = null;
    try {
      await apiClient('/auth/login', {
        method: 'POST',
        timeoutMs: 30,
        baseUrl: 'https://api.example.test/api',
        fetchImpl: (_url, init) =>
          new Promise((_resolve, reject) => {
            init.signal.addEventListener('abort', () => {
              const err = new Error('Aborted');
              err.name = 'AbortError';
              reject(err);
            });
          }),
      });
    } catch (err) {
      caught = err;
    }
    assert.ok(caught instanceof ApiError);
    assert.strictEqual(caught.status, 408);
    assert.strictEqual(caught.isTimeout, true);
    console.log('  ✅ apiClient enforces request timeout (408)');
  }
}

async function main() {
  console.log('🧪 Running Cold-Start & API Resilience Verification Suite...\n');
  await runBackendHttpTests();
  await runBackendStatusTests();
  await runApiClientTests();
  console.log('\n🎉 All cold-start, CORS, timeout, and retry tests passed!');
}

main().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
