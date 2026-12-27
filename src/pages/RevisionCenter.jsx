import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { format, differenceInCalendarDays, parseISO } from 'date-fns';
import {
  Eye, Timer, Pause, Lightbulb, ChevronDown, ChevronUp,
  CheckCircle2, Calendar, RotateCcw
} from 'lucide-react';
import { problemService } from '../services/problemService';
import { useTimer } from '../context/TimerContext';
import { LoadingState, ErrorState } from '../components/States';
import { Modal } from '../components/Modal';
import { Button, Input } from '../components/FormControls';

function diffBadgeClasses(diff) {
  if (diff === 'Easy') return 'bg-light-secondary-container text-light-on-secondary-container';
  if (diff === 'Hard') return 'bg-light-primary-container text-light-on-primary-container';
  return 'bg-light-surface-container text-light-on-surface';
}

function RevisionCard({
  problem,
  todayStr,
  isOverdue,
  savingId,
  onRecordOutcome,
  onReschedule,
}) {
  const navigate = useNavigate();
  const { seconds, isRunning, startTimer, pauseTimer, formatTime } = useTimer();

  const [insightOpen, setInsightOpen] = useState(false);
  const [notes, setNotes] = useState('');

  const keyInsight =
    problem.improvedSolution?.keyInsight ||
    problem.improvedSolution?.lessonsLearned ||
    problem.initialApproach?.mainDifficulty ||
    '';

  const nextDate = problem.assessment?.nextRevisionDate;
  const overdueDays =
    isOverdue && nextDate
      ? differenceInCalendarDays(parseISO(todayStr), parseISO(nextDate))
      : 0;

  const isSaving = savingId === problem.id;

  return (
    <article
      className={`p-6 rounded-xl border bg-light-surface-container-lowest flex flex-col gap-4 ${
        isOverdue ? 'border-light-primary/40' : 'border-light-outline-variant'
      }`}
    >
      {/* Top Row: Identity & Actions */}
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
        <div className="flex flex-col gap-1.5 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2
              onClick={() => navigate(`/problems/${problem.id}`)}
              className="text-[20px] font-semibold text-light-on-surface hover:text-light-primary cursor-pointer truncate"
              style={{ fontFamily: 'var(--font-display)' }}
            >
              {problem.title}
            </h2>
            <span className="px-2 py-0.5 rounded-sm border border-light-outline-variant bg-light-surface-container-low text-light-on-surface text-xs font-semibold uppercase tracking-[0.8px]">
              {problem.platform}
            </span>
            <span
              className={`px-2 py-0.5 rounded-sm text-xs font-semibold uppercase tracking-[0.8px] ${diffBadgeClasses(problem.difficulty)}`}
            >
              {problem.difficulty}
            </span>
            {overdueDays > 0 && (
              <span className="px-2 py-0.5 rounded-sm bg-light-error-container text-light-on-error-container text-xs font-semibold uppercase tracking-[0.8px]">
                {overdueDays}d overdue
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            {problem.topics?.slice(0, 3).map((t) => (
              <span
                key={t}
                className="px-2.5 py-0.5 rounded-full bg-light-surface-container text-light-on-surface-variant font-medium"
              >
                {t}
              </span>
            ))}
            {problem.topics?.length > 0 && (
              <span className="text-light-outline px-1" aria-hidden="true">·</span>
            )}
            <span className="font-mono text-[13px] text-light-on-surface-variant tabular-nums">
              solved_at: {problem.solvingDate || '—'}
            </span>
            <span className="text-light-outline px-1" aria-hidden="true">·</span>
            <span
              className={`font-mono text-[13px] tabular-nums ${
                isOverdue ? 'text-light-primary font-semibold' : 'text-light-secondary'
              }`}
            >
              scheduled_at: {nextDate || '—'}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => navigate(`/problems/${problem.id}`)}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 min-h-10 rounded-lg border border-light-outline-variant bg-light-surface-container-lowest text-light-on-surface hover:bg-light-surface-container-low text-sm font-semibold transition-colors cursor-pointer"
          >
            <Eye size={16} />
            <span>View Problem</span>
          </button>

          <button
            type="button"
            onClick={() => (isRunning ? pauseTimer() : startTimer())}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 min-h-10 rounded-lg border border-light-outline-variant bg-light-surface-container-lowest text-light-on-surface hover:bg-light-surface-container-low text-sm font-semibold transition-colors cursor-pointer"
          >
            {isRunning ? <Pause size={16} /> : <Timer size={16} />}
            <span className="tabular-nums">{isRunning ? formatTime(seconds) : 'Focus Timer'}</span>
          </button>

          <button
            type="button"
            onClick={() => onReschedule(problem)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-10 rounded-lg border border-light-outline-variant bg-light-surface-container-lowest text-light-on-surface-variant hover:text-light-on-surface hover:bg-light-surface-container-low text-sm font-semibold transition-colors cursor-pointer"
            title="Reschedule date"
          >
            <Calendar size={15} />
            <span>Reschedule</span>
          </button>
        </div>
      </div>

      {/* Expandable Key Insight Preview */}
      {keyInsight && (
        <div className="rounded-lg border border-light-secondary/30 bg-light-secondary-container/40 overflow-hidden">
          <button
            type="button"
            aria-expanded={insightOpen}
            onClick={() => setInsightOpen((o) => !o)}
            className="w-full px-4 py-2 flex items-center justify-between gap-2 text-left text-light-on-secondary-container hover:bg-light-secondary-container/60 transition-colors cursor-pointer"
          >
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-[0.8px]">
              <Lightbulb size={15} />
              <span>Key Insight</span>
            </span>
            {insightOpen ? <ChevronUp size={18} /> : <ChevronDown size={18} />}
          </button>
          {insightOpen && (
            <div className="px-4 pb-3 text-sm text-light-on-secondary-container leading-relaxed whitespace-pre-wrap">
              {keyInsight}
            </div>
          )}
        </div>
      )}

      {/* Inline Revision Notes */}
      <label className="flex flex-col gap-1">
        <span className="text-xs font-semibold uppercase tracking-[0.8px] text-light-on-surface-variant">
          Revision Notes
        </span>
        <input
          type="text"
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          disabled={isSaving}
          placeholder="Add quick revision notes (what clicked, edge cases, or time taken)..."
          className="w-full min-h-11 px-4 py-2 rounded-lg border border-light-outline-variant bg-light-surface-container-lowest text-light-on-surface placeholder:text-light-outline text-sm focus:border-light-secondary focus:ring-1 focus:ring-light-secondary focus:outline-none disabled:opacity-60"
        />
      </label>

      {/* 4 Exact Outcome Buttons */}
      <div
        className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-light-outline-variant"
        role="group"
        aria-label="Record revision outcome"
      >
        <button
          type="button"
          disabled={isSaving}
          onClick={() => onRecordOutcome(problem.id, 'Solved Independently', notes)}
          className="inline-flex items-center gap-1.5 px-4 py-2 min-h-10 rounded-lg bg-light-secondary text-light-on-secondary hover:bg-light-on-secondary-container text-sm font-semibold transition-colors disabled:opacity-60 cursor-pointer"
        >
          <CheckCircle2 size={17} />
          <span>Solved Independently</span>
        </button>

        <button
          type="button"
          disabled={isSaving}
          onClick={() => onRecordOutcome(problem.id, 'Solved With Hint', notes)}
          className="inline-flex items-center gap-1.5 px-4 py-2 min-h-10 rounded-lg border border-light-outline-variant bg-light-surface-container-low text-light-on-surface hover:bg-light-surface-container text-sm font-semibold transition-colors disabled:opacity-60 cursor-pointer"
        >
          <span>Solved With Hint</span>
        </button>

        <button
          type="button"
          disabled={isSaving}
          onClick={() => onRecordOutcome(problem.id, 'Reviewed The Solution', notes)}
          className="inline-flex items-center gap-1.5 px-4 py-2 min-h-10 rounded-lg border border-light-outline-variant bg-light-surface-container-low text-light-on-surface hover:bg-light-surface-container text-sm font-semibold transition-colors disabled:opacity-60 cursor-pointer"
        >
          <span>Reviewed The Solution</span>
        </button>

        <button
          type="button"
          disabled={isSaving}
          onClick={() => onRecordOutcome(problem.id, 'Unable To Solve', notes)}
          className="inline-flex items-center gap-1.5 px-4 py-2 min-h-10 rounded-lg border border-light-primary/30 bg-light-primary-container/60 text-light-on-primary-container hover:bg-light-primary-container text-sm font-semibold transition-colors disabled:opacity-60 cursor-pointer"
        >
          <span>Unable To Solve</span>
        </button>
      </div>
    </article>
  );
}

export default function RevisionCenter() {
  const navigate = useNavigate();
  const todayStr = format(new Date(), 'yyyy-MM-dd');

  const [problems, setProblems] = useState([]);
  const [goalMetrics, setGoalMetrics] = useState({ completedToday: 0, dailyGoal: 2 });
  const [activeTab, setActiveTab] = useState('due-today'); // 'due-today' | 'overdue' | 'upcoming' | 'completed'
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [savingId, setSavingId] = useState(null);

  const [rescheduleTarget, setRescheduleTarget] = useState(null);
  const [rescheduleDate, setRescheduleDate] = useState('');
  const [savingReschedule, setSavingReschedule] = useState(false);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const [allProblemsRes, analyticsRes] = await Promise.all([
        problemService.getAll(),
        problemService.getAnalytics().catch(() => null),
      ]);
      const list = Array.isArray(allProblemsRes) ? allProblemsRes : (allProblemsRes?.data || []);
      setProblems(list);

      if (analyticsRes?.metrics) {
        setGoalMetrics({
          completedToday: analyticsRes.metrics.revisionsCompletedToday ?? 0,
          dailyGoal: analyticsRes.metrics.dailyRevisionGoal ?? 2,
        });
      }
    } catch (e) {
      setError(e.message || 'Failed to load Revision Center.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const handleRecordOutcome = async (problemId, result, notes) => {
    setSavingId(problemId);
    try {
      await problemService.recordRevision(problemId, {
        date: todayStr,
        result,
        notes,
      });
      await load();
    } catch (err) {
      alert(err.message || 'Failed to save revision attempt.');
    } finally {
      setSavingId(null);
    }
  };

  const handleOpenReschedule = (problem) => {
    setRescheduleTarget(problem);
    setRescheduleDate(problem.assessment?.nextRevisionDate || todayStr);
  };

  const handleSaveReschedule = async () => {
    if (!rescheduleTarget || !rescheduleDate) return;
    setSavingReschedule(true);
    try {
      await problemService.reschedule(rescheduleTarget.id, rescheduleDate);
      setRescheduleTarget(null);
      await load();
    } catch (err) {
      alert(err.message || 'Failed to reschedule revision.');
    } finally {
      setSavingReschedule(false);
    }
  };

  if (loading) return <LoadingState message="Loading Revision Center..." />;
  if (error) return <ErrorState message={error} onRetry={load} />;

  const scheduled = problems.filter((p) => p.assessment?.nextRevisionDate);
  const dueToday = scheduled
    .filter((p) => p.assessment.nextRevisionDate === todayStr)
    .sort((a, b) => a.title.localeCompare(b.title));
  const overdue = scheduled
    .filter((p) => p.assessment.nextRevisionDate < todayStr)
    .sort((a, b) => a.assessment.nextRevisionDate.localeCompare(b.assessment.nextRevisionDate));
  const upcoming = scheduled
    .filter((p) => p.assessment.nextRevisionDate > todayStr)
    .sort((a, b) => a.assessment.nextRevisionDate.localeCompare(b.assessment.nextRevisionDate));

  const completedHistory = problems
    .flatMap((p) =>
      (p.revisionHistory || []).map((r) => ({
        ...r,
        problemTitle: p.title,
        problemId: p.id,
        difficulty: p.difficulty,
        platform: p.platform,
      }))
    )
    .sort((a, b) => (b.date || '').localeCompare(a.date || ''));

  const goalPct = Math.min(
    100,
    Math.round((goalMetrics.completedToday / Math.max(1, goalMetrics.dailyGoal)) * 100)
  );

  const tabs = [
    { id: 'due-today', label: 'Due Today', count: dueToday.length },
    { id: 'overdue', label: 'Overdue', count: overdue.length },
    { id: 'upcoming', label: 'Upcoming', count: upcoming.length },
    { id: 'completed', label: 'Completed History', count: completedHistory.length },
  ];

  const activeQueue =
    activeTab === 'due-today'
      ? dueToday
      : activeTab === 'overdue'
        ? overdue
        : activeTab === 'upcoming'
          ? upcoming
          : [];

  return (
    <div className="max-w-6xl mx-auto flex flex-col gap-6 pb-20 min-w-0">
      {/* ── Page Header ────────────────────────────────────────────────────── */}
      <header className="flex flex-col xl:flex-row xl:items-end justify-between gap-6 pb-6 border-b border-light-outline-variant">
        <div className="flex flex-col gap-1">
          <span className="text-xs font-semibold uppercase tracking-[0.8px] text-light-secondary">
            SPACED REPETITION
          </span>
          <h1
            className="text-[28px] lg:text-[34px] font-semibold leading-tight tracking-tight text-light-on-surface"
            style={{ fontFamily: 'var(--font-display)' }}
          >
            Revision Center
          </h1>
          <p className="text-sm text-light-on-surface-variant mt-0.5">
            Re-solve scheduled problems before recall fades and record how cleanly you reached the optimal solution.
          </p>
        </div>

        {/* Header Summary: Due Today, Overdue, Daily Revision Goal */}
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 shrink-0">
          <div className="px-4 py-2.5 rounded-lg border border-light-outline-variant bg-light-surface-container-lowest flex flex-col gap-0.5">
            <span className="text-xs font-semibold uppercase tracking-[0.8px] text-light-on-surface-variant">
              Due Today
            </span>
            <span
              className="text-[20px] font-semibold text-light-on-surface tabular-nums"
              style={{ fontFamily: 'var(--font-display)' }}
            >
              {dueToday.length}
            </span>
          </div>

          <div className="px-4 py-2.5 rounded-lg border border-light-primary/30 bg-light-primary-container/60 flex flex-col gap-0.5">
            <span className="text-xs font-semibold uppercase tracking-[0.8px] text-light-on-primary-container">
              Overdue
            </span>
            <span
              className="text-[20px] font-semibold text-light-on-primary-container tabular-nums"
              style={{ fontFamily: 'var(--font-display)' }}
            >
              {overdue.length}
            </span>
          </div>

          <div className="col-span-2 sm:col-span-1 min-w-52 px-4 py-2.5 rounded-lg border border-light-outline-variant bg-light-surface-container-lowest flex flex-col justify-between gap-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold uppercase tracking-[0.8px] text-light-on-surface-variant">
                Daily Goal
              </span>
              <span className="font-mono text-[13px] text-light-on-surface tabular-nums">
                {goalMetrics.completedToday} / {goalMetrics.dailyGoal}
              </span>
            </div>
            <div
              className="w-full h-2 rounded-full bg-light-surface-container-high overflow-hidden"
              role="progressbar"
              aria-label="Daily revision goal progress"
              aria-valuenow={goalMetrics.completedToday}
              aria-valuemin={0}
              aria-valuemax={goalMetrics.dailyGoal}
            >
              <div
                className="h-full rounded-full bg-light-secondary transition-all duration-300"
                style={{ width: `${goalPct}%` }}
              />
            </div>
          </div>
        </div>
      </header>

      {/* ── Filter Tabs ────────────────────────────────────────────────────── */}
      <nav
        aria-label="Revision queue filter"
        className="flex flex-wrap items-center gap-1.5 border-b border-light-outline-variant pb-4"
      >
        {tabs.map((tab) => {
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              aria-pressed={active}
              onClick={() => setActiveTab(tab.id)}
              className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold transition-colors cursor-pointer ${
                active
                  ? 'bg-light-primary text-light-on-primary'
                  : 'border border-light-outline-variant bg-light-surface-container-lowest text-light-on-surface hover:bg-light-surface-container-low'
              }`}
            >
              <span>{tab.label}</span>
              <span
                className={`px-2 py-0.5 rounded-full font-mono text-[12px] tabular-nums ${
                  active
                    ? 'bg-light-primary-container text-light-on-primary-container'
                    : tab.id === 'overdue'
                      ? 'bg-light-primary-container text-light-on-primary-container'
                      : tab.id === 'completed'
                        ? 'bg-light-secondary-container text-light-on-secondary-container'
                        : 'bg-light-surface-container text-light-on-surface-variant'
                }`}
              >
                {tab.count}
              </span>
            </button>
          );
        })}
      </nav>

      {/* ── Active Queue or Completed History ──────────────────────────────── */}
      {activeTab === 'completed' ? (
        completedHistory.length === 0 ? (
          <div className="p-12 rounded-xl border border-light-outline-variant bg-light-surface-container-lowest text-center">
            <RotateCcw size={28} className="mx-auto text-light-outline mb-2" />
            <p className="text-sm font-semibold text-light-on-surface">No completed revisions yet</p>
            <p className="text-xs text-light-on-surface-variant mt-1">
              Record an outcome on any due problem above to build your spaced-repetition log.
            </p>
          </div>
        ) : (
          <div className="rounded-xl border border-light-outline-variant bg-light-surface-container-lowest divide-y divide-light-outline-variant">
            {completedHistory.map((r, i) => {
              const isGood =
                r.result === 'Solved Independently' || r.result === 'Remembered';
              const isWarn =
                r.result === 'Solved With Hint' || r.result === 'Partially Remembered';

              return (
                <div
                  key={r.id || i}
                  onClick={() => navigate(`/problems/${r.problemId}`)}
                  className="p-4 flex items-start justify-between gap-4 hover:bg-light-surface-container-low/60 transition-colors cursor-pointer"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm font-semibold text-light-on-surface truncate">
                        {r.problemTitle}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-sm text-xs font-semibold uppercase tracking-[0.8px] ${diffBadgeClasses(r.difficulty)}`}
                      >
                        {r.difficulty}
                      </span>
                      <span
                        className={`text-xs px-2.5 py-0.5 rounded-full font-semibold ${
                          isGood
                            ? 'bg-light-secondary-container text-light-on-secondary-container'
                            : isWarn
                              ? 'bg-light-primary-container text-light-on-primary-container'
                              : 'bg-light-error-container text-light-on-error-container'
                        }`}
                      >
                        {r.result}
                      </span>
                    </div>
                    {r.notes && (
                      <p className="text-xs text-light-on-surface-variant whitespace-pre-wrap">
                        {r.notes}
                      </p>
                    )}
                  </div>
                  <span className="font-mono text-xs text-light-outline whitespace-nowrap shrink-0 tabular-nums">
                    {r.date}
                  </span>
                </div>
              );
            })}
          </div>
        )
      ) : activeQueue.length === 0 ? (
        <div className="p-12 rounded-xl border border-light-outline-variant bg-light-surface-container-lowest text-center">
          <CheckCircle2 size={28} className="mx-auto text-light-secondary mb-2" />
          <p className="text-sm font-semibold text-light-on-surface">
            {activeTab === 'due-today'
              ? "You're all caught up for today!"
              : activeTab === 'overdue'
                ? 'No overdue revisions.'
                : 'No upcoming revisions scheduled.'}
          </p>
          <p className="text-xs text-light-on-surface-variant mt-1">
            Switch tabs above to check other queues or review completed history.
          </p>
        </div>
      ) : (
        <section aria-label="Revision queue" className="flex flex-col gap-4">
          {activeQueue.map((p) => (
            <RevisionCard
              key={p.id}
              problem={p}
              todayStr={todayStr}
              isOverdue={activeTab === 'overdue'}
              savingId={savingId}
              onRecordOutcome={handleRecordOutcome}
              onReschedule={handleOpenReschedule}
            />
          ))}
        </section>
      )}

      {/* ── Manual Reschedule Modal ────────────────────────────────────────── */}
      <Modal
        isOpen={Boolean(rescheduleTarget)}
        onClose={() => setRescheduleTarget(null)}
        title={`Reschedule — ${rescheduleTarget?.title}`}
        size="sm"
      >
        <div className="p-6 space-y-4">
          <p className="text-xs text-light-on-surface-variant">
            Select a new target date to practice{' '}
            <strong className="text-light-on-surface">{rescheduleTarget?.title}</strong>:
          </p>
          <Input
            label="Next Revision Date"
            type="date"
            value={rescheduleDate}
            onChange={(e) => setRescheduleDate(e.target.value)}
          />
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" onClick={() => setRescheduleTarget(null)}>
              Cancel
            </Button>
            <Button onClick={handleSaveReschedule} loading={savingReschedule}>
              Save New Date
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
