import { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { authService, getSession, clearSession } from '../services/authService';
import { clearAdminToken } from '../services/adminApi';
import { settingsService } from '../services/problemService';
import { backendStatus, BACKEND_STATES } from '../services/backendStatus';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [session, setSession] = useState(undefined); // undefined = "checking"

  // On mount: wait for backend readiness, then verify the stored session
  useEffect(() => {
    let active = true;

    const runVerification = async () => {
      const ready = await backendStatus.ensureBackendReady();
      if (!active) return;

      if (!ready) {
        // Keep stored session intact during temporary unavailability
        if (session === undefined && !getSession()) {
          setSession(null);
        }
        return;
      }

      try {
        const s = await authService.verifySession();
        if (!active) return;
        setSession(s);
        if (s) {
          // Check if timezone_source is 'default' and auto-detect
          settingsService.get().then((st) => {
            if (st.timezoneSource === 'default' && typeof Intl !== 'undefined') {
              const detected = Intl.DateTimeFormat().resolvedOptions().timeZone;
              if (detected) {
                settingsService.detectTimezone(detected).catch(() => {});
              }
            }
          }).catch(() => {});
        }
      } catch (err) {
        if (!active) return;
        // Preserve session on transient backend errors; clear only on explicit auth failure
        if (err?.status === 401 || err?.status === 403) {
          clearSession();
          clearAdminToken();
          setSession(null);
        } else {
          setSession(getSession() || null);
        }
      }
    };

    runVerification();

    const unsubscribeBackend = backendStatus.subscribe((snap) => {
      if (snap.status === BACKEND_STATES.CONNECTED && active && session === undefined) {
        runVerification();
      }
    });

    const handleExpired = () => {
      clearAdminToken();
      setSession(null);
    };

    window.addEventListener('auth:expired', handleExpired);
    return () => {
      active = false;
      unsubscribeBackend();
      window.removeEventListener('auth:expired', handleExpired);
    };
  }, []);

  const login = useCallback(async (credentials) => {
    const s = await authService.login(credentials);
    setSession(s);
    if (s) {
      settingsService.get().then((st) => {
        if (st.timezoneSource === 'default' && typeof Intl !== 'undefined') {
          const detected = Intl.DateTimeFormat().resolvedOptions().timeZone;
          if (detected) {
            settingsService.detectTimezone(detected).catch(() => {});
          }
        }
      }).catch(() => {});
    }
    return s;
  }, []);

  const register = useCallback(async (credentials) => {
    const s = await authService.register(credentials);
    setSession(s);
    if (s) {
      settingsService.get().then((st) => {
        if (st.timezoneSource === 'default' && typeof Intl !== 'undefined') {
          const detected = Intl.DateTimeFormat().resolvedOptions().timeZone;
          if (detected) {
            settingsService.detectTimezone(detected).catch(() => {});
          }
        }
      }).catch(() => {});
    }
    return s;
  }, []);

  const logout = useCallback(async () => {
    try {
      await authService.logout();
    } finally {
      clearAdminToken();
      setSession(null);
    }
  }, []);

  return (
    <AuthContext.Provider value={{ session, login, register, logout, isLoading: session === undefined }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}
