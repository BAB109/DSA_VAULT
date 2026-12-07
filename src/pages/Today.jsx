import { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { Calendar, CheckCircle2, Play, RotateCcw, Users, ExternalLink } from 'lucide-react';
import { problemService } from '../services/problemService';
import { Card, CardHeader } from '../components/Card';
import { DifficultyBadge, RevisionStateBadge } from '../components/Badges';
import { Button } from '../components/FormControls';
import { LoadingState, ErrorState } from '../components/States';

export default function Today() {
  const navigate = useNavigate();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await problemService.getToday();
      setData(res);
    } catch (err) {
      setError(err.message || 'Failed to load today view.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  if (loading) return <LoadingState message="Loading today's focus..." />;
  if (error) return <ErrorState message={error} onRetry={load} />;
  if (!data) return null;

  const { today, revisions = {}, trackerItems = [], summary = {} } = data;
  const dueRevs = [...(revisions.overdue || []), ...(revisions.dueToday || [])];

  return (
    <div className="max-w-4xl mx-auto space-y-6 pb-12">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-gray-900 flex items-center gap-2">
            <Calendar size={20} className="text-indigo-600" />
            Today ({today})
          </h1>
          <p className="text-xs text-gray-500 mt-0.5">
            {summary.trackerPendingCount || 0} tracker problem(s) left · {summary.revisionsTotal || 0} review(s) due
          </p>
        </div>

        <div className="flex items-center gap-2">
          {dueRevs.length > 0 && (
            <Button size="sm" onClick={() => navigate('/revision/session')}>
              <Play size={14} /> Start Revision Session
            </Button>
          )}
        </div>
      </div>

      {/* Tracker Problems */}
      <Card>
        <CardHeader
          title={
            <span className="flex items-center gap-2">
              <Users size={16} className="text-indigo-600" />
              Tracker Problems ({trackerItems.length})
            </span>
          }
          subtitle="Assigned problems across your active trackers"
        />
        {trackerItems.length === 0 ? (
          <div className="p-8 text-center text-xs text-gray-400">
            No pending tracker problems right now.
          </div>
        ) : (
          <div className="divide-y divide-gray-100">
            {trackerItems.map((item) => (
              <div
                key={item.assignmentId}
                className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-gray-50/70"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-xs font-mono text-gray-400">#{item.lcNumber}</span>
                    <button
                      type="button"
                      onClick={() => navigate(`/trackers/${item.trackerId}`)}
                      className="text-sm font-semibold text-gray-900 hover:text-indigo-600 text-left cursor-pointer"
                    >
                      {item.title}
                    </button>
                    <DifficultyBadge difficulty={item.difficulty} />
                    <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-100">
                      {item.trackerName}
                    </span>
                    {item.isDone && (
                      <span className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                        <CheckCircle2 size={12} /> Submitted today
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-gray-500">Assigned {item.assignDate}</p>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <a
                    href={item.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-gray-700 bg-white border border-gray-200 rounded-lg hover:bg-gray-50"
                  >
                    LeetCode <ExternalLink size={12} />
                  </a>
                  <Button size="sm" variant="secondary" onClick={() => navigate(`/trackers/${item.trackerId}`)}>
                    Open Tracker
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>

      {/* Revisions Due */}
      <Card>
        <CardHeader
          title={
            <span className="flex items-center gap-2">
              <RotateCcw size={16} className="text-emerald-600" />
              Revisions Due ({dueRevs.length})
            </span>
          }
          subtitle={`${summary.overdueCount || 0} overdue · ${summary.dueTodayCount || 0} due today`}
        />
        {dueRevs.length === 0 ? (
          <div className="p-8 text-center text-xs text-gray-400">
            No revisions due today.
          </div>
        ) : (
          <div className="divide-y divide-gray-100">
            {dueRevs.map((rev) => (
              <div
                key={rev.id}
                className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-gray-50/70"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <button
                      type="button"
                      onClick={() => navigate(`/problems/${rev.id}`)}
                      className="text-sm font-semibold text-gray-900 hover:text-indigo-600 text-left cursor-pointer"
                    >
                      {rev.title}
                    </button>
                    <DifficultyBadge difficulty={rev.difficulty} />
                    <RevisionStateBadge revisionStatus="active" />
                  </div>
                  <p className="text-xs text-gray-500">
                    Stage {rev.stage || 1} · Due {rev.nextRevisionAt}
                    {rev.nextRevisionAt < today && (
                      <span className="ml-2 text-red-600 font-semibold">Overdue</span>
                    )}
                  </p>
                </div>

                <Button size="sm" variant="secondary" onClick={() => navigate('/revision')}>
                  Review in Center
                </Button>
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}
