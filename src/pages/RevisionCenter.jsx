import { useState, useEffect, useCallback, useMemo } from 'react';
import {
  RotateCcw, AlertTriangle, Clock, CheckCircle2,
  Calendar, ArrowRight, ExternalLink, Sparkles, Filter,
  Flame, Archive, ChevronDown, ChevronUp, History, Play,
  TrendingDown, TrendingUp, Shuffle, Moon, Search, X
} from 'lucide-react';
import {
  ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid, Legend
} from 'recharts';
import { problemService, settingsService } from '../services/problemService';
import { Card, CardHeader, CardBody } from '../components/Card';
import { DifficultyBadge, StatusBadge, TopicTag } from '../components/Badges';
import { LoadingState, ErrorState } from '../components/States';
import { Modal, ConfirmModal } from '../components/Modal';
import { Button, Select, Textarea, Input } from '../components/FormControls';
import { useNavigate } from 'react-router-dom';

function getLocalDateInTz(tz = 'UTC', date = new Date()) {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(date);
  } catch {
    return new Date(date).toISOString().slice(0, 10);
  }
}

function addDaysLocal(dateStr, n) {
  const [y, m, d] = dateStr.slice(0, 10).split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + n));
  return dt.toISOString().slice(0, 10);
}

const REVISION_OUTCOMES = [
  { value: 'Solved Independently', label: 'Solved independently — advance to next interval' },
  { value: 'Solved With Hint', label: 'Solved with a hint — use shorter interval' },
  { value: 'Reviewed The Solution', label: 'Reviewed the solution — early retry needed' },
  { value: 'Unable To Solve', label: 'Unable to solve — reset to initial interval' },
];

function RevisionRow({
  problem,
  todayStr,
  onRecord,
  onSnooze,
  onRetire,
  onUnretire,
  onReschedule,
}) {
  const navigate = useNavigate();
  const nextDate = problem.assessment?.nextRevisionDate || problem.nextRevisionAt;
  const isOverdue = nextDate && nextDate < todayStr;
  const isLeech = problem.isLeech;
  const isRetired = problem.revisionStatus === 'retired';
  const lastReason = problem.lastReason || problem.revisionHistory?.[0]?.reason;

  return (
    <div className="flex flex-col sm:flex-row sm:items-center justify-between p-4 hover:bg-gray-50/80 transition-colors gap-3">
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 flex-wrap">
          <button
            className="text-sm font-semibold text-gray-900 hover:text-indigo-600 text-left truncate cursor-pointer transition-colors"
            onClick={() => navigate(`/problems/${problem.id}`)}
          >
            {problem.title}
          </button>
          <DifficultyBadge difficulty={problem.difficulty} />
          {problem.status === 'Not Rated' && <StatusBadge status={problem.status} />}
          {problem.sourceTrackerName && (
            <span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-100">
              From {problem.sourceTrackerName}
            </span>
          )}
          {isLeech && (
            <span
              className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 border border-rose-200"
              title="Leech: 3+ lapses in recent attempts"
            >
              <Flame size={11} /> Needs Attention
            </span>
          )}
          {isRetired && (
            <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-gray-100 text-gray-600 border border-gray-200">
              Retired
            </span>
          )}
        </div>

        <div className="flex items-center gap-2 mt-1.5 text-xs text-gray-500 flex-wrap">
          <span>{problem.platform}</span>
          <span>•</span>
          <span>Stage {problem.assessment?.confidenceRating || problem.stage || 1}</span>
          {problem.ease != null && (
            <>
              <span>•</span>
              <span className="text-gray-700 font-medium">Ease {parseFloat(problem.ease).toFixed(2)}</span>
            </>
          )}
          <span>•</span>
          <span className={`inline-flex items-center gap-1 font-medium ${isOverdue ? 'text-red-600' : 'text-gray-600'}`}>
            <Calendar size={12} />
            Due: {nextDate || 'Not scheduled'}
            {isOverdue && <span className="bg-red-50 text-red-700 px-1.5 py-0.2 rounded text-[11px]">Overdue</span>}
          </span>
        </div>

        {lastReason && (
          <p className="text-[11px] text-gray-500 italic mt-1 bg-gray-50 px-2 py-0.5 rounded border border-gray-100 inline-block">
            {lastReason}
          </p>
        )}
      </div>

      <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
        {!isRetired ? (
          <>
            {/* Snooze button dropdown trigger */}
            <button
              onClick={() => onSnooze(problem)}
              className="px-2.5 py-1.5 text-xs text-amber-700 hover:text-amber-900 bg-amber-50 hover:bg-amber-100 rounded-lg border border-amber-200 transition-colors cursor-pointer flex items-center gap-1"
              title="Snooze revision"
            >
              <Moon size={13} /> Snooze
            </button>
            <button
              type="button"
              onClick={() => onRetire(problem)}
              className="px-2.5 py-1.5 text-xs font-medium text-gray-600 hover:text-gray-900 bg-white hover:bg-gray-100 rounded-lg border border-gray-200 transition-colors cursor-pointer"
              title="Stop revising this problem"
            >
              Stop revising this
            </button>
            <Button size="sm" onClick={() => onRecord(problem)}>
              Record Outcome
            </Button>
          </>
        ) : (
          <button
            type="button"
            onClick={() => onUnretire(problem)}
            className="px-3 py-1.5 text-xs font-semibold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 rounded-lg border border-indigo-200 transition-colors cursor-pointer"
          >
            Resume revising
          </button>
        )}
      </div>
    </div>
  );
}

