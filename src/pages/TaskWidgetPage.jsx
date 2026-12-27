import { useState, useEffect } from 'react';
import { format } from 'date-fns';
import { Plus, X, Lightbulb, FileEdit, ExternalLink } from 'lucide-react';
import { Sidebar } from '../components/Sidebar';

const TASKS_STORAGE_KEY = 'dsa_daily_tasks_v1';
const SCRATCHPAD_STORAGE_KEY = 'dsa_quick_scratchpad_v1';

const DAILY_TIPS = [
  'On tree DP problems, separate what a node returns to its parent (a single downward branch) from the global best updated inside the traversal (a split path through the node).',
  'Before coding a sliding window, write down the exact invariant that makes the window invalid so the inner while-loop condition writes itself.',
  'For shortest-path problems on unweighted graphs, always reach for BFS first; reserve Dijkstra for non-negative weighted edges.',
  'When binary searching on the answer, verify monotonicity first and clearly define whether your invariant seeks the first true or last true.',
  'In monotonic stack problems, decide upfront whether equal elements pop or stay—this single choice prevents subtle duplicate counting bugs.',
];

const DEFAULT_TASKS = [
  { id: 'seed-1', text: 'Re-solve 1 overdue problem without hints', category: 'Revision', completed: false },
  { id: 'seed-2', text: 'Log time & space complexity notes for today’s solve', category: 'Notes', completed: false },
  { id: 'seed-3', text: 'Complete 15-minute pattern drill', category: 'Drill', completed: false },
];

