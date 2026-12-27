import { useState, useEffect } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { format, differenceInCalendarDays, parseISO } from 'date-fns';
import {
  ChevronRight, Edit2, Timer, Pause, Trash2,
  Clock, Calendar, ExternalLink, CheckCircle2, HelpCircle,
  FileEdit, AlertTriangle, FileText, Sparkles, Lightbulb,
  AlertCircle, RotateCcw
} from 'lucide-react';
import { problemService } from '../services/problemService';
import { useTimer } from '../context/TimerContext';
import { isValidDriveUrl } from '../utils/driveUrl';
import { LoadingState, ErrorState } from '../components/States';
import { ConfirmModal } from '../components/Modal';

function diffBadgeClasses(diff) {
  if (diff === 'Easy') return 'bg-light-secondary-container text-light-on-secondary-container';
  if (diff === 'Hard') return 'bg-light-primary-container text-light-on-primary-container';
  return 'bg-light-surface-container text-light-on-surface';
}

function statusPillClasses(status) {
  if (status === 'Solved Independently') return 'bg-light-secondary-container text-light-on-secondary-container';
  if (status === 'Unable To Solve') return 'bg-light-error-container text-light-on-error-container';
  return 'bg-light-primary-container text-light-on-primary-container';
}

function DriveLinkPill({ label, url }) {
  const hasLink = isValidDriveUrl(url);
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-light-outline-variant">
      <span className="text-xs font-semibold uppercase tracking-[0.8px] text-light-on-surface-variant">
        {label}
      </span>
      {hasLink ? (
        <a
          href={url.trim()}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full border border-light-outline-variant bg-light-surface-container-low font-mono text-[13px] text-light-on-surface hover:border-light-secondary hover:text-light-secondary transition-colors"
        >
          <FileText size={15} className="text-light-secondary" />
          <span>Open Google Drive Notes</span>
          <ExternalLink size={13} />
        </a>
      ) : (
        <span className="font-mono text-[12px] text-light-outline italic">
          Not attached
        </span>
      )}
    </div>
  );
}

