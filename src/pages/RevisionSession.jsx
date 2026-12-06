import { useState, useEffect, useRef, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowLeft, Clock, Play, Pause, RotateCcw, CheckCircle2,
  ExternalLink, ChevronRight, Eye, EyeOff, Sparkles, AlertCircle,
  HelpCircle, Check, X, Award
} from 'lucide-react';
import { problemService } from '../services/problemService';
import { useTimer } from '../context/TimerContext';
import { DifficultyBadge, StatusBadge } from '../components/Badges';
import { Button, Textarea } from '../components/FormControls';
import { Card, CardBody } from '../components/Card';
import { LoadingState, ErrorState } from '../components/States';
import { ConfirmModal } from '../components/Modal';

export default function RevisionSession() {
  const navigate = useNavigate();
  const { mode, seconds, isRunning, start, pause, reset, setTimerMode, setCustomDuration } = useTimer() || {};

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [problemsQueue, setProblemsQueue] = useState([]);
  const [initialCount, setInitialCount] = useState(0);
  const [currentIndex, setCurrentIndex] = useState(0);

  // Active problem detail (includes approaches, mistakes, etc.)
  const [activeProblemDetail, setActiveProblemDetail] = useState(null);
  const [loadingDetail, setLoadingDetail] = useState(false);

  // Active recall note
  const [recallNote, setRecallNote] = useState('');
  const [isRevealed, setIsRevealed] = useState(false);

  // Submitting attempt
  const [submitting, setSubmitting] = useState(false);
  const [lastResult, setLastResult] = useState(null); // { nextRevisionDate, reason, graduated }
  const [retireConfirmOpen, setRetireConfirmOpen] = useState(false);
  const [retiring, setRetiring] = useState(false);
  const [toastMessage, setToastMessage] = useState(null);

  // Session summary stats
  const [sessionCompleted, setSessionCompleted] = useState(false);
  const [sessionSummary, setSessionSummary] = useState({
    solvedIndependently: 0,
    solvedWithHint: 0,
    reviewedSolution: 0,
    unableToSolve: 0,
    totalMinutes: 0,
    startTime: Date.now(),
  });

  // Load planned revisions from server
  const loadSessionPlan = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const plan = await problemService.getRevisionPlan();
      // Combine planned and later items (or just planned if preferred; here plan.planned is today's targeted reviews)
      const queue = plan.planned && plan.planned.length > 0 ? plan.planned : (plan.later || []);
      setProblemsQueue(queue);
      setInitialCount(queue.length);
      setCurrentIndex(0);
      if (queue.length === 0) {
        setSessionCompleted(true);
      }
    } catch (err) {
      setError(err.message || 'Failed to load revision plan.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadSessionPlan();
  }, [loadSessionPlan]);

  // When active problem changes, fetch full details (approaches, notes, mistakes)
  const currentProblem = problemsQueue[currentIndex];

  useEffect(() => {
    if (!currentProblem) return;
    setLoadingDetail(true);
    setIsRevealed(false);
    setRecallNote('');
    setLastResult(null);

    problemService.getById(currentProblem.id)
      .then((detail) => {
        setActiveProblemDetail(detail);
      })
      .catch(() => {
        // Fallback to basic currentProblem info
        setActiveProblemDetail(currentProblem);
      })
      .finally(() => {
        setLoadingDetail(false);
      });
  }, [currentProblem]);

  // Format seconds into MM:SS
  const formatTime = (secs) => {
    const m = Math.floor(secs / 60);
    const s = secs % 60;
    return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  };

  // Keyboard shortcuts (1, 2, 3 for outcomes)
  useEffect(() => {
    const handleKeyDown = (e) => {
      // Don't trigger if user is typing in textarea or input
      if (['TEXTAREA', 'INPUT'].includes(e.target.tagName)) return;
      if (submitting || lastResult || !isRevealed) return;

      if (e.key === '1') {
        handleOutcome('Solved Independently');
      } else if (e.key === '2') {
        handleOutcome('Solved With Hint');
      } else if (e.key === '3') {
        handleOutcome('Reviewed The Solution');
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [submitting, lastResult, isRevealed]);

  // Handle outcome recording
  const handleOutcome = async (outcome) => {
    if (!currentProblem || submitting) return;
    setSubmitting(true);

    try {
      const res = await problemService.recordRevision(currentProblem.id, {
        result: outcome,
        recallNote: recallNote || undefined,
      });

      // Update session summary
      setSessionSummary((prev) => {
        const next = { ...prev };
        if (outcome === 'Solved Independently') next.solvedIndependently++;
        else if (outcome === 'Solved With Hint') next.solvedWithHint++;
        else if (outcome === 'Reviewed The Solution') next.reviewedSolution++;
        else next.unableToSolve++;
        return next;
      });

      setLastResult({
        graduated: Boolean(res.graduated),
        nextRevisionDate: res.nextRevisionDate || res.revision?.nextRevisionDate || null,
        reason: res.reason || res.revision?.reason || 'Scheduled',
      });

      if (res.graduated) {
        setToastMessage(`Mastered "${currentProblem.title}"! ${res.reason || ''}`.trim());
        setTimeout(() => setToastMessage(null), 5000);
      }
    } catch (err) {
      alert(err.message || 'Failed to record outcome.');
    } finally {
      setSubmitting(false);
    }
  };

  // Stop revising active problem
  const handleConfirmRetire = async () => {
    if (!currentProblem) return;
    setRetiring(true);
    try {
      await problemService.retireProblem(currentProblem.id);
      const removedTitle = currentProblem.title;
      setRetireConfirmOpen(false);
      setToastMessage(`Stopped revising "${removedTitle}". You can resume anytime from Library.`);
      setTimeout(() => setToastMessage(null), 5000);
      if (currentIndex + 1 < problemsQueue.length) {
        setCurrentIndex((prev) => prev + 1);
      } else {
        const totalElapsedMinutes = Math.max(1, Math.round((Date.now() - sessionSummary.startTime) / 60000));
        setSessionSummary((prev) => ({ ...prev, totalMinutes: totalElapsedMinutes }));
        setSessionCompleted(true);
      }
    } catch (err) {
      alert(err.message || 'Failed to stop revising problem.');
    } finally {
      setRetiring(false);
    }
  };

  // Advance to next problem in session
  const handleNextProblem = () => {
    if (currentIndex + 1 < problemsQueue.length) {
      setCurrentIndex((prev) => prev + 1);
    } else {
      // Session finished!
      const totalElapsedMinutes = Math.max(1, Math.round((Date.now() - sessionSummary.startTime) / 60000));
      setSessionSummary((prev) => ({ ...prev, totalMinutes: totalElapsedMinutes }));
      setSessionCompleted(true);
    }
  };

  if (loading) {
    return <LoadingState message="Preparing your personalized revision session..." />;
  }

  if (error) {
    return <ErrorState message={error} onRetry={loadSessionPlan} />;
  }

  // End of Session Summary screen
  if (sessionCompleted || problemsQueue.length === 0) {
    const totalAttempted =
      sessionSummary.solvedIndependently +
      sessionSummary.solvedWithHint +
      sessionSummary.reviewedSolution +
      sessionSummary.unableToSolve;

    return (
      <div className="max-w-xl mx-auto py-8 px-4">
        <Card className="text-center p-8 space-y-6">
          <div className="w-16 h-16 bg-emerald-100 text-emerald-600 rounded-full flex items-center justify-center mx-auto shadow-inner">
            <Award size={36} />
          </div>

          <div>
            <h1 className="text-2xl font-bold text-gray-900">Session Complete!</h1>
            <p className="text-sm text-gray-500 mt-1">
              {totalAttempted > 0
                ? `Great work! You reviewed ${totalAttempted} problem${totalAttempted === 1 ? '' : 's'} today.`
                : 'No reviews currently due in your session plan. You are completely caught up!'}
            </p>
          </div>

          {totalAttempted > 0 && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 py-2 text-left">
              <div className="bg-emerald-50 border border-emerald-100 p-3 rounded-xl">
                <span className="text-[11px] font-semibold text-emerald-700 block">Independent</span>
                <span className="text-xl font-bold text-emerald-900">{sessionSummary.solvedIndependently}</span>
              </div>
              <div className="bg-amber-50 border border-amber-100 p-3 rounded-xl">
                <span className="text-[11px] font-semibold text-amber-700 block">With Hint</span>
                <span className="text-xl font-bold text-amber-900">{sessionSummary.solvedWithHint}</span>
              </div>
              <div className="bg-indigo-50 border border-indigo-100 p-3 rounded-xl">
                <span className="text-[11px] font-semibold text-indigo-700 block">Reviewed Sol.</span>
                <span className="text-xl font-bold text-indigo-900">{sessionSummary.reviewedSolution}</span>
              </div>
              <div className="bg-gray-50 border border-gray-100 p-3 rounded-xl">
                <span className="text-[11px] font-semibold text-gray-600 block">Time Spent</span>
                <span className="text-xl font-bold text-gray-900">{sessionSummary.totalMinutes}m</span>
              </div>
            </div>
          )}

          <div className="pt-2 flex flex-col sm:flex-row gap-3 justify-center">
            <Button variant="secondary" onClick={() => navigate('/revision')}>
              Back to Revision Center
            </Button>
            <Button onClick={() => navigate('/library')}>
              Explore Problem Library
            </Button>
          </div>
        </Card>
      </div>
    );
  }

  const problemNumber = activeProblemDetail?.catalogId || activeProblemDetail?.problemUrl?.match(/problems\/([^\/]+)/)?.[1];
  const progressPercent = Math.round((currentIndex / initialCount) * 100);

  return (
    <div className="max-w-2xl mx-auto space-y-4 pb-16">
      {toastMessage && (
        <div role="status" className="fixed bottom-6 right-6 z-50 flex items-center gap-2 bg-emerald-600 text-white px-4 py-2.5 rounded-xl shadow-lg text-sm font-medium max-w-md">
          <CheckCircle2 size={16} className="shrink-0" />
          <span>{toastMessage}</span>
        </div>
      )}
      {/* Top Session Navigation & Progress Bar */}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <button
            onClick={() => navigate('/revision')}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-gray-500 hover:text-gray-900 transition-colors cursor-pointer"
          >
            <ArrowLeft size={16} /> Exit Session
          </button>

          {/* Integrated Focus Timer Display */}
          <div className="flex items-center gap-2 bg-white px-3 py-1 rounded-full border border-gray-200 shadow-2xs text-xs font-mono font-medium text-gray-700">
            <Clock size={14} className={isRunning ? 'text-indigo-600 animate-pulse' : 'text-gray-400'} />
            <span>{seconds != null ? formatTime(seconds) : '25:00'}</span>
            <button
              onClick={() => (isRunning ? pause?.() : start?.())}
              className="text-gray-500 hover:text-indigo-600 transition-colors ml-1"
              title={isRunning ? 'Pause Timer' : 'Start Timer'}
            >
              {isRunning ? <Pause size={13} /> : <Play size={13} />}
            </button>
          </div>

          <span className="text-xs font-semibold text-gray-600">
            {currentIndex + 1} of {initialCount}
          </span>
        </div>

        {/* Visual Progress Bar */}
        <div className="w-full bg-gray-200 h-1.5 rounded-full overflow-hidden">
          <div
            className="bg-indigo-600 h-full transition-all duration-300 rounded-full"
            style={{ width: `${progressPercent}%` }}
          />
        </div>
      </div>

      {/* Main Flashcard Card */}
      <Card className="shadow-sm border-gray-200">
        <CardBody className="p-5 sm:p-7 space-y-5">
          {/* Problem Header Information */}
          <div className="space-y-2">
            <div className="flex items-center gap-2 flex-wrap">
              <DifficultyBadge difficulty={currentProblem.difficulty} />
              {(activeProblemDetail?.status === 'Not Rated' || currentProblem.status === 'Not Rated') && (
                <StatusBadge status="Not Rated" />
              )}
              {activeProblemDetail?.sourceTrackerName && (
                <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium bg-indigo-50 text-indigo-700 border border-indigo-100">
                  From {activeProblemDetail.sourceTrackerName}
                </span>
              )}
              {currentProblem.isLeech && (
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 border border-rose-200">
                  Needs Attention
                </span>
              )}
              <span className="text-xs text-gray-400 font-mono">Stage {currentProblem.stage}</span>
            </div>

            <div className="flex items-start justify-between gap-3">
              <h2 className="text-lg sm:text-xl font-bold text-gray-900 leading-snug">
                {currentProblem.title}
              </h2>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => setRetireConfirmOpen(true)}
                  className="px-2.5 py-1 text-xs font-medium text-gray-500 hover:text-gray-800 bg-white hover:bg-gray-100 border border-gray-200 rounded-lg transition-colors cursor-pointer"
                  title="Stop revising this problem"
                >
                  Stop revising this
                </button>
                {currentProblem.problemUrl && (
                  <a
                    href={currentProblem.problemUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="shrink-0 p-1.5 text-gray-400 hover:text-indigo-600 hover:bg-gray-100 rounded-lg transition-colors"
                    title="Open Problem Link"
                  >
                    <ExternalLink size={18} />
                  </a>
                )}
              </div>
            </div>
          </div>

          {/* Active Recall Prompt Box */}
          <div className="bg-amber-50/60 border border-amber-200/80 rounded-xl p-4 space-y-2">
            <label className="text-xs font-bold text-amber-900 flex items-center gap-1.5">
              <Sparkles size={14} className="text-amber-600" />
              Active Recall: Write your approach in a line or two
            </label>
            <Textarea
              rows={2}
              value={recallNote}
              onChange={(e) => setRecallNote(e.target.value)}
              placeholder="e.g. Use hash map with complement lookup O(n) time, O(n) space..."
              className="text-xs bg-white border-amber-200 focus:border-amber-400"
            />
          </div>

          {/* Hidden/Revealed Section */}
          {!isRevealed ? (
            <div className="py-6 text-center border-t border-dashed border-gray-200">
              <Button
                variant="secondary"
                size="md"
                onClick={() => setIsRevealed(true)}
                className="inline-flex items-center gap-2 shadow-2xs font-semibold text-gray-800"
              >
                <Eye size={16} /> Reveal Solution & Details
              </Button>
              <p className="text-2xs text-gray-400 mt-2">
                Recall your approach first, then tap Reveal to verify your intuition.
              </p>
            </div>
          ) : (
            <div className="space-y-4 pt-3 border-t border-gray-100 animate-fade-in">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-gray-700 uppercase tracking-wider">
                  Saved Solution & Notes
                </span>
                <button
                  onClick={() => setIsRevealed(false)}
                  className="text-2xs font-semibold text-gray-400 hover:text-gray-600 flex items-center gap-1"
                >
                  <EyeOff size={12} /> Hide
                </button>
              </div>

              {/* Approaches Comparison */}
              <div className="bg-gray-50/80 rounded-xl p-4 border border-gray-100 space-y-3 text-xs">
                {activeProblemDetail?.initialApproach?.description ? (
                  <div>
                    <span className="font-semibold text-gray-700 block mb-0.5">Your Saved Approach:</span>
                    <p className="text-gray-600 whitespace-pre-wrap">{activeProblemDetail.initialApproach.description}</p>
                    {(activeProblemDetail.initialApproach.timeComplexity || activeProblemDetail.initialApproach.spaceComplexity) && (
                      <p className="text-2xs text-gray-500 mt-1 font-mono">
                        Time: {activeProblemDetail.initialApproach.timeComplexity || 'N/A'} | Space: {activeProblemDetail.initialApproach.spaceComplexity || 'N/A'}
                      </p>
                    )}
                  </div>
                ) : (
                  <p className="text-gray-400 italic">No previous approach notes recorded.</p>
                )}

                {/* Improved Solution Key Insight */}
                {activeProblemDetail?.improvedSolution?.keyInsight && (
                  <div className="pt-2 border-t border-gray-200/60">
                    <span className="font-semibold text-indigo-700 block mb-0.5">Key Insight:</span>
                    <p className="text-gray-700">{activeProblemDetail.improvedSolution.keyInsight}</p>
                  </div>
                )}

                {/* Mistakes */}
                {activeProblemDetail?.assessment?.mistakeCategories?.length > 0 && (
                  <div className="pt-2 border-t border-gray-200/60 flex items-center gap-1.5 flex-wrap">
                    <span className="text-gray-500 font-medium">Common Mistakes:</span>
                    {activeProblemDetail.assessment.mistakeCategories.map((m, idx) => (
                      <span key={idx} className="bg-red-50 text-red-700 text-2xs px-2 py-0.5 rounded border border-red-200">
                        {m}
                      </span>
                    ))}
                  </div>
                )}
              </div>

              {/* Outcome Selection Buttons or Next Step Feedback */}
              {!lastResult ? (
                <div className="space-y-3 pt-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-gray-700">How did you perform?</span>
                    <span className="text-2xs text-gray-400 hidden sm:inline">Shortcuts: 1, 2, 3</span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <button
                      onClick={() => handleOutcome('Solved Independently')}
                      disabled={submitting}
                      className="p-3 text-left rounded-xl border border-emerald-200 bg-emerald-50/50 hover:bg-emerald-100 hover:border-emerald-300 transition-all cursor-pointer disabled:opacity-50"
                    >
                      <div className="flex items-center justify-between mb-1">
                        <span className="text-xs font-bold text-emerald-800">1. Independent</span>
                        <Check size={14} className="text-emerald-600" />
                      </div>
                      <p className="text-2xs text-emerald-700">Solved without help</p>
                    </button>

                    <button
                      onClick={() => handleOutcome('Solved With Hint')}
                      disabled={submitting}
                      className="p-3 text-left rounded-xl border border-amber-200 bg-amber-50/50 hover:bg-amber-100 hover:border-amber-300 transition-all cursor-pointer disabled:opacity-50"
                    >
                      <div className="flex items-center justify-between mb-1">
                        <span className="text-xs font-bold text-amber-800">2. With Hint</span>
                        <HelpCircle size={14} className="text-amber-600" />
                      </div>
                      <p className="text-2xs text-amber-700">Needed a hint / nudge</p>
                    </button>

                    <button
                      onClick={() => handleOutcome('Reviewed The Solution')}
                      disabled={submitting}
                      className="p-3 text-left rounded-xl border border-indigo-200 bg-indigo-50/50 hover:bg-indigo-100 hover:border-indigo-300 transition-all cursor-pointer disabled:opacity-50"
                    >
                      <div className="flex items-center justify-between mb-1">
                        <span className="text-xs font-bold text-indigo-800">3. Reviewed Sol.</span>
                        <X size={14} className="text-indigo-600" />
                      </div>
                      <p className="text-2xs text-indigo-700">Looked up the solution</p>
                    </button>
                  </div>
                </div>
              ) : (
                /* Scheduled Feedback Card */
                <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-4 space-y-3 animate-fade-in">
                  <div className="flex items-start gap-2.5">
                    <CheckCircle2 size={18} className="text-emerald-600 shrink-0 mt-0.5" />
                    <div className="space-y-1 min-w-0">
                      <p className="text-xs font-bold text-emerald-900">
                        {lastResult.graduated
                          ? 'Graduated as Mastered!'
                          : `Scheduled for ${lastResult.nextRevisionDate}`}
                      </p>
                      <p className="text-xs text-emerald-700 italic">
                        {lastResult.reason}
                      </p>
                    </div>
                  </div>

                  <div className="flex justify-end pt-1">
                    <Button
                      size="sm"
                      onClick={handleNextProblem}
                      className="inline-flex items-center gap-1 font-semibold"
                    >
                      <span>Next Problem</span> <ChevronRight size={16} />
                    </Button>
                  </div>
                </div>
              )}
            </div>
          )}
        </CardBody>
      </Card>

      <ConfirmModal
        isOpen={retireConfirmOpen}
        onClose={() => setRetireConfirmOpen(false)}
        onConfirm={handleConfirmRetire}
        title="Stop Revising Problem"
        message={`Stop revising "${currentProblem.title}"? It will be excluded from upcoming sessions until you click "Resume revising" in your Problem Library.`}
        confirmLabel={retiring ? 'Stopping...' : 'Stop revising this'}
      />
    </div>
  );
}