function loadTasks() {
  try {
    const raw = localStorage.getItem(TASKS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {
    // ignore storage errors
  }
  return DEFAULT_TASKS;
}

export default function TaskWidgetPage() {
  const [tasks, setTasks] = useState(loadTasks);
  const [newTask, setNewTask] = useState('');
  const [tipIndex, setTipIndex] = useState(0);
  const [scratchpad, setScratchpad] = useState(() => {
    try {
      return localStorage.getItem(SCRATCHPAD_STORAGE_KEY) || '';
    } catch {
      return '';
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem(TASKS_STORAGE_KEY, JSON.stringify(tasks));
    } catch {
      // ignore
    }
  }, [tasks]);

  const handleScratchpadChange = (val) => {
    setScratchpad(val);
    try {
      localStorage.setItem(SCRATCHPAD_STORAGE_KEY, val);
    } catch {
      // ignore
    }
  };

  const addTask = (e) => {
    e.preventDefault();
    const val = newTask.trim();
    if (!val) return;
    setTasks((prev) => [
      ...prev,
      {
        id: `t-${Date.now()}`,
        text: val,
        category: 'Study',
        completed: false,
        createdAt: new Date().toISOString(),
      },
    ]);
    setNewTask('');
  };

  const toggleTask = (id) => {
    setTasks((prev) =>
      prev.map((t) => (t.id === id ? { ...t, completed: !t.completed } : t))
    );
  };

  const removeTask = (id) => {
    setTasks((prev) => prev.filter((t) => t.id !== id));
  };

  const openPopout = () => {
    window.open(
      '/widget/tasks',
      'DSATasksWidget',
      'width=480,height=780,resizable=yes,scrollbars=yes,status=no,toolbar=no'
    );
  };

  const total = tasks.length;
  const done = tasks.filter((t) => t.completed).length;
  const remaining = total - done;
  const pct = total === 0 ? 0 : Math.round((done / total) * 100);

  return (
    <div className="flex h-screen bg-light-surface overflow-hidden">
      <Sidebar />

      <main className="flex-1 min-w-0 overflow-y-auto overflow-x-hidden pt-14 lg:pt-0">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-6 lg:py-8 flex flex-col gap-6 pb-20">
          {/* ── Page Header ──────────────────────────────────────────────────── */}
          <header className="flex flex-col md:flex-row md:items-end justify-between gap-6 pb-6 border-b border-light-outline-variant">
            <div className="flex flex-col gap-1">
              <div className="flex items-center gap-3">
                <span className="text-xs font-semibold uppercase tracking-[0.8px] text-light-secondary">
                  DAILY STUDY PLAN
                </span>
                <button
                  type="button"
                  onClick={openPopout}
                  title="Open as floating window"
                  className="inline-flex items-center gap-1 text-xs font-semibold text-light-on-surface-variant hover:text-light-secondary transition-colors cursor-pointer"
                >
                  <ExternalLink size={12} />
                  <span>Popout</span>
                </button>
              </div>
              <h1
                className="text-[28px] lg:text-[34px] font-semibold leading-tight tracking-tight text-light-on-surface"
                style={{ fontFamily: 'var(--font-display)' }}
              >
                Daily Tasks
              </h1>
              <p className="text-sm text-light-on-surface-variant mt-0.5">
                Keep today&apos;s practice session focused with a clear checklist, quick notes, and one daily heuristic.
              </p>
            </div>

            {/* Completion Progress Card */}
            <div className="min-w-64 px-4 py-3 rounded-lg border border-light-outline-variant bg-light-surface-container-lowest flex flex-col gap-1.5 shrink-0">
              <div className="flex items-center justify-between gap-4">
                <span className="text-xs font-semibold uppercase tracking-[0.8px] text-light-on-surface-variant">
                  Completion Progress
                </span>
                <span className="font-mono text-[13px] text-light-on-surface tabular-nums">
                  {done} / {total} ({pct}%)
                </span>
              </div>
              <div
                className="w-full h-2.5 rounded-full bg-light-surface-container-high overflow-hidden"
                role="progressbar"
                aria-label="Daily tasks completion progress"
                aria-valuenow={pct}
                aria-valuemin={0}
                aria-valuemax={100}
              >
                <div
                  className="h-full rounded-full bg-light-secondary transition-all duration-300"
                  style={{ width: `${pct}%` }}
                />
              </div>
            </div>
          </header>

          {/* ── Two-Column Body: Checklist (7) + Daily Tip & Scratchpad (5) ── */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Left: Study Checklist */}
            <section className="lg:col-span-7 p-6 rounded-xl border border-light-outline-variant bg-light-surface-container-lowest flex flex-col gap-5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex flex-col gap-0.5">
                  <span className="text-xs font-semibold uppercase tracking-[0.8px] text-light-secondary">
                    TODAY · {format(new Date(), 'MMM d').toUpperCase()}
                  </span>
                  <h2
                    className="text-[20px] font-semibold text-light-on-surface"
                    style={{ fontFamily: 'var(--font-display)' }}
                  >
                    Study Checklist
                  </h2>
                </div>
                <span className="px-3 py-1 rounded-full bg-light-surface-container text-light-on-surface-variant font-mono text-[13px] tabular-nums">
                  {remaining} remaining
                </span>
              </div>

              {/* Add Task Form */}
              <form onSubmit={addTask} className="flex flex-col sm:flex-row gap-2">
                <label className="sr-only" htmlFor="new-task-input">
                  New study task
                </label>
                <input
                  id="new-task-input"
                  type="text"
                  value={newTask}
                  onChange={(e) => setNewTask(e.target.value)}
                  placeholder="Add a study task (e.g. Dry-run Kahn's topological sort)..."
                  className="flex-1 min-h-12 px-4 py-2 rounded-lg border border-light-outline-variant bg-light-surface-container-lowest text-light-on-surface placeholder:text-light-outline text-sm focus:border-light-secondary focus:ring-1 focus:ring-light-secondary focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={!newTask.trim()}
                  className="inline-flex items-center justify-center gap-1.5 px-6 py-2 min-h-12 rounded-lg bg-light-primary text-light-on-primary text-sm font-semibold hover:bg-light-on-primary-container transition-colors disabled:opacity-50 disabled:cursor-not-allowed shrink-0 cursor-pointer"
                >
                  <Plus size={18} />
                  <span>Add Task</span>
                </button>
              </form>

              {/* Checklist Items */}
              {tasks.length === 0 ? (
                <p className="text-sm text-light-outline italic py-4 text-center">
                  No study tasks yet. Add one above to structure today&apos;s session.
                </p>
              ) : (
                <ul className="flex flex-col gap-2">
                  {tasks.map((task) => {
                    const cat = task.category || 'Study';
                    const catBadge =
                      cat === 'Priority'
                        ? 'bg-light-primary-container text-light-on-primary-container'
                        : cat === 'Revision'
                          ? 'bg-light-secondary-container text-light-on-secondary-container'
                          : 'bg-light-surface-container text-light-on-surface-variant';

                    return (
                      <li
                        key={task.id}
                        className={`flex items-center justify-between gap-3 p-4 rounded-lg border border-light-outline-variant transition-colors ${
                          task.completed
                            ? 'bg-light-surface-container-low'
                            : 'bg-light-surface-container-lowest'
                        }`}
                      >
                        <label className="flex items-center gap-3 min-w-0 cursor-pointer flex-1">
                          <input
                            type="checkbox"
                            checked={Boolean(task.completed)}
                            onChange={() => toggleTask(task.id)}
                            className="w-5 h-5 rounded-xs border-light-outline accent-light-secondary shrink-0 cursor-pointer"
                          />
                          <span
                            className={`text-sm break-words ${
                              task.completed
                                ? 'text-light-on-surface-variant line-through'
                                : 'text-light-on-surface'
                            }`}
                          >
                            {task.text}
                          </span>
                        </label>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <span
                            className={`px-2 py-0.5 rounded-sm text-xs font-semibold uppercase tracking-[0.8px] ${catBadge}`}
                          >
                            {cat}
                          </span>
                          <button
                            type="button"
                            onClick={() => removeTask(task.id)}
                            aria-label="Remove task"
                            className="inline-flex items-center justify-center w-8 h-8 rounded-sm text-light-on-surface-variant hover:bg-light-surface-container hover:text-light-on-surface transition-colors cursor-pointer"
                          >
                            <X size={16} />
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>

            {/* Right Rail: Daily Tip & Quick Scratchpad */}
            <aside className="lg:col-span-5 flex flex-col gap-6">
              {/* Daily Tip Card */}
              <section className="p-6 rounded-xl border border-light-secondary/30 bg-light-secondary-container/40 flex flex-col gap-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-[0.8px] text-light-on-secondary-container">
                    <Lightbulb size={16} />
                    <span>Daily Tip</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => setTipIndex((i) => (i + 1) % DAILY_TIPS.length)}
                    className="px-2.5 py-1 rounded-sm border border-light-secondary/30 bg-light-surface-container-lowest text-light-on-secondary-container hover:bg-light-secondary-container text-xs font-semibold transition-colors cursor-pointer"
                  >
                    Next Tip
                  </button>
                </div>
                <p className="text-sm leading-relaxed text-light-on-secondary-container">
                  {DAILY_TIPS[tipIndex]}
                </p>
              </section>

              {/* Quick Scratchpad Card */}
              <section className="p-6 rounded-xl border border-light-outline-variant bg-light-surface-container-lowest flex flex-col gap-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <FileEdit size={18} className="text-light-secondary" />
                    <h2
                      className="text-[20px] font-semibold text-light-on-surface"
                      style={{ fontFamily: 'var(--font-display)' }}
                    >
                      Quick Scratchpad
                    </h2>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleScratchpadChange('')}
                    className="px-2.5 py-1 rounded-sm text-light-on-surface-variant hover:bg-light-surface-container-low hover:text-light-on-surface text-xs font-semibold transition-colors cursor-pointer"
                  >
                    Clear
                  </button>
                </div>

                <label className="flex flex-col">
                  <span className="sr-only">Quick Scratchpad notes</span>
                  <textarea
                    rows={8}
                    value={scratchpad}
                    onChange={(e) => handleScratchpadChange(e.target.value)}
                    placeholder="Jot down recurrence relations, edge cases, or dry-run traces..."
                    className="w-full p-4 rounded-lg border border-light-outline-variant bg-light-surface-container-low text-light-on-surface placeholder:text-light-outline font-mono text-[13px] focus:border-light-secondary focus:ring-1 focus:ring-light-secondary focus:outline-none"
                  />
                </label>

                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs text-light-on-surface-variant">
                    Saved locally
                  </span>
                  <span className="font-mono text-[13px] text-light-on-surface-variant tabular-nums">
                    {scratchpad.length} chars
                  </span>
                </div>
              </section>
            </aside>
          </div>
        </div>
      </main>
    </div>
  );
}
