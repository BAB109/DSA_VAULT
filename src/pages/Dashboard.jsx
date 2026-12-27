import { useState, useEffect } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import {
  CheckCircle2, RotateCcw, Flame, BadgeCheck,
  Plus, ArrowRight, BookOpen
} from 'lucide-react';
import { format, differenceInCalendarDays, parseISO } from 'date-fns';
import { useAuth } from '../context/AuthContext';
import { problemService } from '../services/problemService';
import { LoadingState, ErrorState, EmptyState } from '../components/States';
import ActivityCalendar from '../components/ActivityCalendar';

export default function Dashboard() {
  const { session } = useAuth();
  const navigate = useNavigate();

  const [data, setData] = useState(null);
  const [recentProblems, setRecentProblems] = useState([]);
  const [dueQueue, setDueQueue] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const [analyticsRes, recentRes, allProblemsRes] = await Promise.all([
        problemService.getAnalytics(),
        problemService.getAll({ limit: 5, sort: 'newest' }),
        problemService.getAll({ limit: 100, sort: 'oldest' }),
      ]);

      setData(analyticsRes);

      const recentList = Array.isArray(recentRes) ? recentRes : (recentRes?.data || []);
      setRecentProblems(recentList.slice(0, 5));

      const allList = Array.isArray(allProblemsRes) ? allProblemsRes : (allProblemsRes?.data || []);
      const todayStr = format(new Date(), 'yyyy-MM-dd');
      const due = allList
        .filter((p) => {
          const nextRev = p.assessment?.nextRevisionDate;
          return nextRev && nextRev <= todayStr;
        })
        .sort((a, b) => a.assessment.nextRevisionDate.localeCompare(b.assessment.nextRevisionDate));
      setDueQueue(due);
    } catch (e) {
      setError(e.message || 'Failed to load dashboard data.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  if (loading) return <LoadingState message="Loading your journal..." />;
  if (error) return <ErrorState message={error} onRetry={load} />;

  const metrics = data?.metrics || {
    totalProblems: 0,
    problemsSolvedToday: 0,
    revisionsCompletedToday: 0,
    solvedThisWeek: 0,
    currentStreak: 0,
    problemsDueForRevision: 0,
    overdueCount: 0,
    averageConfidence: 0,
    dailyProblemGoal: 3,
    weeklyGoal: 15,
    dailyRevisionGoal: 2,
  };

  const longestStreak = data?.calendar?.longestStreak ?? 0;
  const todayStr = format(new Date(), 'yyyy-MM-dd');
  const hour = new Date().getHours();
  const greeting = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';

  return (
    <div className="max-w-6xl mx-auto flex flex-col gap-8 pb-20 min-w-0">
      {/* ── Top Greeting Header ─────────────────────────────────────────────── */}
      <header className="flex flex-col gap-4 pb-6 border-b border-light-outline-variant">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-6">
          <div className="flex flex-col gap-1">
            <span className="text-xs font-semibold uppercase tracking-[0.8px] text-light-secondary">
              {format(new Date(), 'EEEE, MMM d').toUpperCase()} · DAILY JOURNAL
            </span>
            <h1
              className="text-[28px] lg:text-[34px] font-semibold leading-tight tracking-tight text-light-on-surface"
              style={{ fontFamily: 'var(--font-display)' }}
            >
              {greeting}{session?.username ? `, ${session.username}` : ''}
            </h1>
          </div>

          <button
            type="button"
            onClick={() => navigate('/add')}
            className="shrink-0 inline-flex items-center justify-center gap-2 px-6 py-2 min-h-12 rounded-lg bg-light-primary text-light-on-primary text-sm font-semibold transition-colors hover:bg-light-on-primary-container focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-light-secondary cursor-pointer"
          >
            <Plus size={18} />
            <span>Add Problem</span>
          </button>
        </div>

        {/* Daily & Weekly Goal Progress */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="px-4 py-2.5 rounded-lg bg-light-surface-container-lowest border border-light-outline-variant flex items-center justify-between gap-2">
            <span className="text-xs font-semibold uppercase tracking-[0.8px] text-light-on-surface-variant">
              DAILY PROBLEM GOAL
            </span>
            <span className="font-mono text-[13px] text-light-secondary tabular-nums font-medium">
              {metrics.problemsSolvedToday} / {metrics.dailyProblemGoal || 3}
            </span>
          </div>
          <div className="px-4 py-2.5 rounded-lg bg-light-surface-container-lowest border border-light-outline-variant flex items-center justify-between gap-2">
            <span className="text-xs font-semibold uppercase tracking-[0.8px] text-light-on-surface-variant">
              WEEKLY PROBLEM GOAL
            </span>
            <span className="font-mono text-[13px] text-light-secondary tabular-nums font-medium">
              {metrics.solvedThisWeek ?? 0} / {metrics.weeklyGoal || 15}
            </span>
          </div>
          <div className="px-4 py-2.5 rounded-lg bg-light-surface-container-lowest border border-light-outline-variant flex items-center justify-between gap-2">
            <span className="text-xs font-semibold uppercase tracking-[0.8px] text-light-on-surface-variant">
              DAILY REVISION GOAL
            </span>
            <span className="font-mono text-[13px] text-light-primary tabular-nums font-medium">
              {metrics.revisionsCompletedToday} / {metrics.dailyRevisionGoal || 2}
            </span>
          </div>
        </div>
      </header>

      {/* ── KPI Stat Cards Row ──────────────────────────────────────────────── */}
      <section aria-label="Key metrics" className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 items-stretch">
        <article className="h-full p-6 rounded-xl border border-light-outline-variant bg-light-surface-container-lowest flex flex-col justify-between gap-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold uppercase tracking-[0.8px] text-light-on-surface-variant">
              TOTAL SOLVED
            </span>
            <CheckCircle2 size={20} className="text-light-secondary shrink-0" />
          </div>
          <div className="flex items-baseline justify-between gap-2">
            <span
              className="text-[34px] leading-[42px] font-semibold tracking-tight text-light-on-surface tabular-nums"
              style={{ fontFamily: 'var(--font-display)' }}
            >
              {metrics.totalProblems}
            </span>
            <span className="font-mono text-[13px] text-light-secondary tabular-nums">
              +{metrics.solvedThisWeek ?? 0} this wk
            </span>
          </div>
        </article>

        <article className="h-full p-6 rounded-xl border border-light-outline-variant bg-light-surface-container-lowest flex flex-col justify-between gap-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold uppercase tracking-[0.8px] text-light-on-surface-variant">
              DUE FOR REVISION TODAY
            </span>
            <RotateCcw size={20} className="text-light-primary shrink-0" />
          </div>
          <div className="flex items-baseline justify-between gap-2">
            <span
              className="text-[34px] leading-[42px] font-semibold tracking-tight text-light-on-surface tabular-nums"
              style={{ fontFamily: 'var(--font-display)' }}
            >
              {metrics.problemsDueForRevision}
            </span>
            <span className="font-mono text-[13px] text-light-primary tabular-nums">
              {metrics.overdueCount} overdue
            </span>
          </div>
        </article>

        <article className="h-full p-6 rounded-xl border border-light-outline-variant bg-light-surface-container-lowest flex flex-col justify-between gap-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold uppercase tracking-[0.8px] text-light-on-surface-variant">
              CURRENT STREAK
            </span>
            <Flame size={20} className="text-light-primary shrink-0" />
          </div>
          <div className="flex items-baseline justify-between gap-2">
            <span
              className="text-[34px] leading-[42px] font-semibold tracking-tight text-light-on-surface tabular-nums"
              style={{ fontFamily: 'var(--font-display)' }}
            >
              {metrics.currentStreak}d
            </span>
            <span className="font-mono text-[13px] text-light-on-surface-variant tabular-nums">
              Best: {longestStreak}d
            </span>
          </div>
        </article>

        <article className="h-full p-6 rounded-xl border border-light-outline-variant bg-light-surface-container-lowest flex flex-col justify-between gap-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold uppercase tracking-[0.8px] text-light-on-surface-variant">
              AVERAGE CONFIDENCE
            </span>
            <BadgeCheck size={20} className="text-light-secondary shrink-0" />
          </div>
          <div className="flex items-baseline justify-between gap-2">
            <span
              className="text-[34px] leading-[42px] font-semibold tracking-tight text-light-on-surface tabular-nums"
              style={{ fontFamily: 'var(--font-display)' }}
            >
              {metrics.averageConfidence > 0 ? metrics.averageConfidence : '—'}
            </span>
            <span className="font-mono text-[13px] text-light-on-surface-variant tabular-nums">
              1–5 scale
            </span>
          </div>
        </article>
      </section>

      {/* ── Activity Calendar Heatmap ──────────────────────────────────────── */}
      <section
        aria-label="Activity Calendar"
        className="p-6 rounded-xl border border-light-outline-variant bg-light-surface-container-lowest flex flex-col gap-4"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2
              className="text-[20px] leading-[28px] font-semibold tracking-tight text-light-on-surface"
              style={{ fontFamily: 'var(--font-display)' }}
            >
              Activity Calendar
            </h2>
            <p className="text-xs text-light-on-surface-variant mt-0.5">
              Evaluated in <span className="font-mono font-semibold text-light-on-surface">{metrics.timezone || 'UTC'}</span>
            </p>
          </div>
        </div>
        <ActivityCalendar calendar={data?.calendar} />
      </section>

      {/* ── Two-Column Lower Section ────────────────────────────────────────── */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Column: Due for Revision Today (7 cols) */}
        <section aria-label="Due for Revision Today" className="lg:col-span-7 flex flex-col gap-4">
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-center gap-2.5">
              <h2
                className="text-[20px] leading-[28px] font-semibold tracking-tight text-light-on-surface"
                style={{ fontFamily: 'var(--font-display)' }}
              >
                Due for Revision Today
              </h2>
              <span className="px-2.5 py-0.5 rounded-full bg-light-primary-container text-light-on-primary-container font-mono text-[13px] tabular-nums">
                {dueQueue.length} queued
              </span>
            </div>
            <Link
              to="/revision"
              className="inline-flex items-center gap-1 text-sm font-semibold text-light-secondary hover:underline"
            >
              <span>View all</span>
              <ArrowRight size={16} />
            </Link>
          </div>

          {dueQueue.length === 0 ? (
            <div className="p-6 rounded-xl border border-light-outline-variant bg-light-surface-container-lowest">
              <EmptyState
                icon={RotateCcw}
                title="All caught up!"
                description="No problems are due for spaced-repetition review today."
              />
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              {dueQueue.slice(0, 4).map((p) => {
                const nextDate = p.assessment?.nextRevisionDate;
                const overdueDays = nextDate && nextDate < todayStr
                  ? differenceInCalendarDays(parseISO(todayStr), parseISO(nextDate))
                  : 0;
                const topicLabel = p.topics?.slice(0, 2).join(' · ') || p.platform;
                const complexity =
                  p.improvedSolution?.timeComplexity || p.initialApproach?.timeComplexity;

                return (
                  <article
                    key={p.id}
                    className="p-4 rounded-xl border border-light-outline-variant bg-light-surface-container-lowest flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                  >
                    <div className="flex flex-col gap-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3
                          onClick={() => navigate(`/problems/${p.id}`)}
                          className="text-[18px] leading-[24px] font-bold text-light-on-surface hover:text-light-primary cursor-pointer truncate"
                          style={{ fontFamily: 'var(--font-display)' }}
                        >
                          {p.title}
                        </h3>
                        {overdueDays > 0 ? (
                          <span className="px-2 py-0.5 rounded-xs bg-light-primary-container text-light-on-primary-container text-xs font-semibold uppercase tracking-[0.8px]">
                            OVERDUE {overdueDays}D
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded-xs bg-light-secondary-container text-light-on-secondary-container text-xs font-semibold uppercase tracking-[0.8px]">
                            DUE TODAY
                          </span>
                        )}
                      </div>
                      <p className="font-mono text-[13px] text-light-secondary truncate">
                        {topicLabel}{complexity ? ` · ${complexity}` : ''}
                      </p>
                    </div>

                    <button
                      type="button"
                      onClick={() => navigate('/revision')}
                      className="shrink-0 inline-flex items-center justify-center gap-1.5 px-4 py-2 min-h-10 rounded-lg border border-light-outline-variant bg-light-surface-container-lowest text-light-on-surface text-sm font-semibold transition-colors hover:bg-light-surface-container-low cursor-pointer"
                    >
                      <RotateCcw size={16} className="text-light-secondary" />
                      <span>Review</span>
                    </button>
                  </article>
                );
              })}
            </div>
          )}
        </section>

        {/* Right Column: Recent Problems (5 cols) */}
        <section aria-label="Recent Problems" className="lg:col-span-5 flex flex-col gap-4">
          <div className="flex items-center justify-between gap-2">
            <h2
              className="text-[20px] leading-[28px] font-semibold tracking-tight text-light-on-surface"
              style={{ fontFamily: 'var(--font-display)' }}
            >
              Recent Problems
            </h2>
            <Link
              to="/library"
              className="inline-flex items-center gap-1 text-sm font-semibold text-light-secondary hover:underline"
            >
              <span>Library</span>
              <ArrowRight size={16} />
            </Link>
          </div>

          <div className="p-6 rounded-xl border border-light-outline-variant bg-light-surface-container-lowest">
            {recentProblems.length === 0 ? (
              <EmptyState
                icon={BookOpen}
                title="No problems yet"
                description="Add your first problem to start your journal."
              />
            ) : (
              <ul className="flex flex-col divide-y divide-light-outline-variant">
                {recentProblems.map((p) => {
                  const diffCls =
                    p.difficulty === 'Hard'
                      ? 'bg-light-primary-container text-light-on-primary-container'
                      : p.difficulty === 'Medium'
                        ? 'bg-light-surface-container text-light-on-surface'
                        : 'bg-light-secondary-container text-light-on-secondary-container';

                  const isSolved = p.status && p.status !== 'Unable To Solve';
                  const statusCls = isSolved
                    ? 'bg-light-secondary-container text-light-on-secondary-container'
                    : 'bg-light-surface-container-low border border-light-outline-variant text-light-on-surface-variant';

                  return (
                    <li
                      key={p.id}
                      onClick={() => navigate(`/problems/${p.id}`)}
                      className="py-3 first:pt-0 last:pb-0 flex flex-col gap-1.5 cursor-pointer group"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-semibold text-light-on-surface group-hover:text-light-primary transition-colors truncate">
                          {p.title}
                        </span>
                        <span className="font-mono text-[13px] text-light-on-surface-variant shrink-0 tabular-nums">
                          {p.solvingDate}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono text-[12px] text-light-on-surface-variant">
                          {p.platform}
                        </span>
                        <span className={`px-1.5 py-0.5 rounded-xs text-[11px] font-semibold uppercase tracking-[0.6px] ${diffCls}`}>
                          {p.difficulty}
                        </span>
                        <span className={`px-1.5 py-0.5 rounded-xs text-[11px] font-semibold uppercase tracking-[0.6px] ${statusCls}`}>
                          {p.status}
                        </span>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
