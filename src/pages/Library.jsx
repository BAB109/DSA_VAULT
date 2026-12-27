import { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  BookOpen, Plus, Search, ExternalLink, Eye, Edit2, Trash2,
  ChevronLeft, ChevronRight
} from 'lucide-react';
import { problemService } from '../services/problemService';
import { LoadingState, ErrorState } from '../components/States';
import { ConfirmModal } from '../components/Modal';

const PAGE_SIZE = 10;

const DIFFICULTIES = ['all', 'Easy', 'Medium', 'Hard'];
const PLATFORMS = ['LeetCode', 'HackerRank', 'CodeForces', 'GFG', 'InterviewBit', 'NeetCode', 'Other'];
const STATUSES = [
  'Solved Independently',
  'Solved With Hint',
  'Solved With Help',
  'Unable To Solve',
];

const DEFAULT_TOPIC_PILLS = [
  'Two Pointers',
  'Binary Search',
  'Graph',
  'BFS',
  'Hash Map',
  'Linked List',
  'Stack',
  'Dynamic Programming',
];

const SORT_OPTIONS = [
  { value: 'newest', label: 'Sort: Solved Date' },
  { value: 'next_revision_at', label: 'Sort: Next Revision' },
  { value: 'confidence_level', label: 'Sort: Confidence' },
  { value: 'title_asc', label: 'Sort: Title (A–Z)' },
  { value: 'difficulty', label: 'Sort: Difficulty' },
];

function diffBadgeClasses(diff) {
  if (diff === 'Easy') return 'bg-light-secondary-container text-light-on-secondary-container';
  if (diff === 'Hard') return 'bg-light-primary-container text-light-on-primary-container';
  return 'bg-light-surface-container text-light-on-surface';
}

function statusPillClasses(status) {
  if (status === 'Solved Independently') return 'bg-light-secondary-container text-light-on-secondary-container';
  if (status === 'Unable To Solve') return 'bg-light-primary-container text-light-on-primary-container';
  return 'bg-light-surface-container text-light-on-surface';
}

function ConfidenceDots({ level = 0 }) {
  return (
    <div
      className="inline-flex items-center gap-1"
      aria-label={`Confidence ${level} out of 5`}
      title={`${level} / 5`}
    >
      {[1, 2, 3, 4, 5].map((i) => (
        <span
          key={i}
          className={`w-2.5 h-2.5 rounded-full ${
            i <= level ? 'bg-light-secondary' : 'bg-light-outline-variant'
          }`}
          aria-hidden="true"
        />
      ))}
    </div>
  );
}

