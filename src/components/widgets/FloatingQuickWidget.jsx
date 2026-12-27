import { useState, useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { format } from 'date-fns';
import {
  Timer, CheckCircle2, RotateCcw, Lightbulb, FileEdit,
  ChevronDown, Plus, Check, ExternalLink
} from 'lucide-react';
import { useTimer } from '../../context/TimerContext';
import { problemService } from '../../services/problemService';

const TASKS_STORAGE_KEY = 'dsa_daily_tasks_v1';
const SCRATCHPAD_STORAGE_KEY = 'dsa_quick_scratchpad_v1';

const DAILY_TIPS = [
  'On tree DP problems, separate what a node returns to its parent (a single downward branch) from the global best updated inside the traversal.',
  'Before coding a sliding window, write down the exact invariant that makes the window invalid so the inner while-loop writes itself.',
  'For shortest-path problems on unweighted graphs, always reach for BFS first; reserve Dijkstra for non-negative weighted edges.',
];

export default function FloatingQuickWidget() {
  const [isOpen, setIsOpen] = useState(false);
  const [activeTab, setActiveTab] = useState('timer'); // 'timer' | 'tasks' | 'revision' | 'tip' | 'scratchpad'
  const [presetMins, setPresetMins] = useState(25);
  const [tasks, setTasks] = useState([]);
  const [quickTaskText, setQuickTaskText] = useState('');
  const [dueProblems, setDueProblems] = useState([]);
  const [tipIndex, setTipIndex] = useState(0);
  const [scratchpad, setScratchpad] = useState(() => {
    try {
      return localStorage.getItem(SCRATCHPAD_STORAGE_KEY) || '';
    } catch {
      return '';
    }
  });

  const { isRunning, startTimer, pauseTimer, resetTimer, formatTime } = useTimer();
  const location = useLocation();
  const navigate = useNavigate();

  useEffect(() => {
    try {
      const saved = localStorage.getItem(TASKS_STORAGE_KEY);
      if (saved) setTasks(JSON.parse(saved));
    } catch {
      // ignore
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen || activeTab !== 'revision') return;
    const todayStr = format(new Date(), 'yyyy-MM-dd');
    problemService
      .getAll({ revision: 'due', limit: 5 })
      .then((res) => {
        const list = Array.isArray(res) ? res : (res?.data || []);
        setDueProblems(
          list.filter((p) => p.assessment?.nextRevisionDate && p.assessment.nextRevisionDate <= todayStr)
        );
      })
      .catch(() => {});
  }, [isOpen, activeTab]);

  if (
    location.pathname === '/login' ||
    location.pathname === '/register' ||
    location.pathname === '/widget/tasks'
  ) {
    return null;
  }

  const handleScratchpadChange = (val) => {
    setScratchpad(val);
    try {
      localStorage.setItem(SCRATCHPAD_STORAGE_KEY, val);
    } catch {
      // ignore
    }
  };

  const toggleTask = (id) => {
    const updated = tasks.map((t) => (t.id === id ? { ...t, completed: !t.completed } : t));
    setTasks(updated);
    try {
      localStorage.setItem(TASKS_STORAGE_KEY, JSON.stringify(updated));
    } catch {
      // ignore
    }
  };

  const addQuickTask = (e) => {
    e.preventDefault();
    if (!quickTaskText.trim()) return;
    const updated = [
      ...tasks,
      {
        id: `t-${Date.now()}`,
        text: quickTaskText.trim(),
        category: 'Study',
        completed: false,
        createdAt: new Date().toISOString(),
      },
    ];
    setTasks(updated);
    try {
      localStorage.setItem(TASKS_STORAGE_KEY, JSON.stringify(updated));
    } catch {
      // ignore
    }
    setQuickTaskText('');
  };

  const handleQuickRevise = async (problemId, result) => {
    const todayStr = format(new Date(), 'yyyy-MM-dd');
    try {
      await problemService.recordRevision(problemId, { date: todayStr, result, notes: '' });
      setDueProblems((prev) => prev.filter((p) => p.id !== problemId));
    } catch {
      // ignore
    }
  };

  const completedTasks = tasks.filter((t) => t.completed).length;

  const tabs = [
    { id: 'timer', label: 'Timer', icon: Timer },
    { id: 'tasks', label: 'Tasks', icon: CheckCircle2 },
    { id: 'revision', label: 'Revise', icon: RotateCcw },
    { id: 'tip', label: 'Tip', icon: Lightbulb },
    { id: 'scratchpad', label: 'Notes', icon: FileEdit },
  ];

  return (
    <div className="fixed bottom-6 right-6 z-40 flex flex-col items-end gap-2">
      {/* 360x480 Quick Vault Mini-Drawer */}
      {isOpen && (
        <div className="w-[360px] h-[480px] max-w-[calc(100vw-2rem)] flex flex-col rounded-xl border border-light-outline-variant bg-light-surface-container-lowest overflow-hidden">
          {/* Header */}
          <header className="bg-panel-dark text-on-panel-dark ruled-notebook px-4 py-2.5 flex items-center justify-between border-b border-panel-dark-line shrink-0">
            <div className="flex items-center gap-2">
              <span
                className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                  isRunning ? 'bg-light-secondary' : 'bg-light-primary'
                }`}
                aria-hidden="true"
              />
              <span
                className="text-[18px] font-bold text-on-panel-dark"
                style={{ fontFamily: 'var(--font-display)' }}
              >
                Quick Vault
              </span>
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => {
                  setIsOpen(false);
                  navigate('/widget/tasks');
                }}
                title="Open Daily Tasks"
                className="inline-flex items-center justify-center w-8 h-8 rounded-sm text-on-panel-dark-muted hover:bg-panel-dark-line hover:text-on-panel-dark transition-colors cursor-pointer"
              >
                <ExternalLink size={15} />
              </button>
              <button
                type="button"
                aria-label="Minimize quick widget"
                onClick={() => setIsOpen(false)}
                className="inline-flex items-center justify-center w-8 h-8 rounded-sm text-on-panel-dark-muted hover:bg-panel-dark-line hover:text-on-panel-dark transition-colors cursor-pointer"
              >
                <ChevronDown size={18} />
              </button>
            </div>
          </header>

          {/* 5-Tab Mini-Drawer Navigation */}
          <nav
            aria-label="Quick widget tabs"
            className="grid grid-cols-5 border-b border-light-outline-variant bg-light-surface-container-low shrink-0"
          >
            {tabs.map((tab) => {
              const Icon = tab.icon;
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setActiveTab(tab.id)}
                  className={`flex flex-col items-center justify-center gap-0.5 py-2 border-b-2 text-xs font-semibold transition-colors cursor-pointer ${
                    active
                      ? 'border-light-primary text-light-primary bg-light-surface-container-lowest'
                      : 'border-transparent text-light-on-surface-variant hover:text-light-on-surface'
                  }`}
                >
                  <Icon size={17} />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </nav>

          {/* Tab Panels */}
          <div className="flex-1 overflow-y-auto p-4 flex flex-col">
            {/* 1. Focus Timer */}
            {activeTab === 'timer' && (
              <section className="flex-1 flex flex-col justify-between gap-4">
                <div className="flex flex-col gap-0.5">
                  <span className="text-xs font-semibold uppercase tracking-[0.8px] text-light-secondary">
                    FOCUS TIMER
                  </span>
                  <span className="text-sm text-light-on-surface-variant">
                    Deep problem-solving session
                  </span>
                </div>

                <div className="p-6 rounded-lg border border-light-outline-variant bg-light-surface-container-low flex flex-col items-center justify-center gap-3">
                  <span
                    className="text-[44px] leading-[50px] font-semibold tracking-tight text-light-on-surface tabular-nums"
                    style={{ fontFamily: 'var(--font-display)' }}
                  >
                    {formatTime()}
                  </span>
                  <div className="flex items-center gap-1.5">
                    {[15, 25, 45].map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => {
                          setPresetMins(m);
                          pauseTimer();
                          resetTimer(m);
                        }}
                        className={`px-2.5 py-0.5 rounded-full font-mono text-[13px] transition-colors cursor-pointer ${
                          presetMins === m
                            ? 'bg-light-secondary text-light-on-secondary'
                            : 'border border-light-outline-variant bg-light-surface-container-lowest text-light-on-surface-variant'
                        }`}
                      >
                        {m}m
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => (isRunning ? pauseTimer() : startTimer(presetMins))}
                    className="min-h-11 rounded-lg bg-light-primary text-light-on-primary text-sm font-semibold hover:bg-light-on-primary-container transition-colors cursor-pointer"
                  >
                    {isRunning ? 'Pause Focus' : 'Start Focus'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      pauseTimer();
                      resetTimer(presetMins);
                    }}
                    className="min-h-11 rounded-lg border border-light-outline-variant bg-light-surface-container-lowest text-light-on-surface text-sm font-semibold hover:bg-light-surface-container-low transition-colors cursor-pointer"
                  >
                    Reset
                  </button>
                </div>
              </section>
            )}

            {/* 2. Daily Tasks */}
            {activeTab === 'tasks' && (
              <section className="flex-1 flex flex-col gap-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold uppercase tracking-[0.8px] text-light-secondary">
                    DAILY TASKS
                  </span>
                  <span className="font-mono text-[13px] text-light-on-surface-variant tabular-nums">
                    {completedTasks} / {tasks.length}
                  </span>
                </div>

                <form onSubmit={addQuickTask} className="flex gap-1.5">
                  <input
                    type="text"
                    value={quickTaskText}
                    onChange={(e) => setQuickTaskText(e.target.value)}
                    placeholder="Add task..."
                    className="flex-1 text-xs px-2.5 py-2 rounded-lg border border-light-outline-variant bg-light-surface-container-low text-light-on-surface placeholder:text-light-outline focus:bg-light-surface-container-lowest focus:border-light-secondary focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={!quickTaskText.trim()}
                    className="px-2.5 py-2 rounded-lg bg-light-primary text-light-on-primary disabled:opacity-40 cursor-pointer"
                  >
                    <Plus size={14} />
                  </button>
                </form>

                <ul className="flex flex-col gap-1.5 overflow-y-auto">
                  {tasks.length === 0 ? (
                    <li className="text-xs text-light-outline text-center py-6">
                      No tasks yet today.
                    </li>
                  ) : (
                    tasks.map((t) => (
                      <li
                        key={t.id}
                        onClick={() => toggleTask(t.id)}
                        className={`flex items-center gap-2 p-2.5 rounded-lg border cursor-pointer transition-colors ${
                          t.completed
                            ? 'border-light-outline-variant bg-light-surface-container-low'
                            : 'border-light-outline-variant bg-light-surface-container-lowest'
                        }`}
                      >
                        <span
                          className={`w-4 h-4 rounded-xs border flex items-center justify-center shrink-0 ${
                            t.completed
                              ? 'bg-light-secondary border-light-secondary text-light-on-secondary'
                              : 'border-light-outline bg-light-surface-container-lowest'
                          }`}
                        >
                          {t.completed && <Check size={11} strokeWidth={3} />}
                        </span>
                        <span
                          className={`text-sm ${
                            t.completed
                              ? 'text-light-on-surface-variant line-through'
                              : 'text-light-on-surface'
                          }`}
                        >
                          {t.text}
                        </span>
                      </li>
                    ))
                  )}
                </ul>
              </section>
            )}

            {/* 3. Quick Revision */}
            {activeTab === 'revision' && (
              <section className="flex-1 flex flex-col gap-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold uppercase tracking-[0.8px] text-light-secondary">
                    QUICK REVISION
                  </span>
                  <span className="font-mono text-[13px] text-light-on-surface-variant tabular-nums">
                    {dueProblems.length} due
                  </span>
                </div>

                {dueProblems.length === 0 ? (
                  <p className="text-xs text-light-outline text-center py-8">
                    No problems due for revision right now.
                  </p>
                ) : (
                  dueProblems.map((p) => (
                    <div
                      key={p.id}
                      className="p-3 rounded-lg border border-light-outline-variant bg-light-surface-container-low flex flex-col gap-1.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setIsOpen(false);
                            navigate(`/problems/${p.id}`);
                          }}
                          className="text-sm font-semibold text-light-on-surface hover:text-light-primary text-left truncate cursor-pointer"
                        >
                          {p.title}
                        </button>
                        <span
                          className={`px-1.5 py-0.5 rounded-sm text-[11px] font-semibold uppercase shrink-0 ${
                            p.difficulty === 'Hard'
                              ? 'bg-light-primary-container text-light-on-primary-container'
                              : p.difficulty === 'Easy'
                                ? 'bg-light-secondary-container text-light-on-secondary-container'
                                : 'bg-light-surface-container text-light-on-surface'
                          }`}
                        >
                          {p.difficulty}
                        </span>
                      </div>
                      {(p.improvedSolution?.keyInsight || p.initialApproach?.mainDifficulty) && (
                        <p className="text-xs text-light-on-surface-variant line-clamp-2">
                          {p.improvedSolution?.keyInsight || p.initialApproach?.mainDifficulty}
                        </p>
                      )}
                      <div className="grid grid-cols-2 gap-1.5 pt-1">
                        <button
                          type="button"
                          onClick={() => handleQuickRevise(p.id, 'Solved Independently')}
                          className="min-h-8 rounded-sm bg-light-secondary text-light-on-secondary text-xs font-semibold cursor-pointer"
                        >
                          Solved Independently
                        </button>
                        <button
                          type="button"
                          onClick={() => handleQuickRevise(p.id, 'Solved With Hint')}
                          className="min-h-8 rounded-sm border border-light-outline-variant bg-light-surface-container-lowest text-light-on-surface text-xs font-semibold cursor-pointer"
                        >
                          With Hint
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </section>
            )}

            {/* 4. Daily Tip */}
            {activeTab === 'tip' && (
              <section className="flex-1 flex flex-col justify-between gap-4">
                <div className="p-4 rounded-lg border border-light-secondary/30 bg-light-secondary-container/40 flex flex-col gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-[0.8px] text-light-on-secondary-container">
                    <Lightbulb size={15} />
                    <span>DAILY TIP</span>
                  </span>
                  <p className="text-sm leading-relaxed text-light-on-secondary-container">
                    {DAILY_TIPS[tipIndex]}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setTipIndex((i) => (i + 1) % DAILY_TIPS.length)}
                  className="min-h-10 rounded-lg border border-light-outline-variant bg-light-surface-container-lowest text-light-on-surface text-sm font-semibold hover:bg-light-surface-container-low cursor-pointer"
                >
                  Next Tip
                </button>
              </section>
            )}

            {/* 5. Quick Scratchpad */}
            {activeTab === 'scratchpad' && (
              <section className="flex-1 flex flex-col gap-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold uppercase tracking-[0.8px] text-light-secondary">
                    QUICK SCRATCHPAD
                  </span>
                  <span className="text-xs text-light-on-surface-variant">Saved locally</span>
                </div>
                <textarea
                  rows={10}
                  value={scratchpad}
                  onChange={(e) => handleScratchpadChange(e.target.value)}
                  placeholder="Jot down recurrence relations, edge cases, or dry-run traces..."
                  className="flex-1 w-full p-2.5 rounded-lg border border-light-outline-variant bg-light-surface-container-low text-light-on-surface font-mono text-[13px] focus:border-light-secondary focus:ring-1 focus:ring-light-secondary focus:outline-none"
                />
              </section>
            )}
          </div>
        </div>
      )}

      {/* Dock Pill Trigger */}
      <nav
        aria-label="Quick study widgets"
        className="rounded-full bg-panel-dark text-on-panel-dark border border-panel-dark-line px-2 py-1 flex items-center gap-1"
      >
        <button
          type="button"
          onClick={() => {
            setActiveTab('timer');
            setIsOpen(true);
          }}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-on-panel-dark hover:bg-panel-dark-line font-mono text-[13px] transition-colors cursor-pointer"
        >
          <Timer size={15} className="text-light-primary" />
          <span className="tabular-nums">{formatTime()}</span>
        </button>

        <span className="w-px h-4 bg-panel-dark-line" aria-hidden="true" />

        <button
          type="button"
          onClick={() => {
            setActiveTab('scratchpad');
            setIsOpen((o) => (activeTab === 'scratchpad' ? !o : true));
          }}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-on-panel-dark-muted hover:bg-panel-dark-line hover:text-on-panel-dark text-sm font-semibold transition-colors cursor-pointer"
        >
          <FileEdit size={15} />
          <span>Scratchpad</span>
        </button>

        <span className="w-px h-4 bg-panel-dark-line" aria-hidden="true" />

        <button
          type="button"
          onClick={() => {
            setActiveTab('tasks');
            setIsOpen((o) => (activeTab === 'tasks' ? !o : true));
          }}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-on-panel-dark-muted hover:bg-panel-dark-line hover:text-on-panel-dark text-sm font-semibold transition-colors cursor-pointer"
        >
          <CheckCircle2 size={15} />
          <span>Quick Vault</span>
        </button>
      </nav>
    </div>
  );
}
