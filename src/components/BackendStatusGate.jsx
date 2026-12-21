import { useEffect, useState } from 'react';
import { BookMarked, RefreshCw, AlertTriangle, Clock } from 'lucide-react';
import { backendStatus, BACKEND_STATES } from '../services/backendStatus';

export function BackendStatusGate({ children }) {
  const [snapshot, setSnapshot] = useState(() => backendStatus.getSnapshot());
  const [countdown, setCountdown] = useState(0);

  useEffect(() => {
    const unsubscribe = backendStatus.subscribe(setSnapshot);
    backendStatus.ensureBackendReady();
    return () => {
      unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (snapshot.status !== BACKEND_STATES.RATE_LIMITED) {
      setCountdown(0);
      return;
    }

    const initial = snapshot.retryAfterSeconds || 30;
    setCountdown(initial);

    const timer = setInterval(() => {
      setCountdown((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);

    return () => clearInterval(timer);
  }, [snapshot.status, snapshot.retryAfterSeconds]);

  if (snapshot.status === BACKEND_STATES.CONNECTED) {
    return children;
  }

  const elapsedSeconds = Math.floor((snapshot.elapsedMs || 0) / 1000);
  const nextRetrySeconds = snapshot.nextRetryInMs ? Math.ceil(snapshot.nextRetryInMs / 1000) : 0;

  return (
    <div className="min-h-screen bg-gray-50 flex items-center justify-center p-4">
      <div className="w-full max-w-sm">
        <div className="flex flex-col items-center mb-6">
          <div className="w-12 h-12 bg-indigo-600 rounded-xl flex items-center justify-center mb-3 shadow-sm">
            <BookMarked size={22} className="text-white" />
          </div>
          <h1 className="text-xl font-bold text-gray-900">DSA Vault</h1>
        </div>

        <div className="bg-white border border-gray-200 rounded-2xl shadow-sm p-7 text-center">
          {(snapshot.status === BACKEND_STATES.CONNECTING || snapshot.status === BACKEND_STATES.WAKING) && (
            <>
              <div className="flex justify-center mb-4">
                <div className="w-10 h-10 rounded-full border-3 border-indigo-100 border-t-indigo-600 animate-spin" />
              </div>

              <h2 className="text-base font-semibold text-gray-900">
                {snapshot.status === BACKEND_STATES.CONNECTING
                  ? 'Connecting to DSA Vault...'
                  : 'Connecting to DSA Vault'}
              </h2>

              <p className="text-sm text-gray-500 mt-1.5">
                {snapshot.status === BACKEND_STATES.CONNECTING
                  ? 'Checking server availability.'
                  : 'Server is starting up. This may take up to a minute.'}
              </p>

              {snapshot.status === BACKEND_STATES.WAKING && (
                <div className="mt-4 pt-4 border-t border-gray-100 space-y-2">
                  <div className="flex items-center justify-between text-xs text-gray-500">
                    <span>Attempt {Math.max(1, snapshot.attempt)}</span>
                    <span>{elapsedSeconds}s elapsed</span>
                  </div>
                  {nextRetrySeconds > 0 && (
                    <p className="text-xs text-indigo-600 font-medium">
                      Retrying in {nextRetrySeconds}s...
                    </p>
                  )}
                  <button
                    type="button"
                    onClick={() => backendStatus.retryNow()}
                    className="mt-2 inline-flex items-center gap-1.5 text-xs font-medium text-indigo-600 hover:text-indigo-700 cursor-pointer"
                  >
                    <RefreshCw size={13} />
                    Retry now
                  </button>
                </div>
              )}
            </>
          )}

          {snapshot.status === BACKEND_STATES.TEMPORARILY_UNAVAILABLE && (
            <>
              <div className="flex justify-center mb-4">
                <div className="w-10 h-10 rounded-full bg-amber-50 border border-amber-200 flex items-center justify-center">
                  <AlertTriangle size={20} className="text-amber-600" />
                </div>
              </div>

              <h2 className="text-base font-semibold text-gray-900">
                Unable to reach the server.
              </h2>

              <p className="text-sm text-gray-500 mt-1.5">
                The server did not respond in time. It may still be starting up or experiencing a temporary outage.
              </p>

              <button
                type="button"
                onClick={() => backendStatus.retryNow()}
                className="mt-5 w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-medium rounded-lg transition-colors cursor-pointer"
              >
                <RefreshCw size={15} />
                Retry Connection
              </button>
            </>
          )}

          {snapshot.status === BACKEND_STATES.RATE_LIMITED && (
            <>
              <div className="flex justify-center mb-4">
                <div className="w-10 h-10 rounded-full bg-amber-50 border border-amber-200 flex items-center justify-center">
                  <Clock size={20} className="text-amber-600" />
                </div>
              </div>

              <h2 className="text-base font-semibold text-gray-900">
                Too many requests. Please wait before trying again.
              </h2>

              <p className="text-sm text-gray-500 mt-1.5">
                {countdown > 0
                  ? `Please wait ${countdown}s before retrying.`
                  : 'You can try connecting again now.'}
              </p>

              <button
                type="button"
                disabled={countdown > 0}
                onClick={() => backendStatus.retryNow()}
                className="mt-5 w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-indigo-600 hover:bg-indigo-700 disabled:bg-gray-200 disabled:text-gray-500 text-white text-sm font-medium rounded-lg transition-colors cursor-pointer disabled:cursor-not-allowed"
              >
                <RefreshCw size={15} />
                {countdown > 0 ? `Retry in ${countdown}s` : 'Retry Connection'}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

export default BackendStatusGate;