export default function Library() {
  const navigate = useNavigate();
  const today = new Date().toISOString().split('T')[0];

  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');

  const [filterDiff, setFilterDiff] = useState('all');
  const [filterPlatform, setFilterPlatform] = useState('');
  const [selectedTopics, setSelectedTopics] = useState([]);
  const [filterStatus, setFilterStatus] = useState('');
  const [sortOption, setSortOption] = useState('newest');

  const [problems, setProblems] = useState([]);
  const [totalCount, setTotalCount] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const [allTopics, setAllTopics] = useState(DEFAULT_TOPIC_PILLS);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchInput);
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    problemService.getTopics()
      .then((data) => {
        if (Array.isArray(data) && data.length > 0) {
          setAllTopics(data.slice(0, 10));
        }
      })
      .catch(() => {});
  }, []);

  const fetchProblems = useCallback(() => {
    setLoading(true);
    setError(null);

    const queryParams = {
      search: debouncedSearch,
      difficulty: filterDiff === 'all' ? '' : filterDiff,
      platform: filterPlatform,
      status: filterStatus,
      topic: selectedTopics.join(','),
      sort: sortOption,
      page,
      limit: PAGE_SIZE,
    };

    problemService.getAll(queryParams)
      .then((res) => {
        if (res && res.data && res.pagination) {
          setProblems(res.data);
          setTotalCount(res.pagination.total);
        } else if (Array.isArray(res)) {
          setProblems(res);
          setTotalCount(res.length);
        } else {
          setProblems([]);
          setTotalCount(0);
        }
      })
      .catch((err) => {
        setError(err.message || 'Failed to load problems from server.');
      })
      .finally(() => {
        setLoading(false);
      });
  }, [
    debouncedSearch,
    filterDiff,
    filterPlatform,
    filterStatus,
    selectedTopics,
    sortOption,
    page,
  ]);

  useEffect(() => {
    fetchProblems();
  }, [fetchProblems]);

  const totalPages = Math.max(1, Math.ceil(totalCount / PAGE_SIZE));

  const toggleTopic = (topic) => {
    setSelectedTopics((prev) =>
      prev.includes(topic) ? prev.filter((t) => t !== topic) : [...prev, topic]
    );
    setPage(1);
  };

  const resetFilters = () => {
    setSearchInput('');
    setDebouncedSearch('');
    setFilterDiff('all');
    setFilterPlatform('');
    setSelectedTopics([]);
    setFilterStatus('');
    setSortOption('newest');
    setPage(1);
  };

  const hasActiveFilters = Boolean(
    searchInput ||
    filterDiff !== 'all' ||
    filterPlatform ||
    selectedTopics.length > 0 ||
    filterStatus ||
    sortOption !== 'newest'
  );

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await problemService.delete(deleteTarget.id);
      setDeleteTarget(null);
      if (problems.length === 1 && page > 1) {
        setPage((p) => p - 1);
      } else {
        fetchProblems();
      }
    } catch (err) {
      alert(err.message || 'Failed to delete problem.');
    } finally {
      setDeleting(false);
    }
  };

  if (loading && problems.length === 0) {
    return <LoadingState message="Loading your problem library..." />;
  }

  if (error) {
    return <ErrorState message={error} onRetry={fetchProblems} />;
  }

  const rangeStart = totalCount === 0 ? 0 : (page - 1) * PAGE_SIZE + 1;
  const rangeEnd = Math.min(page * PAGE_SIZE, totalCount);

  return (
    <div className="max-w-6xl mx-auto flex flex-col gap-6 pb-20 min-w-0">
      {/* ── Page Header ────────────────────────────────────────────────────── */}
      <header className="flex flex-col sm:flex-row sm:items-end justify-between gap-6 pb-6 border-b border-light-outline-variant">
        <div className="flex flex-col gap-1">
          <span className="text-xs font-semibold uppercase tracking-[0.8px] text-light-secondary">
            VAULT ARCHIVE
          </span>
          <div className="flex flex-wrap items-center gap-4">
            <h1
              className="text-[28px] lg:text-[34px] font-semibold leading-tight tracking-tight text-light-on-surface"
              style={{ fontFamily: 'var(--font-display)' }}
            >
              Problem Library
            </h1>
            <span className="px-4 py-1 rounded-full bg-light-surface-container-low border border-light-outline-variant font-mono text-[13px] text-light-on-surface-variant tabular-nums">
              {totalCount} problem{totalCount !== 1 ? 's' : ''}
            </span>
          </div>
          <p className="text-sm text-light-on-surface-variant mt-0.5">
            Browse, filter, and revisit every algorithm problem, complexity note, and spaced-repetition interval.
          </p>
        </div>

        <button
          type="button"
          onClick={() => navigate('/add')}
          className="shrink-0 inline-flex items-center justify-center gap-2 px-6 py-2 min-h-12 rounded-lg bg-light-primary text-light-on-primary text-sm font-semibold transition-colors hover:bg-light-on-primary-container focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-light-secondary cursor-pointer"
        >
          <Plus size={18} />
          <span>Add Problem</span>
        </button>
      </header>

      {/* ── Filter & Search Toolbar ────────────────────────────────────────── */}
      <section
        aria-label="Search and filter problems"
        className="p-4 rounded-xl border border-light-outline-variant bg-light-surface-container-lowest flex flex-col gap-4"
      >
        {/* Row 1: Search + Solving Status + Platform + Sort */}
        <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-center">
          <div className="md:col-span-5 relative flex items-center">
            <Search size={18} className="text-light-on-surface-variant absolute left-3 pointer-events-none" />
            <input
              type="search"
              aria-label="Search problems by title or platform"
              placeholder="Search by title or platform..."
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              className="w-full min-h-12 pl-10 pr-4 py-2 rounded-lg border border-light-outline-variant bg-light-surface-container-lowest text-light-on-surface placeholder:text-light-outline text-sm transition-colors focus:border-light-secondary focus:ring-1 focus:ring-light-secondary focus:outline-none"
            />
          </div>

          <div className="md:col-span-3">
            <select
              aria-label="Filter by solving status"
              value={filterStatus}
              onChange={(e) => { setFilterStatus(e.target.value); setPage(1); }}
              className="w-full min-h-12 px-4 py-2 rounded-lg border border-light-outline-variant bg-light-surface-container-lowest text-light-on-surface text-sm transition-colors focus:border-light-secondary focus:ring-1 focus:ring-light-secondary focus:outline-none cursor-pointer"
            >
              <option value="">All Solving Status</option>
              {STATUSES.map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
          </div>

          <div className="md:col-span-2">
            <select
              aria-label="Filter by platform"
              value={filterPlatform}
              onChange={(e) => { setFilterPlatform(e.target.value); setPage(1); }}
              className="w-full min-h-12 px-4 py-2 rounded-lg border border-light-outline-variant bg-light-surface-container-lowest text-light-on-surface text-sm transition-colors focus:border-light-secondary focus:ring-1 focus:ring-light-secondary focus:outline-none cursor-pointer"
            >
              <option value="">All Platforms</option>
              {PLATFORMS.map((p) => (
                <option key={p} value={p}>{p}</option>
              ))}
            </select>
          </div>

          <div className="md:col-span-2">
            <select
              aria-label="Sort problems"
              value={sortOption}
              onChange={(e) => { setSortOption(e.target.value); setPage(1); }}
              className="w-full min-h-12 px-4 py-2 rounded-lg border border-light-outline-variant bg-light-surface-container-lowest text-light-on-surface text-sm transition-colors focus:border-light-secondary focus:ring-1 focus:ring-light-secondary focus:outline-none cursor-pointer"
            >
              {SORT_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>{opt.label}</option>
              ))}
            </select>
          </div>
        </div>

        {/* Row 2: Topic Multi-Filter */}
        <div
          className="flex flex-wrap items-center gap-1.5 pt-3 border-t border-light-outline-variant"
          role="group"
          aria-label="Filter by topics"
        >
          <span className="text-xs font-semibold uppercase tracking-[0.8px] text-light-on-surface-variant mr-1.5">
            TOPICS
          </span>
          {allTopics.map((topic) => {
            const active = selectedTopics.includes(topic);
            return (
              <button
                key={topic}
                type="button"
                aria-pressed={active}
                onClick={() => toggleTopic(topic)}
                className={`px-2.5 py-1 rounded-lg border font-mono text-[13px] transition-colors cursor-pointer ${
                  active
                    ? 'border-light-secondary bg-light-secondary-container text-light-on-secondary-container'
                    : 'border-light-outline-variant bg-light-surface-container-low text-light-on-surface hover:bg-light-surface-container'
                }`}
              >
                {topic}
              </button>
            );
          })}
        </div>

        {/* Row 3: Difficulty Filter Pills + Active Count */}
        <div className="flex flex-wrap items-center justify-between gap-4 pt-3 border-t border-light-outline-variant">
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter by difficulty">
            <span className="text-xs font-semibold uppercase tracking-[0.8px] text-light-on-surface-variant mr-1.5">
              DIFFICULTY
            </span>
            {DIFFICULTIES.map((diff) => {
              const active = filterDiff === diff;
              return (
                <button
                  key={diff}
                  type="button"
                  aria-pressed={active}
                  onClick={() => { setFilterDiff(diff); setPage(1); }}
                  className={`px-4 py-1 rounded-full text-sm font-semibold transition-colors cursor-pointer ${
                    active
                      ? 'bg-panel-dark text-on-panel-dark'
                      : 'bg-light-surface-container-low text-light-on-surface hover:bg-light-surface-container'
                  }`}
                >
                  {diff === 'all' ? 'All' : diff}
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-4">
            <span className="font-mono text-[13px] text-light-on-surface-variant tabular-nums">
              Showing {problems.length} of {totalCount}
            </span>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={resetFilters}
                className="text-sm font-semibold text-light-secondary hover:underline cursor-pointer"
              >
                Reset filters
              </button>
            )}
          </div>
        </div>
      </section>

      {/* ── Data Table Container ───────────────────────────────────────────── */}
      <section
        aria-label="Problem list"
        className="rounded-xl border border-light-outline-variant bg-light-surface-container-lowest overflow-hidden"
      >
        {problems.length === 0 ? (
          <div className="p-16 flex flex-col items-center justify-center text-center gap-4">
            <div className="w-12 h-12 rounded-xl bg-light-surface-container-low border border-light-outline-variant flex items-center justify-center text-light-secondary">
              <BookOpen size={24} />
            </div>
            <div className="flex flex-col gap-1 max-w-md">
              <h2
                className="text-[20px] font-semibold text-light-on-surface"
                style={{ fontFamily: 'var(--font-display)' }}
              >
                {hasActiveFilters ? 'No matching problems' : 'Your library is empty'}
              </h2>
              <p className="text-sm text-light-on-surface-variant">
                {hasActiveFilters
                  ? 'Nothing in your vault matches the current search or filter combination. Clear your filters to view all logged problems.'
                  : 'Start logging your DSA learning journey by adding your first solved problem.'}
              </p>
            </div>
            {hasActiveFilters ? (
              <button
                type="button"
                onClick={resetFilters}
                className="inline-flex items-center justify-center px-6 py-2 min-h-10 rounded-lg border border-light-outline-variant bg-light-surface-container-lowest text-light-on-surface text-sm font-semibold hover:bg-light-surface-container-low transition-colors cursor-pointer"
              >
                Clear all filters
              </button>
            ) : (
              <button
                type="button"
                onClick={() => navigate('/add')}
                className="inline-flex items-center justify-center gap-2 px-6 py-2 min-h-10 rounded-lg bg-light-primary text-light-on-primary text-sm font-semibold hover:bg-light-on-primary-container transition-colors cursor-pointer"
              >
                <Plus size={16} />
                <span>Add First Problem</span>
              </button>
            )}
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-light-outline-variant bg-light-surface-container-low">
                    <th scope="col" className="px-6 py-4 text-xs font-semibold uppercase tracking-[0.8px] text-light-on-surface-variant">
                      Problem
                    </th>
                    <th scope="col" className="px-4 py-4 text-xs font-semibold uppercase tracking-[0.8px] text-light-on-surface-variant">
                      Difficulty
                    </th>
                    <th scope="col" className="px-4 py-4 text-xs font-semibold uppercase tracking-[0.8px] text-light-on-surface-variant">
                      Solving Status
                    </th>
                    <th scope="col" className="px-4 py-4 text-xs font-semibold uppercase tracking-[0.8px] text-light-on-surface-variant">
                      Topics
                    </th>
                    <th scope="col" className="px-4 py-4 text-xs font-semibold uppercase tracking-[0.8px] text-light-on-surface-variant">
                      Confidence
                    </th>
                    <th scope="col" className="px-4 py-4 text-xs font-semibold uppercase tracking-[0.8px] text-light-on-surface-variant">
                      Time
                    </th>
                    <th scope="col" className="px-4 py-4 text-xs font-semibold uppercase tracking-[0.8px] text-light-on-surface-variant">
                      Solved / Next Rev
                    </th>
                    <th scope="col" className="px-6 py-4 text-xs font-semibold uppercase tracking-[0.8px] text-light-on-surface-variant text-right">
                      Actions
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-light-outline-variant">
                  {problems.map((p) => {
                    const nextDate = p.assessment?.nextRevisionDate;
                    const overdue = nextDate && nextDate < today;
                    const confidence = p.assessment?.confidenceRating ?? 0;

                    return (
                      <tr
                        key={p.id}
                        onClick={() => navigate(`/problems/${p.id}`)}
                        className="hover:bg-light-surface-container-low/60 transition-colors cursor-pointer"
                      >
                        <td className="px-6 py-4">
                          <div className="flex flex-col gap-1">
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  navigate(`/problems/${p.id}`);
                                }}
                                className="text-sm font-semibold text-light-on-surface hover:text-light-secondary text-left cursor-pointer"
                              >
                                {p.title}
                              </button>
                              {p.problemUrl && (
                                <a
                                  href={p.problemUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  onClick={(e) => e.stopPropagation()}
                                  aria-label={`Open ${p.title} on ${p.platform}`}
                                  title="Open external problem URL"
                                  className="inline-flex items-center justify-center text-light-on-surface-variant hover:text-light-secondary"
                                >
                                  <ExternalLink size={14} />
                                </a>
                              )}
                            </div>
                            <div className="flex items-center gap-1.5">
                              <span className="inline-flex px-1.5 py-0.5 rounded-xs bg-light-surface-container font-mono text-[12px] text-light-on-surface-variant">
                                {p.platform}
                              </span>
                            </div>
                          </div>
                        </td>

                        <td className="px-4 py-4">
                          <span
                            className={`inline-flex px-2 py-0.5 rounded-xs text-xs font-semibold uppercase tracking-[0.8px] ${diffBadgeClasses(p.difficulty)}`}
                          >
                            {p.difficulty}
                          </span>
                        </td>

                        <td className="px-4 py-4">
                          <span
                            className={`inline-flex px-2.5 py-0.5 rounded-full text-xs font-semibold whitespace-nowrap ${statusPillClasses(p.status)}`}
                          >
                            {p.status}
                          </span>
                        </td>

                        <td className="px-4 py-4">
                          <div className="flex flex-wrap items-center gap-1">
                            {p.topics?.slice(0, 3).map((t) => (
                              <span
                                key={t}
                                className="inline-flex px-2 py-0.5 rounded-lg border border-light-outline-variant bg-light-surface-container-low font-mono text-[12px] text-light-on-surface"
                              >
                                {t}
                              </span>
                            ))}
                            {p.topics?.length > 3 && (
                              <span className="font-mono text-[12px] text-light-on-surface-variant">
                                +{p.topics.length - 3}
                              </span>
                            )}
                          </div>
                        </td>

                        <td className="px-4 py-4">
                          <ConfidenceDots level={confidence} />
                        </td>

                        <td className="px-4 py-4">
                          <span className="font-mono text-[13px] text-light-on-surface tabular-nums">
                            {p.timeTaken ? `${p.timeTaken}m` : '—'}
                          </span>
                        </td>

                        <td className="px-4 py-4">
                          <div className="flex flex-col gap-0.5">
                            <span className="font-mono text-[13px] text-light-on-surface tabular-nums">
                              {p.solvingDate || '—'}
                            </span>
                            <span
                              className={`font-mono text-[12px] tabular-nums whitespace-nowrap ${
                                overdue ? 'text-light-primary font-semibold' : 'text-light-on-surface-variant'
                              }`}
                            >
                              {nextDate ? `Next: ${nextDate}` : 'No rev scheduled'}
                            </span>
                          </div>
                        </td>

                        <td className="px-6 py-4 text-right" onClick={(e) => e.stopPropagation()}>
                          <div className="inline-flex items-center justify-end gap-1">
                            <button
                              type="button"
                              aria-label={`View ${p.title}`}
                              title="View"
                              onClick={() => navigate(`/problems/${p.id}`)}
                              className="inline-flex items-center justify-center w-9 h-9 rounded-sm text-light-on-surface-variant hover:bg-light-surface-container hover:text-light-on-surface transition-colors cursor-pointer"
                            >
                              <Eye size={17} />
                            </button>
                            <button
                              type="button"
                              aria-label={`Edit ${p.title}`}
                              title="Edit"
                              onClick={() => navigate(`/problems/${p.id}/edit`)}
                              className="inline-flex items-center justify-center w-9 h-9 rounded-sm text-light-on-surface-variant hover:bg-light-surface-container hover:text-light-on-surface transition-colors cursor-pointer"
                            >
                              <Edit2 size={17} />
                            </button>
                            <button
                              type="button"
                              aria-label={`Delete ${p.title}`}
                              title="Delete"
                              onClick={() => setDeleteTarget(p)}
                              className="inline-flex items-center justify-center w-9 h-9 rounded-sm text-light-on-surface-variant hover:bg-light-error-container hover:text-light-error transition-colors cursor-pointer"
                            >
                              <Trash2 size={17} />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Pagination / Footer Summary */}
            <footer className="px-6 py-4 border-t border-light-outline-variant bg-light-surface-container-low flex flex-col sm:flex-row items-center justify-between gap-4">
              <span className="text-sm text-light-on-surface-variant tabular-nums">
                Showing {rangeStart}–{rangeEnd} of {totalCount} problem{totalCount !== 1 ? 's' : ''}
              </span>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => {
                    setPage((p) => Math.max(1, p - 1));
                    window.scrollTo({ top: 0, behavior: 'smooth' });
                  }}
                  className="inline-flex items-center gap-1 px-4 py-1.5 min-h-9 rounded-lg border border-light-outline-variant bg-light-surface-container-lowest text-light-on-surface text-sm font-semibold hover:bg-light-surface-container transition-colors disabled:bg-light-surface-container disabled:text-light-on-surface-variant disabled:opacity-60 disabled:cursor-not-allowed cursor-pointer"
                >
                  <ChevronLeft size={16} />
                  <span>Previous</span>
                </button>
                <span className="px-2 font-mono text-[13px] text-light-on-surface tabular-nums">
                  Page {page} of {totalPages}
                </span>
                <button
                  type="button"
                  disabled={page >= totalPages}
                  onClick={() => {
                    setPage((p) => Math.min(totalPages, p + 1));
                    window.scrollTo({ top: 0, behavior: 'smooth' });
                  }}
                  className="inline-flex items-center gap-1 px-4 py-1.5 min-h-9 rounded-lg border border-light-outline-variant bg-light-surface-container-lowest text-light-on-surface text-sm font-semibold hover:bg-light-surface-container transition-colors disabled:bg-light-surface-container disabled:text-light-on-surface-variant disabled:opacity-60 disabled:cursor-not-allowed cursor-pointer"
                >
                  <span>Next</span>
                  <ChevronRight size={16} />
                </button>
              </div>
            </footer>
          </>
        )}
      </section>

      {/* Delete Confirmation Modal */}
      <ConfirmModal
        isOpen={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleDelete}
        title="Delete Problem"
        message={`Are you sure you want to permanently delete "${deleteTarget?.title}"? All associated revision history will be removed.`}
        confirmLabel={deleting ? 'Deleting…' : 'Delete'}
        danger
      />
    </div>
  );
}
