import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Save, LogOut, CheckCircle2, Timer, RotateCcw,
  Lightbulb, FileEdit
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { settingsService } from '../services/problemService';
import { csFundamentalsService } from '../services/csFundamentalsService';
import { LoadingState, ErrorState } from '../components/States';

const TIMEZONE_OPTIONS = [
  'Asia/Kolkata',
  'America/Los_Angeles',
  'America/New_York',
  'Europe/London',
  'UTC',
];

const WIDGET_PREFS_KEY = 'dsa_quick_widget_prefs_v1';

const DEFAULT_WIDGET_PREFS = [
  { id: 'daily-tasks', label: 'Daily Tasks', desc: 'Quick checklist access from the floating widget', icon: CheckCircle2, color: 'text-light-secondary', enabled: true },
  { id: 'focus-timer', label: 'Focus Timer', desc: 'Pomodoro and problem-solving stopwatch', icon: Timer, color: 'text-light-primary', enabled: true },
  { id: 'quick-revision', label: 'Quick Revision', desc: 'Due revision cards and outcome logging', icon: RotateCcw, color: 'text-light-secondary', enabled: true },
  { id: 'daily-tip', label: 'Daily Tip', desc: 'Rotating algorithmic pattern & complexity tip', icon: Lightbulb, color: 'text-light-primary', enabled: true },
  { id: 'quick-scratchpad', label: 'Quick Scratchpad', desc: 'Ephemeral notes for dry runs and edge cases', icon: FileEdit, color: 'text-light-secondary', enabled: true },
];

function loadWidgetPrefs() {
  try {
    const raw = localStorage.getItem(WIDGET_PREFS_KEY);
    if (!raw) return DEFAULT_WIDGET_PREFS.map((w) => ({ id: w.id, enabled: w.enabled }));
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) return parsed;
  } catch {
    // ignore
  }
  return DEFAULT_WIDGET_PREFS.map((w) => ({ id: w.id, enabled: w.enabled }));
}