export default function ProblemDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { seconds, isRunning, startTimer, pauseTimer, formatTime } = useTimer();

  const [problem, setProblem] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const load = () => {
    setLoading(true);
    setError(null);
    problemService.getById(id)
      .then((p) => {
        if (!p) {
          setError('Problem record not found in your vault.');
          return;
        }
        setProblem(p);
      })
      .catch((e) => setError(e.message || 'Failed to load problem details.'))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, [id]);

  const handleDelete = async () => {
    setDeleting(true);
    try {
      await problemService.delete(id);
      navigate('/library', { replace: true });
    } catch (e) {
      alert(e.message || 'Failed to delete problem.');
      setDeleting(false);
      setDeleteOpen(false);
    }
  };

  if (loading) return <LoadingState message="Loading problem record..." />;
  if (error) return <ErrorState message={error} onRetry={load} />;
  if (!problem) return null;

  const {
    initialApproach: initial = {},
    improvedSolution: improved = {},
    assessment = {},
    revisionHistory = [],
  } = problem;

  const initialNotes = initial.notesUrl || initial.notesImageUrl || '';
  const improvedNotes = improved.notesUrl || improved.notesImageUrl || '';
  const keyInsight = improved.keyInsight || improved.lessonsLearned || '';
  const mistakes = assessment.mistakeCategories || [];
  const confidence = assessment.confidenceRating ?? 0;
  const nextDate = assessment.nextRevisionDate;

  const todayStr = format(new Date(), 'yyyy-MM-dd');
  const overdueDays = nextDate && nextDate < todayStr
    ? differenceInCalendarDays(parseISO(todayStr), parseISO(nextDate))
    : 0;
  const isDueToday = nextDate === todayStr;

  return (
    <div className="max-w-6xl mx-auto flex flex-col gap-6 pb-20 min-w-0">
      {/* ── Breadcrumb + Action Bar ────────────────────────────────────────── */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <nav aria-label="Breadcrumb" className="flex items-center gap-1 text-sm text-light-on-surface-variant min-w-0">
          <button
            type="button"
            onClick={() => navigate('/library')}
            className="hover:text-light-secondary hover:underline cursor-pointer shrink-0"
          >
            Problem Library
          </button>
          <ChevronRight size={16} className="shrink-0 text-light-outline" />
          <span className="font-semibold text-light-on-surface truncate">{problem.title}</span>
        </nav>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => navigate(`/problems/${id}/edit`)}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-1.5 min-h-10 rounded-lg border border-light-outline-variant bg-light-surface-container-lowest text-light-on-surface text-sm font-semibold hover:bg-light-surface-container-low transition-colors cursor-pointer"
          >
            <Edit2 size={16} className="text-light-on-surface-variant" />
            <span>Edit Problem</span>
          </button>

          <button
            type="button"
            aria-pressed={isRunning}
            onClick={() => (isRunning ? pauseTimer() : startTimer())}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-1.5 min-h-10 rounded-lg bg-light-primary text-light-on-primary text-sm font-semibold hover:bg-light-on-primary-container transition-colors cursor-pointer"
          >
            {isRunning ? <Pause size={16} /> : <Timer size={16} />}
            <span className="tabular-nums">
              {isRunning ? formatTime(seconds) : 'Start Focus Timer'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setDeleteOpen(true)}
            aria-label="Delete problem"
            title="Delete problem"
            className="inline-flex items-center justify-center gap-1.5 px-4 py-1.5 min-h-10 rounded-lg border border-light-outline-variant bg-light-surface-container-lowest text-light-error text-sm font-semibold hover:bg-light-error-container hover:text-light-on-error-container transition-colors cursor-pointer"
          >
            <Trash2 size={16} />
            <span>Delete</span>
          </button>
        </div>
      </div>

      {/* ── Header Card ────────────────────────────────────────────────────── */}
      <header className="p-6 rounded-xl border border-light-outline-variant bg-light-surface-container-lowest flex flex-col gap-4">
        <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
          <div className="flex flex-col gap-2 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="px-2 py-0.5 rounded-xs bg-light-surface-container font-mono text-[13px] text-light-on-surface">
                {problem.platform}
              </span>
              <span className={`px-2 py-0.5 rounded-xs text-xs font-semibold uppercase tracking-[0.8px] ${diffBadgeClasses(problem.difficulty)}`}>
                {problem.difficulty}
              </span>
              <span className={`px-2.5 py-0.5 rounded-full text-xs font-semibold ${statusPillClasses(problem.status)}`}>
                {problem.status}
              </span>
              {problem.timeTaken ? (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-xs border border-light-outline-variant bg-light-surface-container-low font-mono text-[13px] text-light-on-surface-variant tabular-nums">
                  <Clock size={14} />
                  <span>{problem.timeTaken}m</span>
                </span>
              ) : null}
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-xs border border-light-outline-variant bg-light-surface-container-low font-mono text-[13px] text-light-on-surface-variant tabular-nums">
                <Calendar size={14} />
                <span>Solved {problem.solvingDate}</span>
              </span>
            </div>

            <h1
              className="text-[28px] lg:text-[34px] font-semibold leading-tight tracking-tight text-light-on-surface"
              style={{ fontFamily: 'var(--font-display)' }}
            >
              {problem.title}
            </h1>

            {(problem.problemUrl || problem.submissionUrl) && (
              <div className="flex flex-wrap items-center gap-2 pt-1">
                {problem.problemUrl && (
                  <a
                    href={problem.problemUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-light-outline-variant bg-light-surface-container-low font-mono text-[13px] text-light-on-surface hover:border-light-secondary hover:text-light-secondary transition-colors"
                  >
                    <span>problem_url</span>
                    <ExternalLink size={14} />
                  </a>
                )}
                {problem.submissionUrl && (
                  <a
                    href={problem.submissionUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-light-outline-variant bg-light-surface-container-low font-mono text-[13px] text-light-on-surface hover:border-light-secondary hover:text-light-secondary transition-colors"
                  >
                    <span>submission_url</span>
                    <ExternalLink size={14} />
                  </a>
                )}
              </div>
            )}
          </div>

          {/* Confidence Score & Can Solve Independently */}
          <div className="flex flex-col lg:items-end gap-2 shrink-0">
            <div className="flex flex-col lg:items-end gap-1">
              <span className="text-xs font-semibold uppercase tracking-[0.8px] text-light-on-surface-variant">
                CONFIDENCE LEVEL
              </span>
              <div className="flex items-center gap-2">
                <span
                  className="text-[20px] font-semibold text-light-on-surface tabular-nums"
                  style={{ fontFamily: 'var(--font-display)' }}
                >
                  {confidence} / 5
                </span>
                <div className="flex items-center gap-1" aria-label={`Confidence ${confidence} out of 5`}>
                  {[1, 2, 3, 4, 5].map((i) => (
                    <span
                      key={i}
                      className={`w-2.5 h-2.5 rounded-full ${
                        i <= confidence ? 'bg-light-secondary' : 'bg-light-outline-variant'
                      }`}
                    />
                  ))}
                </div>
              </div>
            </div>

            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-light-outline-variant bg-light-surface-container-low">
              {assessment.canSolveAgain ? (
                <CheckCircle2 size={15} className="text-light-secondary" />
              ) : (
                <HelpCircle size={15} className="text-light-primary" />
              )}
              <span className="text-xs font-semibold text-light-on-surface-variant">
                Can solve independently: {assessment.canSolveAgain ? 'Yes' : 'No'}
              </span>
            </div>
          </div>
        </div>

        {/* Topics Tags */}
        <div className="flex flex-wrap items-center gap-1.5 pt-3 border-t border-light-outline-variant">
          <span className="text-xs font-semibold uppercase tracking-[0.8px] text-light-on-surface-variant mr-1.5">
            TOPICS
          </span>
          {problem.topics?.length > 0 ? (
            problem.topics.map((t) => (
              <span
                key={t}
                className="px-2.5 py-1 rounded-lg border border-light-outline-variant bg-light-surface-container-low font-mono text-[13px] text-light-on-surface"
              >
                {t}
              </span>
            ))
          ) : (
            <span className="text-xs text-light-outline italic">No topics tagged</span>
          )}
        </div>
      </header>

      {/* ── Two-Column Body ────────────────────────────────────────────────── */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Main Column (8 cols) */}
        <div className="lg:col-span-8 flex flex-col gap-6">
          {/* 1. Initial Approach Card */}
          <section className="p-6 rounded-xl border border-light-outline-variant bg-light-surface-container-lowest flex flex-col gap-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <FileEdit size={20} className="text-light-on-surface-variant" />
                <h2
                  className="text-[20px] font-semibold text-light-on-surface"
                  style={{ fontFamily: 'var(--font-display)' }}
                >
                  Initial Approach
                </h2>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="px-2 py-0.5 rounded-xs bg-light-surface-container-low border border-light-outline-variant text-light-on-surface font-mono text-[13px]">
                  Time: {initial.timeComplexity || '—'}
                </span>
                <span className="px-2 py-0.5 rounded-xs bg-light-surface-container-low border border-light-outline-variant text-light-on-surface font-mono text-[13px]">
                  Space: {initial.spaceComplexity || '—'}
                </span>
              </div>
            </div>

            <p className="text-sm leading-relaxed text-light-on-surface whitespace-pre-wrap max-w-prose">
              {initial.description || (
                <span className="italic text-light-outline">
                  No initial approach description recorded.
                </span>
              )}
            </p>

            {initial.mainDifficulty && (
              <div className="p-4 rounded-lg border border-light-outline-variant bg-light-primary-container/50 flex items-start gap-2.5">
                <AlertTriangle size={18} className="text-light-primary shrink-0 mt-0.5" />
                <div className="flex flex-col gap-1">
                  <span className="text-xs font-semibold uppercase tracking-[0.8px] text-light-on-primary-container">
                    MAIN DIFFICULTY
                  </span>
                  <p className="text-sm text-light-on-surface leading-relaxed whitespace-pre-wrap">
                    {initial.mainDifficulty}
                  </p>
                </div>
              </div>
            )}

            <DriveLinkPill label="INITIAL NOTES" url={initialNotes} />
          </section>

          {/* 2. Improved Solution Card */}
          <section
            className={`p-6 rounded-xl border bg-light-surface-container-lowest flex flex-col gap-4 ${
              improved.reviewed ? 'border-light-secondary/40' : 'border-light-outline-variant'
            }`}
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Sparkles size={20} className="text-light-secondary" />
                <h2
                  className="text-[20px] font-semibold text-light-on-surface"
                  style={{ fontFamily: 'var(--font-display)' }}
                >
                  Improved Solution
                </h2>
              </div>
              {improved.reviewed && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="px-2 py-0.5 rounded-xs bg-light-secondary-container text-light-on-secondary-container font-mono text-[13px]">
                    Time: {improved.timeComplexity || '—'}
                  </span>
                  <span className="px-2 py-0.5 rounded-xs bg-light-secondary-container text-light-on-secondary-container font-mono text-[13px]">
                    Space: {improved.spaceComplexity || '—'}
                  </span>
                </div>
              )}
            </div>

            {improved.reviewed ? (
              <>
                <p className="text-sm leading-relaxed text-light-on-surface whitespace-pre-wrap max-w-prose">
                  {improved.description || (
                    <span className="italic text-light-outline">
                      No improved solution description recorded.
                    </span>
                  )}
                </p>

                {keyInsight && (
                  <div className="p-4 rounded-lg border border-light-secondary/30 bg-light-secondary-container/60 flex items-start gap-2.5">
                    <Lightbulb size={18} className="text-light-secondary shrink-0 mt-0.5" />
                    <div className="flex flex-col gap-1">
                      <span className="text-xs font-semibold uppercase tracking-[0.8px] text-light-on-secondary-container">
                        KEY INSIGHT
                      </span>
                      <p className="text-sm text-light-on-surface leading-relaxed whitespace-pre-wrap">
                        {keyInsight}
                      </p>
                    </div>
                  </div>
                )}

                <DriveLinkPill label="IMPROVED NOTES" url={improvedNotes} />
              </>
            ) : (
              <div className="py-4 text-sm text-light-on-surface-variant">
                Not yet reviewed. Click{' '}
                <button
                  type="button"
                  onClick={() => navigate(`/problems/${id}/edit`)}
                  className="font-semibold text-light-secondary hover:underline cursor-pointer"
                >
                  Edit Problem
                </button>{' '}
                to log an optimal solution and key insight.
              </div>
            )}
          </section>

          {/* 3. Mistakes Tagged */}
          <section className="p-6 rounded-xl border border-light-outline-variant bg-light-surface-container-lowest flex flex-col gap-4">
            <div className="flex items-center justify-between gap-2">
              <h2
                className="text-[20px] font-semibold text-light-on-surface"
                style={{ fontFamily: 'var(--font-display)' }}
              >
                Mistakes Tagged
              </h2>
              <span className="font-mono text-[13px] text-light-on-surface-variant tabular-nums">
                {mistakes.length} tagged
              </span>
            </div>

            {mistakes.length > 0 ? (
              <div className="flex flex-wrap items-center gap-2">
                {mistakes.map((m, idx) => (
                  <span
                    key={m}
                    className={`inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full border text-sm font-semibold ${
                      idx === 0
                        ? 'border-light-primary/30 bg-light-primary-container text-light-on-primary-container'
                        : 'border-light-outline-variant bg-light-surface-container-low text-light-on-surface'
                    }`}
                  >
                    {idx === 0 && <AlertCircle size={15} />}
                    <span>{m}</span>
                  </span>
                ))}
              </div>
            ) : (
              <p className="text-sm text-light-outline italic">
                No mistake categories flagged for this problem.
              </p>
            )}
          </section>
        </div>

        {/* Right Rail (4 cols) */}
        <aside className="lg:col-span-4 flex flex-col gap-6">
          <section className="p-6 rounded-xl border border-light-outline-variant bg-light-surface-container-lowest flex flex-col gap-4">
            <div className="flex items-center justify-between gap-2">
              <h2
                className="text-[20px] font-semibold text-light-on-surface"
                style={{ fontFamily: 'var(--font-display)' }}
              >
                Revision Schedule &amp; History
              </h2>
              <RotateCcw size={18} className="text-light-secondary shrink-0" />
            </div>

            {/* next_revision_at summary */}
            <div className="p-4 rounded-lg bg-light-surface-container-low border border-light-outline-variant flex items-center justify-between gap-2">
              <div className="flex flex-col gap-0.5 min-w-0">
                <span className="text-xs font-semibold uppercase tracking-[0.8px] text-light-on-surface-variant">
                  NEXT REVISION
                </span>
                <span
                  className={`font-mono text-[13px] tabular-nums ${
                    overdueDays > 0 || isDueToday ? 'text-light-primary font-semibold' : 'text-light-on-surface'
                  }`}
                >
                  {nextDate
                    ? `${nextDate}${overdueDays > 0 ? ` (Overdue ${overdueDays}d)` : isDueToday ? ' (Today)' : ''}`
                    : 'Not scheduled'}
                </span>
              </div>
              {nextDate && (
                <span
                  className={`px-2 py-0.5 rounded-xs text-xs font-semibold uppercase tracking-[0.8px] shrink-0 ${
                    overdueDays > 0 || isDueToday
                      ? 'bg-light-primary-container text-light-on-primary-container'
                      : 'bg-light-secondary-container text-light-on-secondary-container'
                  }`}
                >
                  {overdueDays > 0 || isDueToday ? 'DUE' : 'SCHEDULED'}
                </span>
              )}
            </div>

            {/* Chronological revisions log */}
            <div className="flex flex-col gap-2.5">
              <span className="text-xs font-semibold uppercase tracking-[0.8px] text-light-on-surface-variant">
                REVISIONS LOG
              </span>
              {revisionHistory.length === 0 ? (
                <p className="text-sm text-light-outline italic">
                  No revisions recorded yet. Practice this problem from the Revision Center when due.
                </p>
              ) : (
                <ol className="flex flex-col gap-4 border-l border-light-outline-variant pl-4">
                  {revisionHistory.map((rev, index) => {
                    const isGood =
                      rev.result === 'Remembered' || rev.result === 'Solved Independently';
                    const isWarn =
                      rev.result === 'Partially Remembered' || rev.result === 'Solved With Hint';

                    return (
                      <li key={rev.id || index} className="flex flex-col gap-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-sm font-semibold text-light-on-surface">
                            {rev.result}
                          </span>
                          <span
                            className={`px-1.5 py-0.5 rounded-xs text-[11px] font-semibold uppercase tracking-[0.6px] ${
                              isGood
                                ? 'bg-light-secondary-container text-light-on-secondary-container'
                                : isWarn
                                  ? 'bg-light-primary-container text-light-on-primary-container'
                                  : 'bg-light-surface-container text-light-on-surface'
                            }`}
                          >
                            Completed
                          </span>
                        </div>
                        <span className="font-mono text-[12px] text-light-on-surface-variant tabular-nums">
                          {rev.date}
                        </span>
                        {rev.notes && (
                          <p className="text-sm text-light-on-surface-variant leading-relaxed whitespace-pre-wrap">
                            {rev.notes}
                          </p>
                        )}
                      </li>
                    );
                  })}
                </ol>
              )}
            </div>
          </section>
        </aside>
      </div>

      {/* ── Delete Confirmation Modal ──────────────────────────────────────── */}
      <ConfirmModal
        isOpen={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        onConfirm={handleDelete}
        title="Delete Problem"
        message={`Are you sure you want to permanently delete "${problem.title}"? All associated revision history will be removed.`}
        confirmLabel={deleting ? 'Deleting…' : 'Delete'}
        danger
      />
    </div>
  );
}
