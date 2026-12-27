import { useState, useEffect } from 'react';
import {
  ResponsiveContainer, AreaChart, Area, XAxis, YAxis, Tooltip, CartesianGrid,
} from 'recharts';
import { BookOpen } from 'lucide-react';
import { problemService } from '../services/problemService';
import { LoadingState, ErrorState, EmptyState } from '../components/States';

const RANGE_OPTIONS = [
  { id: '7d', label: '7d', sub: 'last 7 days' },
  { id: '30d', label: '30d', sub: 'last 30 days' },
  { id: '90d', label: '90d', sub: 'last 90 days' },
  { id: 'all', label: 'All Time', sub: 'all time' },
];

export default function Analytics() {
  const [data, setData] = useState(null);
  const [range, setRange] = useState('30d');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const analytics = await problemService.getAnalytics();
      setData(analytics);
    } catch (e) {
      setError(e.message || 'Failed to load analytics.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  if (loading) return <LoadingState message="Analyzing problem solving metrics & performance..." />;
  if (error) return <ErrorState message={error} onRetry={load} />;

  const metrics = data?.metrics || {};
  const charts = data?.charts || {};
  const topicProgress = data?.topicProgress || [];

  const total = metrics.totalProblems || 0;
  const isZeroProblems = total === 0;

  const activityData =
    range === '7d' ? charts.dailyActivity7Days || [] : charts.dailyActivity30Days || [];
  const peakDayCount = activityData.reduce(
    (max, d) => Math.max(max, d.problemsSolved || 0),
    0
  );

  const diffDist = charts.difficultyDistribution || [
    { name: 'Easy', count: 0, percentage: 0 },
    { name: 'Medium', count: 0, percentage: 0 },
    { name: 'Hard', count: 0, percentage: 0 },
  ];

  const performance = charts.solvingPerformance || {
    totalAttempted: 0,
    totalSolvedWithHelp: 0,
    totalSolvedWithHint: 0,
    totalSolvedIndependently: 0,
  };

  const statusRows = [
    {
      label: 'Solved Independently',
      count: performance.totalSolvedIndependently || 0,
      barClass: 'bg-light-secondary',
      textClass: 'text-light-on-surface',
    },
    {
      label: 'Solved With Hint',
      count: performance.totalSolvedWithHint || 0,
      barClass: 'bg-light-outline',
      textClass: 'text-light-on-surface',
    },
    {
      label: 'Solved With Help',
      count: performance.totalSolvedWithHelp || 0,
      barClass: 'bg-light-on-surface-variant',
      textClass: 'text-light-on-surface',
    },
    {
      label: 'Unable To Solve',
      count: performance.totalAttempted || 0,
      barClass: 'bg-light-primary',
      textClass: 'text-light-primary',
    },
  ];

  const mistakeCategories = (charts.mistakeCategories || []).slice(0, 5);
  const maxMistakeCount = mistakeCategories.reduce((m, c) => Math.max(m, c.count), 1);

  const activeRangeMeta = RANGE_OPTIONS.find((r) => r.id === range) || RANGE_OPTIONS[1];

  return (
    <div className="max-w-6xl mx-auto flex flex-col gap-6 pb-20 min-w-0">
      {/* ── Page Header ────────────────────────────────────────────────────── */}
      <header className="flex flex-col sm:flex-row sm:items-end justify-between gap-6 pb-6 border-b border-light-outline-variant">
        <div className="flex flex-col gap-1">
          <span className="text-xs font-semibold uppercase tracking-[0.8px] text-light-secondary">
            PERFORMANCE INSIGHTS
          </span>
          <h1
            className="text-[28px] lg:text-[34px] font-semibold leading-tight tracking-tight text-light-on-surface"
            style={{ fontFamily: 'var(--font-display)' }}
          >
            Analytics
          </h1>
          <p className="text-sm text-light-on-surface-variant mt-0.5">
            Track solving independence, topic confidence, and recurring mistake patterns over time.
          </p>
        </div>

        {/* Date-Range Selector */}
        <div
          className="inline-flex items-center p-1 rounded-lg border border-light-outline-variant bg-light-surface-container-low shrink-0"
          role="group"
          aria-label="Date range"
        >
          {RANGE_OPTIONS.map((opt) => {
            const active = range === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                aria-pressed={active}
                onClick={() => setRange(opt.id)}
                className={`px-4 py-1.5 min-h-9 rounded-sm text-sm font-semibold transition-colors cursor-pointer ${
                  active
                    ? 'bg-light-surface-container-lowest text-light-on-surface border border-light-outline-variant'
                    : 'text-light-on-surface-variant hover:text-light-on-surface'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </header>

      {/* ── KPI Row ────────────────────────────────────────────────────────── */}
      <section aria-label="Key metrics" className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 items-stretch">
        <div className="h-full p-6 rounded-xl border border-light-outline-variant bg-light-surface-container-lowest flex flex-col justify-between gap-2">
          <span className="text-xs font-semibold uppercase tracking-[0.8px] text-light-on-surface-variant">
            Total Solved
          </span>
          <div className="flex items-baseline justify-between gap-2">
            <span
              className="text-[34px] leading-[42px] font-semibold tracking-tight text-light-on-surface tabular-nums"
              style={{ fontFamily: 'var(--font-display)' }}
            >
              {total}
            </span>
            <span className="font-mono text-[13px] text-light-secondary tabular-nums">
              {activeRangeMeta.sub}
            </span>
          </div>
        </div>

        <div className="h-full p-6 rounded-xl border border-light-outline-variant bg-light-surface-container-lowest flex flex-col justify-between gap-2">
          <span className="text-xs font-semibold uppercase tracking-[0.8px] text-light-on-surface-variant">
            Solving Independence
          </span>
          <div className="flex items-baseline justify-between gap-2">
            <span
              className="text-[34px] leading-[42px] font-semibold tracking-tight text-light-secondary tabular-nums"
              style={{ fontFamily: 'var(--font-display)' }}
            >
              {metrics.independentSolvingRate || 0}%
            </span>
            <span className="font-mono text-[13px] text-light-on-surface-variant tabular-nums">
              {performance.totalSolvedIndependently || 0} / {total} solo
            </span>
          </div>
        </div>

        <div className="h-full p-6 rounded-xl border border-light-outline-variant bg-light-surface-container-lowest flex flex-col justify-between gap-2">
          <span className="text-xs font-semibold uppercase tracking-[0.8px] text-light-on-surface-variant">
            Average Confidence
          </span>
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
        </div>

        <div className="h-full p-6 rounded-xl border border-light-outline-variant bg-light-surface-container-lowest flex flex-col justify-between gap-2">
          <span className="text-xs font-semibold uppercase tracking-[0.8px] text-light-on-surface-variant">
            Revision Completion
          </span>
          <div className="flex items-baseline justify-between gap-2">
            <span
              className="text-[34px] leading-[42px] font-semibold tracking-tight text-light-on-surface tabular-nums"
              style={{ fontFamily: 'var(--font-display)' }}
            >
              {metrics.totalRevisionsCount > 0 ? `${metrics.revisionSuccessRate}%` : '—'}
            </span>
            <span className="font-mono text-[13px] text-light-on-surface-variant tabular-nums">
              {metrics.totalRevisionsCount || 0} completed
            </span>
          </div>
        </div>
      </section>

      {isZeroProblems ? (
        <div className="p-12 rounded-xl border border-light-outline-variant bg-light-surface-container-lowest">
          <EmptyState
            icon={BookOpen}
            title="No problem records available"
            description="Start adding problems and logging revisions to generate activity charts, difficulty distributions, and topic mastery."
          />
        </div>
      ) : (
        <>
          {/* ── Charts Grid Row 1: Problems Solved Over Time + Difficulty Breakdown ── */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
            {/* Problems Solved Over Time */}
            <section className="lg:col-span-8 p-6 rounded-xl border border-light-outline-variant bg-light-surface-container-lowest flex flex-col justify-between gap-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="flex flex-col gap-0.5">
                  <span className="text-xs font-semibold uppercase tracking-[0.8px] text-light-secondary">
                    SOLVED_AT TIMELINE
                  </span>
                  <h2
                    className="text-[20px] font-semibold text-light-on-surface"
                    style={{ fontFamily: 'var(--font-display)' }}
                  >
                    Problems Solved Over Time
                  </h2>
                </div>
                <span className="font-mono text-[13px] text-light-on-surface-variant tabular-nums">
                  Peak: {peakDayCount} {peakDayCount === 1 ? 'problem' : 'problems'} / day
                </span>
              </div>

              <div className="w-full h-56">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={activityData} margin={{ top: 10, right: 12, bottom: 0, left: -20 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#DED8CC" />
                    <XAxis
                      dataKey="day"
                      tick={{ fontSize: 11, fill: '#5C584F', fontFamily: 'JetBrains Mono, monospace' }}
                      tickLine={false}
                      axisLine={false}
                      interval={range === '7d' ? 0 : 4}
                    />
                    <YAxis
                      tick={{ fontSize: 11, fill: '#5C584F', fontFamily: 'JetBrains Mono, monospace' }}
                      tickLine={false}
                      axisLine={false}
                      allowDecimals={false}
                    />
                    <Tooltip
                      contentStyle={{
                        fontSize: 12,
                        border: '1px solid #DED8CC',
                        borderRadius: 8,
                        backgroundColor: '#FFFFFF',
                      }}
                    />
                    <Area
                      type="monotone"
                      dataKey="problemsSolved"
                      name="Problems Solved"
                      stroke="#185C45"
                      strokeWidth={2.5}
                      fill="#E3EFEA"
                      fillOpacity={0.85}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </section>

            {/* Difficulty Breakdown */}
            <section className="lg:col-span-4 p-6 rounded-xl border border-light-outline-variant bg-light-surface-container-lowest flex flex-col justify-between gap-4">
              <div className="flex flex-col gap-0.5">
                <span className="text-xs font-semibold uppercase tracking-[0.8px] text-light-secondary">
                  DIFFICULTY MIX
                </span>
                <h2
                  className="text-[20px] font-semibold text-light-on-surface"
                  style={{ fontFamily: 'var(--font-display)' }}
                >
                  Difficulty Breakdown
                </h2>
              </div>

              {/* Proportional Stacked Bar */}
              <div
                className="w-full h-4 rounded-full overflow-hidden flex bg-light-surface-container-high"
                aria-label="Difficulty distribution bar"
              >
                {diffDist.map((d) => {
                  const bg =
                    d.name === 'Easy'
                      ? 'bg-light-secondary'
                      : d.name === 'Hard'
                        ? 'bg-light-primary'
                        : 'bg-light-outline';
                  return (
                    <div
                      key={d.name}
                      className={`${bg} h-full`}
                      style={{ width: `${d.percentage}%` }}
                      title={`${d.name} ${d.percentage}%`}
                    />
                  );
                })}
              </div>

              <div className="flex flex-col gap-2">
                {diffDist.map((d) => {
                  const rowBg =
                    d.name === 'Easy'
                      ? 'bg-light-secondary-container/40'
                      : d.name === 'Hard'
                        ? 'bg-light-primary-container/50'
                        : 'bg-light-surface-container-low';
                  const dotBg =
                    d.name === 'Easy'
                      ? 'bg-light-secondary'
                      : d.name === 'Hard'
                        ? 'bg-light-primary'
                        : 'bg-light-outline';

                  return (
                    <div
                      key={d.name}
                      className={`flex items-center justify-between p-2.5 rounded-lg ${rowBg}`}
                    >
                      <div className="flex items-center gap-2">
                        <span className={`w-3 h-3 rounded-xs shrink-0 ${dotBg}`} aria-hidden="true" />
                        <span className="text-sm font-semibold text-light-on-surface">{d.name}</span>
                      </div>
                      <span className="font-mono text-[13px] text-light-on-surface tabular-nums">
                        {d.count} ({d.percentage}%)
                      </span>
                    </div>
                  );
                })}
              </div>
            </section>
          </div>

          {/* ── Charts Grid Row 2: Solving Status + Top Mistake Categories ── */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
            {/* Solving Status Breakdown */}
            <section className="lg:col-span-6 p-6 rounded-xl border border-light-outline-variant bg-light-surface-container-lowest flex flex-col gap-4">
              <div className="flex flex-col gap-0.5">
                <span className="text-xs font-semibold uppercase tracking-[0.8px] text-light-secondary">
                  SOLVING_STATUS
                </span>
                <h2
                  className="text-[20px] font-semibold text-light-on-surface"
                  style={{ fontFamily: 'var(--font-display)' }}
                >
                  Solving Status Breakdown
                </h2>
              </div>

              <div className="flex flex-col gap-3">
                {statusRows.map((row) => {
                  const pct = total > 0 ? Math.round((row.count / total) * 100) : 0;
                  return (
                    <div key={row.label} className="flex flex-col gap-1">
                      <div className="flex items-center justify-between">
                        <span className="text-sm font-semibold text-light-on-surface">{row.label}</span>
                        <span className={`font-mono text-[13px] tabular-nums ${row.textClass}`}>
                          {row.count} · {pct}%
                        </span>
                      </div>
                      <div className="w-full h-2.5 rounded-full bg-light-surface-container-high overflow-hidden">
                        <div className={`h-full rounded-full ${row.barClass}`} style={{ width: `${pct}%` }} />
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>

            {/* Top Mistake Categories */}
            <section className="lg:col-span-6 p-6 rounded-xl border border-light-outline-variant bg-light-surface-container-lowest flex flex-col gap-4">
              <div className="flex flex-col gap-0.5">
                <span className="text-xs font-semibold uppercase tracking-[0.8px] text-light-secondary">
                  PROBLEM_MISTAKES
                </span>
                <h2
                  className="text-[20px] font-semibold text-light-on-surface"
                  style={{ fontFamily: 'var(--font-display)' }}
                >
                  Top Mistake Categories
                </h2>
              </div>

              {mistakeCategories.length === 0 ? (
                <p className="text-sm text-light-outline italic py-4">
                  No mistake categories logged yet. Tag mistakes when adding or editing problems.
                </p>
              ) : (
                <div className="flex flex-col gap-3">
                  {mistakeCategories.map((m, idx) => {
                    const pct = Math.round((m.count / maxMistakeCount) * 100);
                    const barCls =
                      idx === 0
                        ? 'bg-light-primary'
                        : idx === 1
                          ? 'bg-light-primary/80'
                          : idx < 4
                            ? 'bg-light-outline'
                            : 'bg-light-on-surface-variant';

                    return (
                      <div key={m.category} className="flex flex-col gap-1">
                        <div className="flex items-center justify-between">
                          <span className="text-sm font-semibold text-light-on-surface">{m.category}</span>
                          <span
                            className={`font-mono text-[13px] tabular-nums ${
                              idx === 0 ? 'text-light-on-primary-container' : 'text-light-on-surface'
                            }`}
                          >
                            {m.count}
                          </span>
                        </div>
                        <div className="w-full h-2.5 rounded-full bg-light-surface-container-high overflow-hidden">
                          <div className={`h-full rounded-full ${barCls}`} style={{ width: `${pct}%` }} />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </div>

          {/* ── Topic Mastery ──────────────────────────────────────────────── */}
          <section className="p-6 rounded-xl border border-light-outline-variant bg-light-surface-container-lowest flex flex-col gap-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="flex flex-col gap-0.5">
                <span className="text-xs font-semibold uppercase tracking-[0.8px] text-light-secondary">
                  PROBLEM_TOPICS
                </span>
                <h2
                  className="text-[20px] font-semibold text-light-on-surface"
                  style={{ fontFamily: 'var(--font-display)' }}
                >
                  Topic Mastery
                </h2>
              </div>
              <span className="text-sm text-light-on-surface-variant">
                Problem count &amp; average confidence (1–5)
              </span>
            </div>

            {topicProgress.length === 0 ? (
              <p className="text-sm text-light-outline italic py-4">
                No topics logged yet. Add topics to problems to track mastery.
              </p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                {topicProgress.slice(0, 8).map((t) => {
                  const avgConf = t.averageConfidence || 0;
                  const pct = avgConf > 0 ? Math.round((avgConf / 5) * 100) : t.independentRate;
                  const barCls =
                    avgConf >= 4
                      ? 'bg-light-secondary'
                      : avgConf >= 3.5
                        ? 'bg-light-outline'
                        : 'bg-light-primary';
                  const textCls =
                    avgConf >= 4
                      ? 'text-light-secondary'
                      : avgConf >= 3.5
                        ? 'text-light-on-surface'
                        : 'text-light-primary';

                  return (
                    <div
                      key={t.topic}
                      className="p-4 rounded-lg border border-light-outline-variant bg-light-surface-container-low flex flex-col gap-1.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-semibold text-light-on-surface truncate">
                          {t.topic}
                        </span>
                        <span className={`font-mono text-[13px] tabular-nums shrink-0 ${textCls}`}>
                          {avgConf > 0 ? `${avgConf} / 5` : `${t.independentRate}%`}
                        </span>
                      </div>
                      <span className="font-mono text-[13px] text-light-on-surface-variant tabular-nums">
                        {t.totalProblems} {t.totalProblems === 1 ? 'problem' : 'problems'}
                      </span>
                      <div className="w-full h-2 rounded-full bg-light-surface-container-high overflow-hidden mt-1">
                        <div className={`h-full rounded-full ${barCls}`} style={{ width: `${pct}%` }} />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