export default function Settings() {
  const { session, logout } = useAuth();
  const navigate = useNavigate();

  const [settings, setSettings] = useState(null);
  const [csSettings, setCsSettings] = useState({
    cs_daily_checklist_goal: 3,
    cs_learning_timezone: null,
  });
  const [widgetPrefs, setWidgetPrefs] = useState(loadWidgetPrefs);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  const load = () => {
    setLoading(true);
    setError(null);
    Promise.all([
      settingsService.get(),
      csFundamentalsService.getCsSettings().catch(() => null),
    ])
      .then(([s, cs]) => {
        setSettings(s);
        if (cs) {
          setCsSettings({
            cs_daily_checklist_goal: cs.cs_daily_checklist_goal ?? 3,
            cs_learning_timezone: cs.cs_learning_timezone ?? null,
          });
        }
      })
      .catch((e) => setError(e.message || 'Failed to load settings.'))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, []);

  const setNested = (section, field, value) => {
    setSettings((s) => ({
      ...s,
      [section]: { ...s[section], [field]: value },
    }));
  };

  const toggleWidget = (id) => {
    setWidgetPrefs((prev) =>
      prev.map((w) => (w.id === id ? { ...w, enabled: !w.enabled } : w))
    );
  };

  const handleSaveAll = async () => {
    setSaving(true);
    try {
      await Promise.all([
        settingsService.update(settings),
        csFundamentalsService.updateCsSettings({
          cs_daily_checklist_goal: Number(csSettings.cs_daily_checklist_goal),
          cs_learning_timezone: csSettings.cs_learning_timezone || null,
        }).catch(() => null),
      ]);
      try {
        localStorage.setItem(WIDGET_PREFS_KEY, JSON.stringify(widgetPrefs));
      } catch {
        // ignore
      }
      setSaved(true);
      setTimeout(() => setSaved(false), 3000);
    } catch (err) {
      alert(err.message || 'Failed to save settings.');
    } finally {
      setSaving(false);
    }
  };

  const handleResetDefaults = () => {
    setSettings((s) => ({
      ...s,
      revisionIntervals: { stage1: 1, stage2: 3, stage3: 7, stage4: 14, stage5: 30 },
      periodicInterval: 30,
      goals: { dailyProblems: 3, dailyRevisions: 2, weeklyProblems: 15 },
    }));
    setCsSettings((cs) => ({
      ...cs,
      cs_daily_checklist_goal: 3,
      cs_learning_timezone: null,
    }));
    setWidgetPrefs(DEFAULT_WIDGET_PREFS.map((w) => ({ id: w.id, enabled: true })));
    setSaved(false);
  };

  const handleSignOut = async () => {
    await logout();
    navigate('/login', { replace: true });
  };

  if (loading) return <LoadingState message="Loading settings..." />;
  if (error) return <ErrorState message={error} onRetry={load} />;
  if (!settings) return null;

  const username = session?.username || 'user';
  const avatarInitials = username.slice(0, 2).toUpperCase() || '??';

  const intervals = settings.revisionIntervals || { stage1: 1, stage2: 3, stage3: 7, stage4: 14, stage5: 30 };
  const periodic = settings.periodicInterval ?? 30;
  const visibleWidgetCount = widgetPrefs.filter((w) => w.enabled).length;

  const detectedTz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const tzChoices = Array.from(
    new Set([settings.timezone, detectedTz, ...TIMEZONE_OPTIONS].filter(Boolean))
  );

  return (
    <div className="max-w-4xl mx-auto flex flex-col gap-6 pb-20 min-w-0">
      {/* ── Page Header ────────────────────────────────────────────────────── */}
      <header className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-4 border-b border-light-outline-variant">
        <div className="flex flex-col gap-1">
          <span className="text-xs font-semibold uppercase tracking-[0.8px] text-light-primary">
            USER_SETTINGS &amp; ACCOUNT
          </span>
          <h1
            className="text-[28px] lg:text-[34px] font-semibold leading-tight tracking-tight text-light-on-surface"
            style={{ fontFamily: 'var(--font-display)' }}
          >
            Settings
          </h1>
          <p className="text-sm text-light-on-surface-variant">
            Configure your study goals, spaced repetition intervals, CS Fundamentals targets, and quick-widget tools.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {saved && (
            <span className="px-2.5 py-1 rounded-sm bg-light-secondary-container text-light-on-secondary-container text-xs font-semibold uppercase tracking-[0.8px]">
              Saved
            </span>
          )}
          <button
            type="button"
            onClick={handleResetDefaults}
            className="px-4 py-2 rounded-lg border border-light-outline-variant bg-light-surface-container-lowest text-light-on-surface text-sm font-semibold hover:bg-light-surface-container-low transition-colors cursor-pointer"
          >
            Reset Defaults
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={handleSaveAll}
            className="inline-flex items-center gap-1.5 px-5 py-2 rounded-lg bg-light-primary text-light-on-primary text-sm font-semibold hover:bg-light-on-primary-container transition-colors disabled:opacity-60 cursor-pointer"
          >
            <Save size={16} />
            <span>{saving ? 'Saving…' : 'Save Changes'}</span>
          </button>
        </div>
      </header>

      {/* ── 01 · Account Card ──────────────────────────────────────────────── */}
      <section
        aria-labelledby="section-account"
        className="p-6 rounded-xl border border-light-outline-variant bg-light-surface-container-lowest flex flex-col gap-5"
      >
        <div className="flex items-start justify-between gap-4 pb-4 border-b border-light-outline-variant">
          <div className="flex flex-col gap-0.5">
            <span className="text-xs font-semibold uppercase tracking-[0.8px] text-light-on-surface-variant">
              01 · USERS
            </span>
            <h2
              id="section-account"
              className="text-[20px] font-semibold text-light-on-surface"
              style={{ fontFamily: 'var(--font-display)' }}
            >
              Account
            </h2>
          </div>
          <button
            type="button"
            onClick={handleSignOut}
            className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg border border-light-error text-light-error hover:bg-light-error-container text-sm font-semibold transition-colors cursor-pointer"
          >
            <LogOut size={16} />
            <span>Sign Out</span>
          </button>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-4 rounded-lg border border-light-outline-variant bg-light-surface-container-low">
          <div className="flex items-center gap-4">
            <div
              className="w-12 h-12 rounded-lg bg-light-secondary text-light-on-secondary flex items-center justify-center shrink-0 text-[20px] font-semibold"
              style={{ fontFamily: 'var(--font-display)' }}
            >
              {avatarInitials}
            </div>
            <div className="flex flex-col gap-0.5">
              <span className="text-xs font-semibold uppercase tracking-[0.8px] text-light-on-surface-variant">
                USERNAME
              </span>
              <span className="font-mono text-[13px] text-light-on-surface">
                {username}
              </span>
            </div>
          </div>
          <span className="px-2.5 py-0.5 rounded-sm bg-light-secondary-container text-light-on-secondary-container text-xs font-semibold uppercase tracking-[0.8px] self-start sm:self-center">
            Avatar Initials: {avatarInitials}
          </span>
        </div>
      </section>

      {/* ── 02 · Study Goals & Timezone Card ───────────────────────────────── */}
      <section
        aria-labelledby="section-goals"
        className="p-6 rounded-xl border border-light-outline-variant bg-light-surface-container-lowest flex flex-col gap-5"
      >
        <div className="flex flex-col gap-0.5 pb-4 border-b border-light-outline-variant">
          <span className="text-xs font-semibold uppercase tracking-[0.8px] text-light-on-surface-variant">
            02 · USER_SETTINGS
          </span>
          <h2
            id="section-goals"
            className="text-[20px] font-semibold text-light-on-surface"
            style={{ fontFamily: 'var(--font-display)' }}
          >
            Study Goals &amp; Timezone
          </h2>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="flex flex-col gap-1">
            <label htmlFor="daily-problem-goal" className="text-xs font-semibold uppercase tracking-[0.8px] text-light-on-surface-variant">
              daily_problem_goal
            </label>
            <input
              id="daily-problem-goal"
              type="number"
              min="1"
              max="50"
              value={settings.goals.dailyProblems}
              onChange={(e) => setNested('goals', 'dailyProblems', Math.max(1, Number(e.target.value)))}
              className="w-full px-3 py-2 rounded-lg border border-light-outline-variant bg-light-surface-container-low font-mono text-[13px] text-light-on-surface tabular-nums focus:border-light-secondary focus:outline-none"
            />
            <span className="text-xs text-light-on-surface-variant">Default: 3 / day</span>
          </div>

          <div className="flex flex-col gap-1">
            <label htmlFor="weekly-problem-goal" className="text-xs font-semibold uppercase tracking-[0.8px] text-light-on-surface-variant">
              weekly_problem_goal
            </label>
            <input
              id="weekly-problem-goal"
              type="number"
              min="1"
              max="200"
              value={settings.goals.weeklyProblems}
              onChange={(e) => setNested('goals', 'weeklyProblems', Math.max(1, Number(e.target.value)))}
              className="w-full px-3 py-2 rounded-lg border border-light-outline-variant bg-light-surface-container-low font-mono text-[13px] text-light-on-surface tabular-nums focus:border-light-secondary focus:outline-none"
            />
            <span className="text-xs text-light-on-surface-variant">Default: 15 / week</span>
          </div>

          <div className="flex flex-col gap-1">
            <label htmlFor="daily-revision-goal" className="text-xs font-semibold uppercase tracking-[0.8px] text-light-on-surface-variant">
              daily_revision_goal
            </label>
            <input
              id="daily-revision-goal"
              type="number"
              min="1"
              max="50"
              value={settings.goals.dailyRevisions ?? 2}
              onChange={(e) => setNested('goals', 'dailyRevisions', Math.max(1, Number(e.target.value)))}
              className="w-full px-3 py-2 rounded-lg border border-light-outline-variant bg-light-surface-container-low font-mono text-[13px] text-light-on-surface tabular-nums focus:border-light-secondary focus:outline-none"
            />
            <span className="text-xs text-light-on-surface-variant">Default: 2 / day</span>
          </div>

          <div className="flex flex-col gap-1">
            <label htmlFor="main-timezone" className="text-xs font-semibold uppercase tracking-[0.8px] text-light-on-surface-variant">
              timezone (IANA)
            </label>
            <select
              id="main-timezone"
              value={settings.timezone || 'UTC'}
              onChange={(e) => setSettings((s) => ({ ...s, timezone: e.target.value }))}
              className="w-full px-3 py-2 rounded-lg border border-light-outline-variant bg-light-surface-container-low font-mono text-[13px] text-light-on-surface focus:border-light-secondary focus:outline-none cursor-pointer"
            >
              {tzChoices.map((tz) => (
                <option key={tz} value={tz}>{tz}</option>
              ))}
            </select>
            <span className="text-xs text-light-on-surface-variant">Used for streaks &amp; due dates</span>
          </div>
        </div>
      </section>

      {/* ── 03 · Spaced Repetition Intervals Card ──────────────────────────── */}
      <section
        aria-labelledby="section-intervals"
        className="p-6 rounded-xl border border-light-outline-variant bg-light-surface-container-lowest flex flex-col gap-5"
      >
        <div className="flex flex-col gap-0.5 pb-4 border-b border-light-outline-variant">
          <span className="text-xs font-semibold uppercase tracking-[0.8px] text-light-on-surface-variant">
            03 · SPACED REPETITION SCHEDULE
          </span>
          <h2
            id="section-intervals"
            className="text-[20px] font-semibold text-light-on-surface"
            style={{ fontFamily: 'var(--font-display)' }}
          >
            Spaced Repetition Intervals (days)
          </h2>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
          {[1, 2, 3, 4, 5].map((stageNum) => {
            const key = `stage${stageNum}`;
            return (
              <div key={key} className="flex flex-col gap-1">
                <label htmlFor={`interval-${stageNum}`} className="text-xs font-semibold uppercase tracking-[0.8px] text-light-on-surface-variant">
                  interval_stage_{stageNum}
                </label>
                <input
                  id={`interval-${stageNum}`}
                  type="number"
                  min="1"
                  max="365"
                  value={intervals[key]}
                  onChange={(e) => setNested('revisionIntervals', key, Math.max(1, Number(e.target.value)))}
                  className="w-full px-3 py-2 rounded-lg border border-light-outline-variant bg-light-surface-container-low font-mono text-[13px] text-light-on-surface tabular-nums focus:border-light-secondary focus:outline-none"
                />
              </div>
            );
          })}

          <div className="flex flex-col gap-1">
            <label htmlFor="interval-periodic" className="text-xs font-semibold uppercase tracking-[0.8px] text-light-on-surface-variant">
              periodic_interval
            </label>
            <input
              id="interval-periodic"
              type="number"
              min="1"
              max="365"
              value={periodic}
              onChange={(e) => setSettings((s) => ({ ...s, periodicInterval: Math.max(1, Number(e.target.value)) }))}
              className="w-full px-3 py-2 rounded-lg border border-light-outline-variant bg-light-surface-container-low font-mono text-[13px] text-light-on-surface tabular-nums focus:border-light-secondary focus:outline-none"
            />
          </div>
        </div>

        <div className="p-4 rounded-lg border border-light-outline-variant bg-light-surface-container-low flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold uppercase tracking-[0.8px] text-light-secondary">
            CADENCE PREVIEW
          </span>
          <span className="font-mono text-[13px] text-light-on-surface tabular-nums">
            {intervals.stage1}d → {intervals.stage2}d → {intervals.stage3}d → {intervals.stage4}d → {intervals.stage5}d → repeat every {periodic}d
          </span>
        </div>
      </section>

      {/* ── 04 · CS Fundamentals Preferences Card ──────────────────────────── */}
      <section
        aria-labelledby="section-cs-prefs"
        className="p-6 rounded-xl border border-light-outline-variant bg-light-surface-container-lowest flex flex-col gap-5"
      >
        <div className="flex flex-col gap-0.5 pb-4 border-b border-light-outline-variant">
          <span className="text-xs font-semibold uppercase tracking-[0.8px] text-light-on-surface-variant">
            04 · CS FUNDAMENTALS
          </span>
          <h2
            id="section-cs-prefs"
            className="text-[20px] font-semibold text-light-on-surface"
            style={{ fontFamily: 'var(--font-display)' }}
          >
            CS Fundamentals Preferences
          </h2>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="flex flex-col gap-1">
            <label htmlFor="cs-checklist-goal" className="text-xs font-semibold uppercase tracking-[0.8px] text-light-on-surface-variant">
              cs_daily_checklist_goal
            </label>
            <input
              id="cs-checklist-goal"
              type="number"
              min="1"
              max="50"
              value={csSettings.cs_daily_checklist_goal}
              onChange={(e) =>
                setCsSettings((s) => ({
                  ...s,
                  cs_daily_checklist_goal: Math.max(1, Math.min(50, Number(e.target.value))),
                }))
              }
              className="w-full px-3 py-2 rounded-lg border border-light-outline-variant bg-light-surface-container-low font-mono text-[13px] text-light-on-surface tabular-nums focus:border-light-secondary focus:outline-none"
            />
            <span className="text-xs text-light-on-surface-variant">Default: 3 checklist items per day</span>
          </div>

          <div className="flex flex-col gap-1">
            <label htmlFor="cs-timezone" className="text-xs font-semibold uppercase tracking-[0.8px] text-light-on-surface-variant">
              cs_learning_timezone
            </label>
            <select
              id="cs-timezone"
              value={csSettings.cs_learning_timezone || ''}
              onChange={(e) =>
                setCsSettings((s) => ({ ...s, cs_learning_timezone: e.target.value || null }))
              }
              className="w-full px-3 py-2 rounded-lg border border-light-outline-variant bg-light-surface-container-low font-mono text-[13px] text-light-on-surface focus:border-light-secondary focus:outline-none cursor-pointer"
            >
              <option value="">Inherit main timezone ({settings.timezone || 'UTC'})</option>
              {tzChoices.map((tz) => (
                <option key={tz} value={tz}>{tz}</option>
              ))}
            </select>
            <span className="text-xs text-light-on-surface-variant">Optional override for CS study streaks</span>
          </div>
        </div>
      </section>

      {/* ── 05 · Widget Preferences Card ───────────────────────────────────── */}
      <section
        aria-labelledby="section-widgets"
        className="p-6 rounded-xl border border-light-outline-variant bg-light-surface-container-lowest flex flex-col gap-4"
      >
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 pb-4 border-b border-light-outline-variant">
          <div className="flex flex-col gap-0.5">
            <span className="text-xs font-semibold uppercase tracking-[0.8px] text-light-on-surface-variant">
              05 · FLOATING QUICK WIDGET
            </span>
            <h2
              id="section-widgets"
              className="text-[20px] font-semibold text-light-on-surface"
              style={{ fontFamily: 'var(--font-display)' }}
            >
              Widget Preferences
            </h2>
          </div>
          <span className="px-2.5 py-0.5 rounded-sm bg-light-secondary-container text-light-on-secondary-container font-mono text-[13px] tabular-nums self-start sm:self-center">
            {visibleWidgetCount} / {DEFAULT_WIDGET_PREFS.length} visible
          </span>
        </div>

        <div className="flex flex-col divide-y divide-light-outline-variant">
          {DEFAULT_WIDGET_PREFS.map((w) => {
            const Icon = w.icon;
            const pref = widgetPrefs.find((p) => p.id === w.id);
            const checked = pref ? pref.enabled : true;

            return (
              <label
                key={w.id}
                className="py-4 first:pt-1 last:pb-1 flex items-center justify-between gap-4 cursor-pointer"
              >
                <div className="flex items-center gap-3.5">
                  <Icon size={20} className={`${w.color} shrink-0`} />
                  <div className="flex flex-col">
                    <span className="text-sm font-semibold text-light-on-surface">{w.label}</span>
                    <span className="text-xs text-light-on-surface-variant">{w.desc}</span>
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() => toggleWidget(w.id)}
                  className="w-5 h-5 rounded-xs accent-light-secondary border-light-outline cursor-pointer shrink-0"
                />
              </label>
            );
          })}
        </div>
      </section>
    </div>
  );
}