export default function RevisionCenter() {
  const navigate = useNavigate();

  // Active Tab: 'plan' | 'overdue' | 'upcoming' | 'leeches' | 'all'
  const [activeTab, setActiveTab] = useState('plan');

  const [problems, setProblems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [userTz, setUserTz] = useState('UTC');
  const [todayStr, setTodayStr] = useState(() => getLocalDateInTz('UTC'));

  // Filters & Search
  const [searchQuery, setSearchQuery] = useState('');
  const [filterDiff, setFilterDiff] = useState('');
  const [filterTopic, setFilterTopic] = useState('');
  const [filterSource, setFilterSource] = useState('all');
  const [allTopics, setAllTopics] = useState([]);

  // Daily revision plan state
  const [plan, setPlan] = useState(null);
  const [planLoading, setPlanLoading] = useState(false);
  const [showLater, setShowLater] = useState(false);

  // Insights State (Weak topics & Revision streak)
  const [insights, setInsights] = useState(null);

  // 14-Day Forecast State
  const [forecastData, setForecastData] = useState([]);
  const [forecastLoading, setForecastLoading] = useState(false);

  // Snooze Modal
  const [snoozeTarget, setSnoozeTarget] = useState(null);
  const [snoozeOption, setSnoozeOption] = useState('tomorrow');
  const [savingSnooze, setSavingSnooze] = useState(false);

  // Rebalance Overdue Modal
  const [rebalanceModalOpen, setRebalanceModalOpen] = useState(false);
  const [rebalancePreview, setRebalancePreview] = useState(null);
  const [loadingRebalance, setLoadingRebalance] = useState(false);
  const [applyingRebalance, setApplyingRebalance] = useState(false);

  // Record Outcome Modal
  const [recordTarget, setRecordTarget] = useState(null);
  const [revOutcome, setRevOutcome] = useState('Solved Independently');
  const [revNotes, setRevNotes] = useState('');
  const [revTimeTaken, setRevTimeTaken] = useState('');
  const [savingRecord, setSavingRecord] = useState(false);

  // Reschedule Modal
  const [rescheduleTarget, setRescheduleTarget] = useState(null);
  const [rescheduleDate, setRescheduleDate] = useState('');
  const [savingReschedule, setSavingReschedule] = useState(false);

  // Toast & Confirm Stop Revising
  const [toastMessage, setToastMessage] = useState(null);
  const [retireTarget, setRetireTarget] = useState(null);
  const [retiring, setRetiring] = useState(false);

  // Fetch settings & topics
  useEffect(() => {
    settingsService.get().then((st) => {
      const tz = st.timezone || (typeof Intl !== 'undefined' ? Intl.DateTimeFormat().resolvedOptions().timeZone : 'UTC');
      setUserTz(tz);
      setTodayStr(getLocalDateInTz(tz));
    }).catch(() => {});

    problemService.getTopics().then((ts) => {
      if (Array.isArray(ts)) setAllTopics(ts);
    }).catch(() => {});
  }, []);

  const refreshToday = useCallback(() => {
    setTodayStr(getLocalDateInTz(userTz));
  }, [userTz]);

  useEffect(() => {
    const handleFocus = () => refreshToday();
    window.addEventListener('focus', handleFocus);
    return () => window.removeEventListener('focus', handleFocus);
  }, [refreshToday]);

  // Load Revision Plan, Insights & Forecast
  const loadSupplementaryData = useCallback(() => {
    setPlanLoading(true);
    problemService.getRevisionPlan()
      .then((data) => setPlan(data))
      .catch(() => {})
      .finally(() => setPlanLoading(false));

    problemService.getRevisionInsights()
      .then((data) => setInsights(data))
      .catch(() => {});

    setForecastLoading(true);
    problemService.getRevisionForecast()
      .then((data) => {
        if (data?.forecast) setForecastData(data.forecast);
      })
      .catch(() => {})
      .finally(() => setForecastLoading(false));
  }, []);

  const load = useCallback(() => {
    setLoading(true);
    setError(null);
    problemService.getAll()
      .then((ps) => {
        setProblems(ps.filter((p) => p.assessment?.nextRevisionDate));
        loadSupplementaryData();
      })
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, [loadSupplementaryData]);

  useEffect(() => { load(); }, [load]);

  // Filtered problems computation
  const filteredProblems = useMemo(() => {
    return problems.filter((p) => {
      if (filterDiff && p.difficulty !== filterDiff) return false;
      if (filterTopic && !p.topics?.includes(filterTopic)) return false;
      if (filterSource !== 'all') {
        const src = p.source || 'manual';
        if (src !== filterSource) return false;
      }
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const matchTitle = p.title?.toLowerCase().includes(q);
        const matchTopic = p.topics?.some((t) => t.toLowerCase().includes(q));
        if (!matchTitle && !matchTopic) return false;
      }
      return true;
    });
  }, [problems, filterDiff, filterTopic, filterSource, searchQuery]);

  // Categorize
  const { overdueList, dueTodayList, upcomingList, leechList, allActiveList } = useMemo(() => {
    const active = filteredProblems.filter((p) => p.revisionStatus !== 'retired');
    const overdue = active.filter((p) => p.assessment?.nextRevisionDate && p.assessment.nextRevisionDate < todayStr);
    const dueToday = active.filter((p) => p.assessment?.nextRevisionDate === todayStr);
    const upcoming = active.filter((p) => p.assessment?.nextRevisionDate && p.assessment.nextRevisionDate > todayStr);
    const leeches = active.filter((p) => p.isLeech);

    return {
      overdueList: overdue,
      dueTodayList: dueToday,
      upcomingList: upcoming,
      leechList: leeches,
      allActiveList: active,
    };
  }, [filteredProblems, todayStr]);

  // Actions
  const handleOpenRecord = (problem) => {
    setRecordTarget(problem);
    setRevOutcome('Solved Independently');
    setRevNotes('');
    setRevTimeTaken(problem.timeTaken ? String(problem.timeTaken) : '');
  };

  const handleSaveRevision = async () => {
    if (!recordTarget) return;
    setSavingRecord(true);
    try {
      const res = await problemService.recordRevision(recordTarget.id, {
        date: todayStr,
        result: revOutcome,
        notes: revNotes,
        timeTaken: revTimeTaken ? parseInt(revTimeTaken, 10) : undefined,
      });

      if (res?.graduated) {
        setToastMessage(`Mastered "${recordTarget.title}"! ${res.reason || 'Retired from revision schedule.'}`);
        setTimeout(() => setToastMessage(null), 6000);
      } else if (res?.revision?.reason) {
        setToastMessage(res.revision.reason);
        setTimeout(() => setToastMessage(null), 6000);
      }
      setRecordTarget(null);
      load();
    } catch (err) {
      alert(err.message || 'Failed to save revision.');
    } finally {
      setSavingRecord(false);
    }
  };

  // Snooze
  const handleOpenSnooze = (problem) => {
    setSnoozeTarget(problem);
    setSnoozeOption('tomorrow');
  };

  const handleApplySnooze = async () => {
    if (!snoozeTarget) return;
    setSavingSnooze(true);
    try {
      const res = await problemService.snoozeProblem(snoozeTarget.id, snoozeOption);
      setToastMessage(res.message || `Snoozed until ${res.nextRevisionDate}`);
      setTimeout(() => setToastMessage(null), 5000);
      setSnoozeTarget(null);
      load();
    } catch (err) {
      alert(err.message || 'Failed to snooze problem.');
    } finally {
      setSavingSnooze(false);
    }
  };

  // Retire / Resume
  const handleRetire = (problem) => {
    setRetireTarget(problem);
  };

  const handleConfirmRetire = async () => {
    if (!retireTarget) return;
    setRetiring(true);
    try {
      await problemService.retireProblem(retireTarget.id);
      setToastMessage(`Stopped revising "${retireTarget.title}". You can resume anytime from Library.`);
      setTimeout(() => setToastMessage(null), 5000);
      setRetireTarget(null);
      load();
    } catch (err) {
      alert(err.message || 'Failed to stop revising problem.');
    } finally {
      setRetiring(false);
    }
  };

  const handleUnretire = async (problem) => {
    try {
      const res = await problemService.resumeProblem(problem.id);
      setToastMessage(
        res?.nextRevisionDate
          ? `"${problem.title}" resumed — next review scheduled for ${res.nextRevisionDate}.`
          : `"${problem.title}" restored to active schedule.`
      );
      setTimeout(() => setToastMessage(null), 5000);
      load();
    } catch (err) {
      alert(err.message || 'Failed to resume revising.');
    }
  };

  // Reschedule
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
      load();
    } catch (err) {
      alert(err.message || 'Failed to reschedule.');
    } finally {
      setSavingReschedule(false);
    }
  };

  // Rebalance Overdue Modal
  const handleOpenRebalanceModal = async () => {
    setRebalanceModalOpen(true);
    setLoadingRebalance(true);
    try {
      const preview = await problemService.rebalanceOverdue(false);
      setRebalancePreview(preview);
    } catch (err) {
      alert(err.message || 'Failed to load rebalance preview.');
    } finally {
      setLoadingRebalance(false);
    }
  };

  const handleApplyRebalance = async () => {
    setApplyingRebalance(true);
    try {
      const res = await problemService.rebalanceOverdue(true);
      setToastMessage(res.message);
      setTimeout(() => setToastMessage(null), 6000);
      setRebalanceModalOpen(false);
      load();
    } catch (err) {
      alert(err.message || 'Failed to apply rebalance.');
    } finally {
      setApplyingRebalance(false);
    }
  };

  if (loading) return <LoadingState message="Loading Revision Center..." />;
  if (error) return <ErrorState message={error} onRetry={load} />;

  return (
    <div className="space-y-6 pb-12">
      {/* Header & Session Launcher */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-gray-900">Revision Center</h1>
          <p className="text-xs sm:text-sm text-gray-500 mt-0.5">
            Mobile-first spaced repetition engine to retain DSA problem patterns and intuitive solutions
          </p>
        </div>

        <div className="flex items-center gap-2">
          {overdueList.length > 0 && (
            <Button
              variant="secondary"
              size="sm"
              onClick={handleOpenRebalanceModal}
              className="inline-flex items-center gap-1.5 text-xs text-amber-800 bg-amber-50 hover:bg-amber-100 border-amber-200"
            >
              <Shuffle size={14} /> Rebalance Overdue ({overdueList.length})
            </Button>
          )}

          <Button
            size="md"
            onClick={() => navigate('/revision/session')}
            className="inline-flex items-center gap-2 font-semibold shadow-sm w-full sm:w-auto justify-center"
          >
            <Play size={16} fill="currentColor" /> Start Review Session
          </Button>
        </div>
      </div>

      {/* Toast Feedback */}
      {toastMessage && (
        <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-xl flex items-center justify-between gap-3 text-sm text-emerald-800 shadow-sm animate-fade-in">
          <div className="flex items-center gap-2">
            <CheckCircle2 size={18} className="text-emerald-600 shrink-0" />
            <span>{toastMessage}</span>
          </div>
          <button
            onClick={() => setToastMessage(null)}
            className="text-xs font-semibold text-emerald-700 hover:text-emerald-900 underline"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* ── Insight Cards ── */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {/* Revision Streak Card */}
        <div className="p-4 bg-white border border-gray-100 rounded-xl shadow-2xs flex items-center justify-between">
          <div>
            <span className="text-xs font-medium text-gray-500 uppercase tracking-wider block">
              Active Revision Streak
            </span>
            <div className="flex items-baseline gap-2 mt-1">
              <span className="text-2xl font-black text-indigo-600">
                {insights?.revisionStreak || 0}
              </span>
              <span className="text-xs font-semibold text-gray-500">consecutive day(s)</span>
            </div>
            <p className="text-2xs text-gray-400 mt-1">
              {insights?.daysUntilNextReview != null && insights.daysUntilNextReview > 0
                ? `Next scheduled review in ${insights.daysUntilNextReview} day${insights.daysUntilNextReview === 1 ? '' : 's'}`
                : 'Reviews active and on track for today'}
            </p>
          </div>
          <div className="p-3 bg-indigo-50 text-indigo-600 rounded-xl">
            <RotateCcw size={24} />
          </div>
        </div>

        {/* Weak Topics Card (Last 60 Days) */}
        <div className="p-4 bg-white border border-gray-100 rounded-xl shadow-2xs flex flex-col justify-between">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-medium text-gray-500 uppercase tracking-wider flex items-center gap-1.5">
              <TrendingDown size={14} className="text-rose-500" />
              Weak Topics (Last 60 Days)
            </span>
            <span className="text-2xs text-gray-400">≥5 attempts</span>
          </div>

          {insights?.weakTopics?.length > 0 ? (
            <div className="flex items-center gap-1.5 flex-wrap">
              {insights.weakTopics.slice(0, 4).map((wt) => (
                <button
                  key={wt.topic}
                  onClick={() => {
                    setFilterTopic(wt.topic);
                    setActiveTab('all');
                  }}
                  className="px-2 py-1 rounded-lg text-xs font-semibold bg-rose-50 text-rose-700 hover:bg-rose-100 border border-rose-200 transition-colors flex items-center gap-1 cursor-pointer"
                  title={`${wt.weakAttempts}/${wt.totalAttempts} reviews needed hints or solution (${wt.weakRate}%). Click to filter.`}
                >
                  <span>{wt.topic}</span>
                  <span className="text-2xs opacity-75">{wt.weakRate}%</span>
                </button>
              ))}
            </div>
          ) : (
            <p className="text-xs text-gray-400 italic py-1">
              No weak topics identified with ≥5 attempts in the last 60 days. Good retention!
            </p>
          )}
        </div>
      </div>

      {/* ── Search & Filter Controls ── */}
      <div className="bg-white p-3.5 rounded-xl border border-gray-200 shadow-2xs flex flex-col sm:flex-row gap-3 items-center">
        <div className="relative flex-1 w-full">
          <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
          <input
            type="text"
            placeholder="Search reviews by problem title or topic..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full pl-9 pr-8 py-1.5 text-xs rounded-lg border border-gray-200 focus:outline-none focus:ring-1 focus:ring-indigo-500"
          />
          {searchQuery && (
            <button
              onClick={() => setSearchQuery('')}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600"
            >
              <X size={14} />
            </button>
          )}
        </div>

        <div className="flex items-center gap-2 w-full sm:w-auto flex-wrap sm:flex-nowrap">
          <select
            value={filterDiff}
            onChange={(e) => setFilterDiff(e.target.value)}
            className="text-xs px-2.5 py-1.5 rounded-lg border border-gray-200 bg-white text-gray-700 focus:outline-none"
          >
            <option value="">All Difficulties</option>
            <option value="Easy">Easy</option>
            <option value="Medium">Medium</option>
            <option value="Hard">Hard</option>
          </select>

          <select
            value={filterTopic}
            onChange={(e) => setFilterTopic(e.target.value)}
            className="text-xs px-2.5 py-1.5 rounded-lg border border-gray-200 bg-white text-gray-700 focus:outline-none"
          >
            <option value="">All Topics</option>
            {allTopics.map((t) => (
              <option key={t} value={t}>{t}</option>
            ))}
          </select>

          <select
            value={filterSource}
            onChange={(e) => setFilterSource(e.target.value)}
            className="text-xs px-2.5 py-1.5 rounded-lg border border-gray-200 bg-white text-gray-700 focus:outline-none"
          >
            <option value="all">All Sources</option>
            <option value="manual">Manual</option>
            <option value="tracker">Tracker</option>
          </select>
        </div>
      </div>

      {/* ── Navigation Tabs ── */}
      <div className="border-b border-gray-200">
        <nav className="flex space-x-2 sm:space-x-6 overflow-x-auto pb-1 scrollbar-none">
          <button
            onClick={() => setActiveTab('plan')}
            className={`py-2 px-1 text-xs sm:text-sm font-semibold border-b-2 transition-colors whitespace-nowrap cursor-pointer flex items-center gap-1.5 ${
              activeTab === 'plan'
                ? 'border-indigo-600 text-indigo-600'
                : 'border-transparent text-gray-500 hover:text-gray-700'
            }`}
          >
            <Sparkles size={15} />
            <span>Today&apos;s Plan</span>
            {plan?.plannedCount > 0 && (
              <span className="text-2xs px-1.5 py-0.2 rounded-full bg-indigo-50 text-indigo-700 font-bold">
                {plan.plannedCount}
              </span>
            )}
          </button>

          <button
            onClick={() => setActiveTab('overdue')}
            className={`py-2 px-1 text-xs sm:text-sm font-semibold border-b-2 transition-colors whitespace-nowrap cursor-pointer flex items-center gap-1.5 ${
              activeTab === 'overdue'
                ? 'border-red-600 text-red-600'
                : 'border-transparent text-gray-500 hover:text-gray-700'
            }`}
          >
            <AlertTriangle size={15} />
            <span>Overdue</span>
            {overdueList.length > 0 && (
              <span className="text-2xs px-1.5 py-0.2 rounded-full bg-red-100 text-red-700 font-bold">
                {overdueList.length}
              </span>
            )}
          </button>

          <button
            onClick={() => setActiveTab('upcoming')}
            className={`py-2 px-1 text-xs sm:text-sm font-semibold border-b-2 transition-colors whitespace-nowrap cursor-pointer flex items-center gap-1.5 ${
              activeTab === 'upcoming'
                ? 'border-indigo-600 text-indigo-600'
                : 'border-transparent text-gray-500 hover:text-gray-700'
            }`}
          >
            <Calendar size={15} />
            <span>14-Day Forecast</span>
          </button>

          <button
            onClick={() => setActiveTab('leeches')}
            className={`py-2 px-1 text-xs sm:text-sm font-semibold border-b-2 transition-colors whitespace-nowrap cursor-pointer flex items-center gap-1.5 ${
              activeTab === 'leeches'
                ? 'border-rose-600 text-rose-600'
                : 'border-transparent text-gray-500 hover:text-gray-700'
            }`}
          >
            <Flame size={15} />
            <span>Needs Attention</span>
            {leechList.length > 0 && (
              <span className="text-2xs px-1.5 py-0.2 rounded-full bg-rose-100 text-rose-700 font-bold">
                {leechList.length}
              </span>
            )}
          </button>

          <button
            onClick={() => setActiveTab('all')}
            className={`py-2 px-1 text-xs sm:text-sm font-semibold border-b-2 transition-colors whitespace-nowrap cursor-pointer flex items-center gap-1.5 ${
              activeTab === 'all'
                ? 'border-indigo-600 text-indigo-600'
                : 'border-transparent text-gray-500 hover:text-gray-700'
            }`}
          >
            <span>All Scheduled ({allActiveList.length})</span>
          </button>
        </nav>
      </div>

      {/* ── TAB CONTENT: Plan ── */}
      {activeTab === 'plan' && (
        <div className="space-y-4">
          {plan ? (
            <Card>
              <CardHeader
                title={
                  <span className="flex items-center gap-2 text-base font-bold text-gray-900">
                    <Sparkles size={18} className="text-indigo-600" />
                    Today&apos;s Time-Budgeted Revision Plan
                    <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200">
                      {plan.plannedCount} planned ({plan.totalMinutes}m / {plan.budgetMinutes}m budget)
                    </span>
                  </span>
                }
                subtitle={`Prioritized by overdue urgency, difficulty and retention needs.`}
              />
              <div className="p-4 bg-gray-50/50 border-b border-gray-100 flex flex-wrap items-center justify-between gap-3">
                <p className="text-xs text-gray-600">
                  Estimated study time: <strong className="text-gray-900">{plan.totalMinutes} mins</strong> for {plan.plannedCount} problem{plan.plannedCount === 1 ? '' : 's'}.
                  {plan.laterCount > 0 && ` (${plan.laterCount} queued for later).`}
                </p>
                {plan.laterCount > 0 && (
                  <button
                    onClick={() => setShowLater(!showLater)}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-indigo-600 hover:text-indigo-800 transition-colors cursor-pointer"
                  >
                    <span>{showLater ? 'Hide' : 'Show'} {plan.laterCount} remaining items</span>
                    {showLater ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                  </button>
                )}
              </div>

              <div className="divide-y divide-gray-100">
                {plan.planned.length === 0 ? (
                  <div className="p-8 text-center text-sm text-gray-400 italic">
                    {insights?.daysUntilNextReview != null && insights.daysUntilNextReview > 0
                      ? `Nothing due, next review in ${insights.daysUntilNextReview} day${insights.daysUntilNextReview === 1 ? '' : 's'}.`
                      : "You're all caught up for today! No revisions due."}
                  </div>
                ) : (
                  plan.planned.map((item) => (
                    <div key={item.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-gray-50/60 transition-colors">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <button
                            onClick={() => navigate(`/problems/${item.id}`)}
                            className="text-sm font-semibold text-gray-900 hover:text-indigo-600 text-left truncate cursor-pointer"
                          >
                            {item.title}
                          </button>
                          <DifficultyBadge difficulty={item.difficulty} />
                          {item.status === 'Not Rated' && <StatusBadge status={item.status} />}
                          {item.sourceTrackerName && (
                            <span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-100">
                              From {item.sourceTrackerName}
                            </span>
                          )}
                          {item.isLeech && (
                            <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 border border-rose-200">
                              <Flame size={11} /> Needs Attention
                            </span>
                          )}
                          <span className="text-xs text-gray-400 font-mono">Stage {item.stage}</span>
                        </div>
                        <div className="flex items-center gap-2 mt-1 text-xs text-gray-500 flex-wrap">
                          <span>Est: <strong className="text-gray-700">{item.estimatedMinutes}m</strong></span>
                          <span>•</span>
                          <span>Priority: <strong className="text-indigo-600">{item.priority}</strong></span>
                          {item.daysOverdue > 0 && (
                            <>
                              <span>•</span>
                              <span className="text-red-600 font-medium">{item.daysOverdue}d overdue</span>
                            </>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
                        <button
                          type="button"
                          onClick={() => handleOpenSnooze(item)}
                          className="px-2 py-1 text-xs text-amber-700 hover:text-amber-900 bg-amber-50 hover:bg-amber-100 rounded-lg border border-amber-200 transition-colors cursor-pointer"
                          title="Snooze item"
                        >
                          <Moon size={13} />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRetire(item)}
                          className="px-2.5 py-1.5 text-xs font-medium text-gray-600 hover:text-gray-900 bg-white hover:bg-gray-100 rounded-lg border border-gray-200 transition-colors cursor-pointer"
                          title="Stop revising this problem"
                        >
                          Stop revising this
                        </button>
                        <Button size="sm" onClick={() => handleOpenRecord(item)}>
                          Record Outcome
                        </Button>
                      </div>
                    </div>
                  ))
                )}

                {/* Collapsed 'Later' Items */}
                {showLater && plan.later.length > 0 && (
                  <div className="bg-gray-50/70 p-4 border-t border-dashed border-gray-200 space-y-3">
                    <div className="flex items-center justify-between">
                      <h4 className="text-xs font-bold text-gray-500 uppercase tracking-wider">
                        Queued For Later ({plan.later.length})
                      </h4>
                      <span className="text-[11px] text-gray-400">Exceeds daily budget</span>
                    </div>
                    <div className="divide-y divide-gray-200/60">
                      {plan.later.map((item) => (
                        <div key={item.id} className="py-2.5 flex items-center justify-between gap-3 text-xs">
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="font-medium text-gray-800 truncate">{item.title}</span>
                            <DifficultyBadge difficulty={item.difficulty} />
                            <span className="text-gray-400">~{item.estimatedMinutes}m</span>
                          </div>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => handleOpenSnooze(item)}
                              className="text-amber-700 hover:text-amber-900 cursor-pointer"
                              title="Snooze"
                            >
                              <Moon size={14} />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleRetire(item)}
                              className="text-xs text-gray-500 hover:text-gray-800 hover:underline cursor-pointer"
                            >
                              Stop revising this
                            </button>
                            <Button size="xs" variant="outline" onClick={() => handleOpenRecord(item)}>
                              Solve Anyway
                            </Button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </Card>
          ) : (
            <div className="p-8 text-center text-sm text-gray-400 italic">
              Loading daily plan...
            </div>
          )}
        </div>
      )}

      {/* ── TAB CONTENT: Overdue ── */}
      {activeTab === 'overdue' && (
        <Card>
          <CardHeader
            title={
              <span className="flex items-center gap-2 text-base font-bold text-red-900">
                <AlertTriangle size={18} className="text-red-600" />
                Overdue Revisions ({overdueList.length})
              </span>
            }
            action={
              overdueList.length > 0 && (
                <Button size="xs" variant="secondary" onClick={handleOpenRebalanceModal}>
                  Rebalance All
                </Button>
              )
            }
          />
          <div className="divide-y divide-gray-100">
            {overdueList.length === 0 ? (
              <div className="p-8 text-center text-sm text-gray-400 italic">
                Awesome! You have no overdue revisions.
              </div>
            ) : (
              overdueList.map((p) => (
                <RevisionRow
                  key={p.id}
                  problem={p}
                  todayStr={todayStr}
                  onRecord={handleOpenRecord}
                  onSnooze={handleOpenSnooze}
                  onRetire={handleRetire}
                  onUnretire={handleUnretire}
                  onReschedule={handleOpenReschedule}
                />
              ))
            )}
          </div>
        </Card>
      )}

      {/* ── TAB CONTENT: 14-Day Forecast ── */}
      {activeTab === 'upcoming' && (
        <div className="space-y-4">
          <Card>
            <CardHeader
              title={
                <span className="flex items-center gap-2 text-base font-bold text-gray-900">
                  <Calendar size={18} className="text-indigo-600" />
                  14-Day Revision Forecast
                </span>
              }
              subtitle="Projected revision workload by difficulty across the next two weeks"
            />
            <CardBody className="p-4">
              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={forecastData} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f0f0f0" />
                    <XAxis
                      dataKey="date"
                      tickFormatter={(d) => d.slice(5)}
                      tick={{ fontSize: 11, fill: '#6b7280' }}
                    />
                    <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#6b7280' }} />
                    <Tooltip
                      labelFormatter={(lbl) => `Date: ${lbl}`}
                      contentStyle={{ backgroundColor: '#fff', borderRadius: '8px', border: '1px solid #e5e7eb', fontSize: '12px' }}
                    />
                    <Legend wrapperStyle={{ fontSize: '11px', paddingTop: '8px' }} />
                    <Bar dataKey="easy" name="Easy" stackId="a" fill="#10b981" />
                    <Bar dataKey="medium" name="Medium" stackId="a" fill="#f59e0b" />
                    <Bar dataKey="hard" name="Hard" stackId="a" fill="#ef4444" />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </CardBody>
          </Card>

          {/* Upcoming List */}
          <Card>
            <CardHeader
              title={`Upcoming Reviews (${upcomingList.length})`}
              subtitle="Problems scheduled after today"
            />
            <div className="divide-y divide-gray-100">
              {upcomingList.length === 0 ? (
                <div className="p-8 text-center text-sm text-gray-400 italic">
                  No upcoming reviews scheduled.
                </div>
              ) : (
                upcomingList.slice(0, 20).map((p) => (
                  <RevisionRow
                    key={p.id}
                    problem={p}
                    todayStr={todayStr}
                    onRecord={handleOpenRecord}
                    onSnooze={handleOpenSnooze}
                    onRetire={handleRetire}
                    onUnretire={handleUnretire}
                    onReschedule={handleOpenReschedule}
                  />
                ))
              )}
            </div>
          </Card>
        </div>
      )}

      {/* ── TAB CONTENT: Needs Attention (Leeches) ── */}
      {activeTab === 'leeches' && (
        <Card>
          <CardHeader
            title={
              <span className="flex items-center gap-2 text-base font-bold text-rose-900">
                <Flame size={18} className="text-rose-600" />
                Needs Attention (Leech Problems — {leechList.length})
              </span>
            }
            subtitle="Problems with 3 or more lapses in recent attempts. Intervals are capped at 7 days for retention reinforcement."
          />
          <div className="divide-y divide-gray-100">
            {leechList.length === 0 ? (
              <div className="p-8 text-center text-sm text-gray-400 italic">
                No leech problems detected! Your problem retention is strong.
              </div>
            ) : (
              leechList.map((p) => (
                <RevisionRow
                  key={p.id}
                  problem={p}
                  todayStr={todayStr}
                  onRecord={handleOpenRecord}
                  onSnooze={handleOpenSnooze}
                  onRetire={handleRetire}
                  onUnretire={handleUnretire}
                  onReschedule={handleOpenReschedule}
                />
              ))
            )}
          </div>
        </Card>
      )}

      {/* ── TAB CONTENT: All Scheduled ── */}
      {activeTab === 'all' && (
        <Card>
          <CardHeader
            title={`All Active Scheduled Reviews (${allActiveList.length})`}
            subtitle="Complete list of non-retired problems with an active revision schedule"
          />
          <div className="divide-y divide-gray-100">
            {allActiveList.length === 0 ? (
              <div className="p-8 text-center text-sm text-gray-400 italic">
                No matching scheduled problems found.
              </div>
            ) : (
              allActiveList.map((p) => (
                <RevisionRow
                  key={p.id}
                  problem={p}
                  todayStr={todayStr}
                  onRecord={handleOpenRecord}
                  onSnooze={handleOpenSnooze}
                  onRetire={handleRetire}
                  onUnretire={handleUnretire}
                  onReschedule={handleOpenReschedule}
                />
              ))
            )}
          </div>
        </Card>
      )}

      {/* ── Snooze Modal ── */}
      <Modal
        isOpen={Boolean(snoozeTarget)}
        onClose={() => setSnoozeTarget(null)}
        title={`Snooze — ${snoozeTarget?.title}`}
        size="sm"
      >
        <div className="p-6 space-y-4">
          <p className="text-xs text-gray-600">
            Delay this review without resetting your stage or ease score:
          </p>
          <div className="space-y-2">
            {[
              { id: 'tomorrow', label: 'Tomorrow (+1 day)' },
              { id: '3_days', label: 'In 3 Days (+3 days)' },
              { id: 'next_week', label: 'Next Week (+7 days)' },
            ].map((opt) => (
              <label
                key={opt.id}
                className={`flex items-center gap-3 p-3 rounded-xl border text-xs font-semibold cursor-pointer transition-colors ${
                  snoozeOption === opt.id
                    ? 'border-indigo-600 bg-indigo-50/50 text-indigo-900'
                    : 'border-gray-200 hover:bg-gray-50 text-gray-700'
                }`}
              >
                <input
                  type="radio"
                  name="snooze_opt"
                  value={opt.id}
                  checked={snoozeOption === opt.id}
                  onChange={(e) => setSnoozeOption(e.target.value)}
                  className="text-indigo-600 focus:ring-indigo-500"
                />
                <span>{opt.label}</span>
              </label>
            ))}
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" onClick={() => setSnoozeTarget(null)}>
              Cancel
            </Button>
            <Button onClick={handleApplySnooze} loading={savingSnooze}>
              Confirm Snooze
            </Button>
          </div>
        </div>
      </Modal>

      {/* ── Rebalance Overdue Modal ── */}
      <Modal
        isOpen={rebalanceModalOpen}
        onClose={() => setRebalanceModalOpen(false)}
        title="Rebalance Overdue Reviews"
        size="md"
      >
        <div className="p-6 space-y-4">
          <p className="text-xs text-gray-600">
            Evenly spread overdue reviews starting from tomorrow up to your daily target to eliminate backlog without burnout.
          </p>

          {loadingRebalance ? (
            <div className="p-6 text-center text-xs text-gray-500">Calculating optimal rebalancing plan...</div>
          ) : rebalancePreview ? (
            <div className="space-y-3">
              <div className="bg-gray-50 p-3 rounded-xl border border-gray-100 flex items-center justify-between text-xs">
                <span className="text-gray-600">Overdue items to spread:</span>
                <strong className="text-gray-900">{rebalancePreview.totalOverdue}</strong>
              </div>

              {rebalancePreview.schedule?.length > 0 ? (
                <div className="max-h-56 overflow-y-auto divide-y divide-gray-100 border border-gray-200 rounded-xl">
                  {rebalancePreview.schedule.map((slot) => (
                    <div key={slot.date} className="p-2.5 flex items-center justify-between text-xs">
                      <span className="font-semibold text-gray-800">{slot.date}</span>
                      <span className="text-indigo-600 font-bold">{slot.count} review{slot.count === 1 ? '' : 's'}</span>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-gray-400 italic">No items require rebalancing.</p>
              )}
            </div>
          ) : null}

          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" onClick={() => setRebalanceModalOpen(false)}>
              Cancel
            </Button>
            <Button
              onClick={handleApplyRebalance}
              loading={applyingRebalance}
              disabled={!rebalancePreview || rebalancePreview.totalOverdue === 0}
            >
              Apply Rebalancing
            </Button>
          </div>
        </div>
      </Modal>

      {/* ── Record Revision Outcome Modal ── */}
      <Modal
        isOpen={Boolean(recordTarget)}
        onClose={() => setRecordTarget(null)}
        title={`Record Revision — ${recordTarget?.title}`}
        size="md"
      >
        <div className="p-6 space-y-4">
          <div>
            <label className="text-xs font-semibold text-gray-700 block mb-1">
              How did you solve this problem today?
            </label>
            <Select
              value={revOutcome}
              onChange={(e) => setRevOutcome(e.target.value)}
            >
              {REVISION_OUTCOMES.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </Select>
          </div>

          <div>
            <label className="text-xs font-semibold text-gray-700 block mb-1">
              Time Taken (Minutes, optional)
            </label>
            <Input
              type="number"
              min="1"
              max="360"
              placeholder="e.g. 15"
              value={revTimeTaken}
              onChange={(e) => setRevTimeTaken(e.target.value)}
            />
          </div>

          <div>
            <Textarea
              label="Revision Observations / Notes (optional)"
              value={revNotes}
              onChange={(e) => setRevNotes(e.target.value)}
              placeholder="e.g. Remembered two-pointer logic immediately, slight hesitation on edge case."
              rows={3}
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" onClick={() => setRecordTarget(null)}>
              Cancel
            </Button>
            <Button onClick={handleSaveRevision} loading={savingRecord}>
              Save & Schedule Next
            </Button>
          </div>
        </div>
      </Modal>

      {/* ── Confirm Stop Revising Modal ── */}
      <ConfirmModal
        isOpen={Boolean(retireTarget)}
        onClose={() => setRetireTarget(null)}
        onConfirm={handleConfirmRetire}
        title="Stop Revising Problem"
        message={`Stop revising "${retireTarget?.title}"? It will be removed from your due reviews, and you can click "Resume revising" in your Problem Library at any time.`}
        confirmLabel={retiring ? 'Stopping...' : 'Stop revising this'}
      />

      {/* ── Manual Reschedule Modal ── */}
      <Modal
        isOpen={Boolean(rescheduleTarget)}
        onClose={() => setRescheduleTarget(null)}
        title={`Reschedule — ${rescheduleTarget?.title}`}
        size="sm"
      >
        <div className="p-6 space-y-4">
          <p className="text-xs text-gray-500">
            Select a new target date to practice <strong className="text-gray-800">{rescheduleTarget?.title}</strong>:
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
