import { useState } from 'react';
import {
  Save, Link as LinkIcon, Code2, FileText, Lightbulb,
  ExternalLink, Plus, CheckCircle2
} from 'lucide-react';
import { isValidDriveUrl } from '../utils/driveUrl';

const PLATFORMS = ['LeetCode', 'Codeforces', 'GFG', 'NeetCode', 'HackerRank', 'InterviewBit', 'Other'];
const DIFFICULTIES = ['Easy', 'Medium', 'Hard'];

const SOLVING_STATUSES = [
  'Solved Independently',
  'Solved With Hint',
  'Solved With Help',
  'Unable To Solve',
];

const MISTAKE_CATEGORIES = [
  'Off-by-one error',
  'Wrong algorithm',
  "Couldn't code it",
  'TLE',
  'Wrong complexity analysis',
  'Pointer confusion',
  'Forgot base case',
  'Edge case missed',
  'Other',
];

const REVISION_INTERVALS = { 1: 1, 2: 3, 3: 7, 4: 14, 5: 30 };

export function ProblemForm({
  mode = 'new',
  form,
  setForm,
  errors,
  setErrors,
  topicSuggestions = [],
  saving = false,
  onConfidenceChange,
  onSubmit,
  onCancel,
}) {
  const [customTopic, setCustomTopic] = useState('');
  const isEdit = mode === 'edit';

  const set = (field, value) => {
    setForm((f) => ({ ...f, [field]: value }));
    if (errors[field]) {
      setErrors((e) => { const n = { ...e }; delete n[field]; return n; });
    }
  };

  const setNested = (section, field, value) => {
    setForm((f) => ({ ...f, [section]: { ...f[section], [field]: value } }));
    const key = `${section}_${field}`;
    if (errors[key]) {
      setErrors((e) => { const n = { ...e }; delete n[key]; return n; });
    }
  };

  const toggleTopic = (topic) => {
    const cur = form.topics || [];
    set('topics', cur.includes(topic) ? cur.filter((t) => t !== topic) : [...cur, topic]);
  };

  const addCustomTopic = () => {
    const val = customTopic.trim();
    if (!val) return;
    if (!(form.topics || []).includes(val)) {
      set('topics', [...(form.topics || []), val]);
    }
    setCustomTopic('');
  };

  const toggleMistake = (cat) => {
    const cur = form.assessment?.mistakeCategories || [];
    setNested(
      'assessment',
      'mistakeCategories',
      cur.includes(cat) ? cur.filter((c) => c !== cat) : [...cur, cat]
    );
  };

  // Merge default suggestions with any already-selected custom topics
  const displayedTopics = Array.from(
    new Set([...(topicSuggestions || []), ...(form.topics || [])])
  ).slice(0, 16);

  const confLevel = form.assessment?.confidenceRating ?? 3;
  const suggestedDays = REVISION_INTERVALS[confLevel] ?? 3;
  const initialNotesValid = isValidDriveUrl(form.initialApproach?.notesUrl);
  const improvedNotesValid = isValidDriveUrl(form.improvedSolution?.notesUrl);

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit();
      }}
      noValidate
      className="max-w-5xl mx-auto flex flex-col gap-6 pb-20 min-w-0"
    >
      {/* ── Page Header ────────────────────────────────────────────────────── */}
      <header className="flex flex-col sm:flex-row sm:items-end justify-between gap-6 pb-6 border-b border-light-outline-variant">
        <div className="flex flex-col gap-1">
          <span className="text-xs font-semibold uppercase tracking-[0.8px] text-light-secondary">
            {isEdit ? 'EDITING JOURNAL ENTRY' : 'NEW JOURNAL ENTRY'}
          </span>
          <h1
            className="text-[28px] lg:text-[34px] font-semibold leading-tight tracking-tight text-light-on-surface"
            style={{ fontFamily: 'var(--font-display)' }}
          >
            {isEdit ? 'Edit Problem' : 'Log New Problem'}
          </h1>
          <p className="text-sm text-light-on-surface-variant mt-0.5">
            {isEdit
              ? `Updating "${form.title}" in your vault.`
              : 'Capture the core intuition, complexity trade-offs, and solution while it is fresh.'}
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onCancel}
            className="inline-flex items-center justify-center px-5 py-2 min-h-12 rounded-lg border border-light-outline-variant bg-light-surface-container-lowest text-light-on-surface text-sm font-semibold hover:bg-light-surface-container-low transition-colors cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center justify-center gap-2 px-6 py-2 min-h-12 rounded-lg bg-light-primary text-light-on-primary text-sm font-semibold hover:bg-light-on-primary-container transition-colors disabled:opacity-60 disabled:cursor-not-allowed cursor-pointer"
          >
            <Save size={18} />
            <span>{saving ? 'Saving…' : isEdit ? 'Save Changes' : 'Save Problem'}</span>
          </button>
        </div>
      </header>

      {/* Global Submission Error */}
      {errors.submit && (
        <div
          role="alert"
          className="p-4 rounded-lg border border-light-error/30 bg-light-error-container text-sm text-light-on-error-container"
        >
          {errors.submit}
        </div>
      )}

      {/* ── 01 · Problem Metadata ──────────────────────────────────────────── */}
      <section className="p-6 rounded-xl border border-light-outline-variant bg-light-surface-container-lowest flex flex-col gap-6">
        <div className="flex flex-col gap-1">
          <span className="text-xs font-semibold uppercase tracking-[0.8px] text-light-secondary">
            01 · PROBLEM METADATA
          </span>
          <h2
            className="text-[20px] font-semibold text-light-on-surface"
            style={{ fontFamily: 'var(--font-display)' }}
          >
            Identity, Platform &amp; Solving Context
          </h2>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
          {/* Title */}
          <label className="md:col-span-8 flex flex-col gap-1.5">
            <span className="text-sm font-semibold text-light-on-surface">
              Problem Title <span className="text-light-primary" aria-hidden="true">*</span>
            </span>
            <input
              type="text"
              required
              autoFocus={!isEdit}
              placeholder="e.g. Binary Tree Maximum Path Sum"
              value={form.title}
              onChange={(e) => set('title', e.target.value)}
              aria-invalid={errors.title ? 'true' : undefined}
              className={`w-full min-h-12 px-4 py-2 rounded-lg border bg-light-surface-container-lowest text-light-on-surface placeholder:text-light-outline text-sm focus:outline-none ${
                errors.title
                  ? 'border-light-error focus:border-light-error focus:ring-1 focus:ring-light-error'
                  : 'border-light-outline-variant focus:border-light-secondary focus:ring-1 focus:ring-light-secondary'
              }`}
            />
            {errors.title && <span className="text-xs text-light-error">{errors.title}</span>}
          </label>

          {/* Platform */}
          <label className="md:col-span-4 flex flex-col gap-1.5">
            <span className="text-sm font-semibold text-light-on-surface">
              Platform <span className="text-light-primary" aria-hidden="true">*</span>
            </span>
            <select
              required
              value={form.platform}
              onChange={(e) => set('platform', e.target.value)}
              aria-invalid={errors.platform ? 'true' : undefined}
              className={`w-full min-h-12 px-4 py-2 rounded-lg border bg-light-surface-container-lowest text-light-on-surface text-sm focus:outline-none cursor-pointer ${
                errors.platform
                  ? 'border-light-error focus:border-light-error focus:ring-1 focus:ring-light-error'
                  : 'border-light-outline-variant focus:border-light-secondary focus:ring-1 focus:ring-light-secondary'
              }`}
            >
              <option value="">Select platform</option>
              {PLATFORMS.map((p) => (
                <option key={p} value={p}>{p}</option>
              ))}
            </select>
            {errors.platform && <span className="text-xs text-light-error">{errors.platform}</span>}
          </label>

          {/* Problem URL */}
          <label className="md:col-span-6 flex flex-col gap-1.5">
            <span className="text-sm font-semibold text-light-on-surface">
              Problem URL <span className="text-light-primary" aria-hidden="true">*</span>
            </span>
            <div className="relative flex items-center">
              <LinkIcon size={18} className="text-light-on-surface-variant absolute left-3 pointer-events-none" />
              <input
                type="url"
                required
                placeholder="https://leetcode.com/problems/..."
                value={form.problemUrl}
                onChange={(e) => set('problemUrl', e.target.value)}
                aria-invalid={errors.problemUrl ? 'true' : undefined}
                className={`w-full min-h-12 pl-10 pr-4 py-2 rounded-lg border bg-light-surface-container-lowest text-light-on-surface placeholder:text-light-outline font-mono text-[13px] focus:outline-none ${
                  errors.problemUrl
                    ? 'border-light-error focus:border-light-error focus:ring-1 focus:ring-light-error'
                    : 'border-light-outline-variant focus:border-light-secondary focus:ring-1 focus:ring-light-secondary'
                }`}
              />
            </div>
            {errors.problemUrl && <span className="text-xs text-light-error">{errors.problemUrl}</span>}
          </label>

          {/* Submission URL */}
          <label className="md:col-span-6 flex flex-col gap-1.5">
            <span className="text-sm font-semibold text-light-on-surface">
              Submission URL <span className="text-sm font-normal text-light-on-surface-variant">(optional)</span>
            </span>
            <div className="relative flex items-center">
              <Code2 size={18} className="text-light-on-surface-variant absolute left-3 pointer-events-none" />
              <input
                type="url"
                placeholder="https://leetcode.com/submissions/detail/..."
                value={form.submissionUrl || ''}
                onChange={(e) => set('submissionUrl', e.target.value)}
                aria-invalid={errors.submissionUrl ? 'true' : undefined}
                className={`w-full min-h-12 pl-10 pr-4 py-2 rounded-lg border bg-light-surface-container-lowest text-light-on-surface placeholder:text-light-outline font-mono text-[13px] focus:outline-none ${
                  errors.submissionUrl
                    ? 'border-light-error focus:border-light-error focus:ring-1 focus:ring-light-error'
                    : 'border-light-outline-variant focus:border-light-secondary focus:ring-1 focus:ring-light-secondary'
                }`}
              />
            </div>
            {errors.submissionUrl && <span className="text-xs text-light-error">{errors.submissionUrl}</span>}
          </label>

          {/* Difficulty Segmented Control */}
          <div className="md:col-span-5 flex flex-col gap-1.5">
            <span className="text-sm font-semibold text-light-on-surface">
              Difficulty <span className="text-light-primary" aria-hidden="true">*</span>
            </span>
            <div
              className="grid grid-cols-3 gap-1 p-1 rounded-lg border border-light-outline-variant bg-light-surface-container-low"
              role="group"
              aria-label="Difficulty"
            >
              {DIFFICULTIES.map((d) => {
                const active = form.difficulty === d;
                const activeStyle =
                  d === 'Easy'
                    ? 'bg-light-secondary-container text-light-on-secondary-container'
                    : d === 'Hard'
                      ? 'bg-light-primary-container text-light-on-primary-container'
                      : 'bg-light-surface-container-lowest text-light-on-surface border border-light-outline-variant';

                return (
                  <button
                    key={d}
                    type="button"
                    aria-pressed={active}
                    onClick={() => set('difficulty', d)}
                    className={`min-h-10 rounded-md text-sm font-semibold transition-colors cursor-pointer ${
                      active ? activeStyle : 'text-light-on-surface-variant hover:text-light-on-surface'
                    }`}
                  >
                    {d}
                  </button>
                );
              })}
            </div>
            {errors.difficulty && <span className="text-xs text-light-error">{errors.difficulty}</span>}
          </div>

          {/* Solving Status */}
          <label className="md:col-span-7 flex flex-col gap-1.5">
            <span className="text-sm font-semibold text-light-on-surface">
              Solving Status <span className="text-light-primary" aria-hidden="true">*</span>
            </span>
            <select
              value={form.status}
              onChange={(e) => set('status', e.target.value)}
              aria-invalid={errors.status ? 'true' : undefined}
              className={`w-full min-h-12 px-4 py-2 rounded-lg border bg-light-surface-container-lowest text-light-on-surface text-sm focus:outline-none cursor-pointer ${
                errors.status
                  ? 'border-light-error focus:border-light-error focus:ring-1 focus:ring-light-error'
                  : 'border-light-outline-variant focus:border-light-secondary focus:ring-1 focus:ring-light-secondary'
              }`}
            >
              <option value="">Select solving status</option>
              {SOLVING_STATUSES.map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
            {errors.status && <span className="text-xs text-light-error">{errors.status}</span>}
          </label>

          {/* Time Taken */}
          <label className="md:col-span-6 flex flex-col gap-1.5">
            <span className="text-sm font-semibold text-light-on-surface">
              Time Taken (minutes)
            </span>
            <input
              type="number"
              min="1"
              max="300"
              placeholder="e.g. 28"
              value={form.timeTaken ?? ''}
              onChange={(e) => set('timeTaken', e.target.value)}
              className="w-full min-h-12 px-4 py-2 rounded-lg border border-light-outline-variant bg-light-surface-container-lowest text-light-on-surface font-mono text-[13px] tabular-nums focus:border-light-secondary focus:ring-1 focus:ring-light-secondary focus:outline-none"
            />
          </label>

          {/* Solved Date */}
          <label className="md:col-span-6 flex flex-col gap-1.5">
            <span className="text-sm font-semibold text-light-on-surface">
              Solved Date <span className="text-light-primary" aria-hidden="true">*</span>
            </span>
            <input
              type="date"
              required
              value={form.solvingDate || ''}
              onChange={(e) => set('solvingDate', e.target.value)}
              aria-invalid={errors.solvingDate ? 'true' : undefined}
              className={`w-full min-h-12 px-4 py-2 rounded-lg border bg-light-surface-container-lowest text-light-on-surface font-mono text-[13px] tabular-nums focus:outline-none ${
                errors.solvingDate
                  ? 'border-light-error focus:border-light-error focus:ring-1 focus:ring-light-error'
                  : 'border-light-outline-variant focus:border-light-secondary focus:ring-1 focus:ring-light-secondary'
              }`}
            />
            {errors.solvingDate && <span className="text-xs text-light-error">{errors.solvingDate}</span>}
          </label>

          {/* Topics Multi-Select Tag Picker */}
          <div className="md:col-span-12 flex flex-col gap-2 pt-3 border-t border-light-outline-variant">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-sm font-semibold text-light-on-surface">
                Topics
              </span>
              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  value={customTopic}
                  onChange={(e) => setCustomTopic(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      addCustomTopic();
                    }
                  }}
                  placeholder="Add custom topic..."
                  className="px-3 py-1.5 rounded-lg border border-light-outline-variant bg-light-surface-container-lowest text-xs text-light-on-surface placeholder:text-light-outline focus:border-light-secondary focus:outline-none"
                />
                <button
                  type="button"
                  onClick={addCustomTopic}
                  disabled={!customTopic.trim()}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-light-outline-variant bg-light-surface-container-low text-xs font-semibold text-light-on-surface hover:bg-light-surface-container disabled:opacity-40 cursor-pointer"
                >
                  <Plus size={13} /> Add
                </button>
              </div>
            </div>

            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Topics multi-select">
              {displayedTopics.map((topic) => {
                const active = (form.topics || []).includes(topic);
                return (
                  <button
                    key={topic}
                    type="button"
                    aria-pressed={active}
                    onClick={() => toggleTopic(topic)}
                    className={`px-3.5 py-1 rounded-full text-sm font-semibold transition-colors cursor-pointer ${
                      active
                        ? 'bg-light-secondary text-light-on-secondary'
                        : 'bg-light-surface-container-low border border-light-outline-variant text-light-on-surface hover:bg-light-surface-container'
                    }`}
                  >
                    {topic}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </section>

      {/* ── 02 · Initial Approach ──────────────────────────────────────────── */}
      <section className="p-6 rounded-xl border border-light-outline-variant bg-light-surface-container-lowest flex flex-col gap-6">
        <div className="flex flex-col gap-1">
          <span className="text-xs font-semibold uppercase tracking-[0.8px] text-light-secondary">
            02 · INITIAL APPROACH
          </span>
          <h2
            className="text-[20px] font-semibold text-light-on-surface"
            style={{ fontFamily: 'var(--font-display)' }}
          >
            First Attempt &amp; Bottlenecks
          </h2>
        </div>

        <label className="flex flex-col gap-1.5">
          <span className="text-sm font-semibold text-light-on-surface">
            Initial Approach
          </span>
          <textarea
            rows={3}
            placeholder="Describe your first intuition and how you structured the solution..."
            value={form.initialApproach?.description || ''}
            onChange={(e) => setNested('initialApproach', 'description', e.target.value)}
            className="w-full p-4 rounded-lg border border-light-outline-variant bg-light-surface-container-lowest text-light-on-surface placeholder:text-light-outline text-sm focus:border-light-secondary focus:ring-1 focus:ring-light-secondary focus:outline-none"
          />
        </label>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <label className="flex flex-col gap-1.5">
            <span className="text-sm font-semibold text-light-on-surface">
              Initial Time Complexity
            </span>
            <input
              type="text"
              placeholder="e.g. O(N^2)"
              value={form.initialApproach?.timeComplexity || ''}
              onChange={(e) => setNested('initialApproach', 'timeComplexity', e.target.value)}
              className="w-full min-h-12 px-4 py-2 rounded-lg border border-light-outline-variant bg-light-surface-container-lowest text-light-on-surface placeholder:text-light-outline font-mono text-[13px] focus:border-light-secondary focus:ring-1 focus:ring-light-secondary focus:outline-none"
            />
          </label>
          <label className="flex flex-col gap-1.5">
            <span className="text-sm font-semibold text-light-on-surface">
              Initial Space Complexity
            </span>
            <input
              type="text"
              placeholder="e.g. O(H)"
              value={form.initialApproach?.spaceComplexity || ''}
              onChange={(e) => setNested('initialApproach', 'spaceComplexity', e.target.value)}
              className="w-full min-h-12 px-4 py-2 rounded-lg border border-light-outline-variant bg-light-surface-container-lowest text-light-on-surface placeholder:text-light-outline font-mono text-[13px] focus:border-light-secondary focus:ring-1 focus:ring-light-secondary focus:outline-none"
            />
          </label>
        </div>

        <label className="flex flex-col gap-1.5">
          <span className="text-sm font-semibold text-light-on-surface">
            Main Difficulty
          </span>
          <textarea
            rows={2}
            placeholder="What tripped you up or slowed you down during the initial attempt?"
            value={form.initialApproach?.mainDifficulty || ''}
            onChange={(e) => setNested('initialApproach', 'mainDifficulty', e.target.value)}
            className="w-full p-4 rounded-lg border border-light-outline-variant bg-light-surface-container-lowest text-light-on-surface placeholder:text-light-outline text-sm focus:border-light-secondary focus:ring-1 focus:ring-light-secondary focus:outline-none"
          />
        </label>

        <div className="flex flex-col gap-1.5">
          <span className="text-sm font-semibold text-light-on-surface">
            Initial Notes URL
          </span>
          <div className="flex gap-2 items-center">
            <div className="relative flex-1 flex items-center">
              <FileText size={18} className="text-light-secondary absolute left-3 pointer-events-none" />
              <input
                type="url"
                placeholder="https://docs.google.com/document/d/... (optional)"
                value={form.initialApproach?.notesUrl || ''}
                onChange={(e) => setNested('initialApproach', 'notesUrl', e.target.value)}
                aria-invalid={errors.initialNotesUrl ? 'true' : undefined}
                className={`w-full min-h-12 pl-10 pr-4 py-2 rounded-lg border bg-light-surface-container-lowest text-light-on-surface placeholder:text-light-outline font-mono text-[13px] focus:outline-none ${
                  errors.initialNotesUrl
                    ? 'border-light-error focus:border-light-error focus:ring-1 focus:ring-light-error'
                    : 'border-light-outline-variant focus:border-light-secondary focus:ring-1 focus:ring-light-secondary'
                }`}
              />
            </div>
            {initialNotesValid && (
              <a
                href={form.initialApproach.notesUrl.trim()}
                target="_blank"
                rel="noopener noreferrer"
                className="shrink-0 inline-flex items-center gap-1.5 px-3 py-2.5 rounded-lg border border-light-secondary/20 bg-light-secondary-container text-light-secondary text-xs font-semibold"
              >
                <ExternalLink size={14} /> Open
              </a>
            )}
          </div>
          {errors.initialNotesUrl ? (
            <span className="text-xs text-light-error">{errors.initialNotesUrl}</span>
          ) : (
            <span className="text-xs text-light-on-surface-variant">
              Optional · Paste a drive.google.com or docs.google.com link to your scratchpad or whiteboard diagram.
            </span>
          )}
        </div>
      </section>

      {/* ── 03 · Improved Solution & Key Insight ───────────────────────────── */}
      <section className="p-6 rounded-xl border border-light-outline-variant bg-light-surface-container-lowest flex flex-col gap-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex flex-col gap-1">
            <span className="text-xs font-semibold uppercase tracking-[0.8px] text-light-secondary">
              03 · IMPROVED SOLUTION &amp; KEY INSIGHT
            </span>
            <h2
              className="text-[20px] font-semibold text-light-on-surface"
              style={{ fontFamily: 'var(--font-display)' }}
            >
              Optimal Solution Review
            </h2>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <span className="text-sm font-semibold text-light-on-surface">
              Reviewed better solution
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={Boolean(form.improvedSolution?.reviewed)}
              aria-label="Reviewed better solution"
              onClick={() => setNested('improvedSolution', 'reviewed', !form.improvedSolution?.reviewed)}
              className={`relative inline-flex items-center w-14 h-8 rounded-full p-1 transition-colors cursor-pointer ${
                form.improvedSolution?.reviewed ? 'bg-light-secondary' : 'bg-light-outline'
              }`}
            >
              <span
                className={`w-6 h-6 rounded-full bg-light-on-secondary transition-transform ${
                  form.improvedSolution?.reviewed ? 'translate-x-6' : 'translate-x-0'
                }`}
              />
            </button>
          </div>
        </div>

        {form.improvedSolution?.reviewed && (
          <div className="flex flex-col gap-4 pt-4 border-t border-light-outline-variant">
            <label className="flex flex-col gap-1.5">
              <span className="text-sm font-semibold text-light-on-surface">
                Improved Approach
              </span>
              <textarea
                rows={3}
                placeholder="Summarize the optimal algorithm and why it improves complexity..."
                value={form.improvedSolution?.description || ''}
                onChange={(e) => setNested('improvedSolution', 'description', e.target.value)}
                className="w-full p-4 rounded-lg border border-light-outline-variant bg-light-surface-container-lowest text-light-on-surface placeholder:text-light-outline text-sm focus:border-light-secondary focus:ring-1 focus:ring-light-secondary focus:outline-none"
              />
            </label>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <label className="flex flex-col gap-1.5">
                <span className="text-sm font-semibold text-light-on-surface">
                  Improved Time Complexity
                </span>
                <input
                  type="text"
                  placeholder="e.g. O(N)"
                  value={form.improvedSolution?.timeComplexity || ''}
                  onChange={(e) => setNested('improvedSolution', 'timeComplexity', e.target.value)}
                  className="w-full min-h-12 px-4 py-2 rounded-lg border border-light-outline-variant bg-light-surface-container-lowest text-light-on-surface placeholder:text-light-outline font-mono text-[13px] focus:border-light-secondary focus:ring-1 focus:ring-light-secondary focus:outline-none"
                />
              </label>
              <label className="flex flex-col gap-1.5">
                <span className="text-sm font-semibold text-light-on-surface">
                  Improved Space Complexity
                </span>
                <input
                  type="text"
                  placeholder="e.g. O(H)"
                  value={form.improvedSolution?.spaceComplexity || ''}
                  onChange={(e) => setNested('improvedSolution', 'spaceComplexity', e.target.value)}
                  className="w-full min-h-12 px-4 py-2 rounded-lg border border-light-outline-variant bg-light-surface-container-lowest text-light-on-surface placeholder:text-light-outline font-mono text-[13px] focus:border-light-secondary focus:ring-1 focus:ring-light-secondary focus:outline-none"
                />
              </label>
            </div>

            <div className="flex flex-col gap-1.5">
              <span className="text-sm font-semibold text-light-on-surface">
                Improved Notes URL
              </span>
              <div className="flex gap-2 items-center">
                <div className="relative flex-1 flex items-center">
                  <FileText size={18} className="text-light-secondary absolute left-3 pointer-events-none" />
                  <input
                    type="url"
                    placeholder="https://drive.google.com/file/d/... (optional)"
                    value={form.improvedSolution?.notesUrl || ''}
                    onChange={(e) => setNested('improvedSolution', 'notesUrl', e.target.value)}
                    aria-invalid={errors.improvedNotesUrl ? 'true' : undefined}
                    className={`w-full min-h-12 pl-10 pr-4 py-2 rounded-lg border bg-light-surface-container-lowest text-light-on-surface placeholder:text-light-outline font-mono text-[13px] focus:outline-none ${
                      errors.improvedNotesUrl
                        ? 'border-light-error focus:border-light-error focus:ring-1 focus:ring-light-error'
                        : 'border-light-outline-variant focus:border-light-secondary focus:ring-1 focus:ring-light-secondary'
                    }`}
                  />
                </div>
                {improvedNotesValid && (
                  <a
                    href={form.improvedSolution.notesUrl.trim()}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="shrink-0 inline-flex items-center gap-1.5 px-3 py-2.5 rounded-lg border border-light-secondary/20 bg-light-secondary-container text-light-secondary text-xs font-semibold"
                  >
                    <ExternalLink size={14} /> Open
                  </a>
                )}
              </div>
              {errors.improvedNotesUrl && (
                <span className="text-xs text-light-error">{errors.improvedNotesUrl}</span>
              )}
            </div>

            <label className="p-4 rounded-lg border border-light-secondary/30 bg-light-secondary-container/50 flex flex-col gap-1.5">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-[0.8px] text-light-on-secondary-container">
                <Lightbulb size={15} />
                <span>KEY INSIGHT</span>
              </span>
              <input
                type="text"
                placeholder="One-sentence takeaway to remember during revision..."
                value={form.improvedSolution?.keyInsight || ''}
                onChange={(e) => setNested('improvedSolution', 'keyInsight', e.target.value)}
                className="w-full min-h-12 px-4 py-2 rounded-lg border border-light-outline-variant bg-light-surface-container-lowest text-light-on-surface placeholder:text-light-outline text-sm focus:border-light-secondary focus:ring-1 focus:ring-light-secondary focus:outline-none"
              />
            </label>
          </div>
        )}
      </section>

      {/* ── 04 · Mistake Categories ────────────────────────────────────────── */}
      <section className="p-6 rounded-xl border border-light-outline-variant bg-light-surface-container-lowest flex flex-col gap-4">
        <div className="flex flex-col gap-1">
          <span className="text-xs font-semibold uppercase tracking-[0.8px] text-light-secondary">
            04 · MISTAKE CATEGORIES
          </span>
          <h2
            className="text-[20px] font-semibold text-light-on-surface"
            style={{ fontFamily: 'var(--font-display)' }}
          >
            Tag Mistakes
          </h2>
        </div>

        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Mistake categories">
          {MISTAKE_CATEGORIES.map((cat) => {
            const active = (form.assessment?.mistakeCategories || []).includes(cat);
            return (
              <button
                key={cat}
                type="button"
                aria-pressed={active}
                onClick={() => toggleMistake(cat)}
                className={`px-3.5 py-1.5 rounded-full border text-sm font-semibold transition-colors cursor-pointer ${
                  active
                    ? 'bg-light-primary-container border-light-primary/30 text-light-on-primary-container'
                    : 'bg-light-surface-container-low border-light-outline-variant text-light-on-surface hover:bg-light-surface-container'
                }`}
              >
                {cat}
              </button>
            );
          })}
        </div>
      </section>

      {/* ── 05 · Self-Assessment & Revision ────────────────────────────────── */}
      <section className="p-6 rounded-xl border border-light-outline-variant bg-light-surface-container-low flex flex-col gap-6">
        <div className="flex flex-col gap-1">
          <span className="text-xs font-semibold uppercase tracking-[0.8px] text-light-secondary">
            05 · SELF-ASSESSMENT &amp; REVISION
          </span>
          <h2
            className="text-[20px] font-semibold text-light-on-surface"
            style={{ fontFamily: 'var(--font-display)' }}
          >
            Confidence &amp; Next Revision
          </h2>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-end">
          {/* Confidence Level (1-5) */}
          <div className="md:col-span-6 flex flex-col gap-1.5">
            <span className="text-sm font-semibold text-light-on-surface">
              Confidence Level (1–5)
            </span>
            <div
              className="grid grid-cols-5 gap-1 p-1 rounded-lg border border-light-outline-variant bg-light-surface-container-lowest"
              role="group"
              aria-label="Confidence level"
            >
              {[1, 2, 3, 4, 5].map((lvl) => {
                const active = confLevel === lvl;
                return (
                  <button
                    key={lvl}
                    type="button"
                    aria-pressed={active}
                    onClick={() => onConfidenceChange(lvl)}
                    className={`min-h-10 rounded-md font-mono text-[13px] tabular-nums transition-colors cursor-pointer ${
                      active
                        ? 'bg-light-secondary text-light-on-secondary font-semibold'
                        : 'text-light-on-surface-variant hover:text-light-on-surface'
                    }`}
                  >
                    {lvl}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Next Revision Date */}
          <label className="md:col-span-6 flex flex-col gap-1.5">
            <span className="text-sm font-semibold text-light-on-surface">
              Next Revision Date
            </span>
            <input
              type="date"
              value={form.assessment?.nextRevisionDate || ''}
              onChange={(e) => setNested('assessment', 'nextRevisionDate', e.target.value)}
              className="w-full min-h-12 px-4 py-2 rounded-lg border border-light-outline-variant bg-light-surface-container-lowest text-light-on-surface font-mono text-[13px] tabular-nums focus:border-light-secondary focus:ring-1 focus:ring-light-secondary focus:outline-none"
            />
          </label>

          {/* Can Solve Independently Toggle */}
          <div className="md:col-span-12 flex items-center justify-between gap-4 p-4 rounded-lg border border-light-outline-variant bg-light-surface-container-lowest min-h-12">
            <div className="flex flex-col gap-0.5">
              <span className="text-sm font-semibold text-light-on-surface">
                Can solve independently
              </span>
              <span className="text-xs text-light-on-surface-variant">
                Mark when you can implement the optimal solution from scratch without hints.
              </span>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={Boolean(form.assessment?.canSolveAgain)}
              aria-label="Can solve independently"
              onClick={() => setNested('assessment', 'canSolveAgain', !form.assessment?.canSolveAgain)}
              className={`shrink-0 relative inline-flex items-center w-14 h-8 rounded-full p-1 transition-colors cursor-pointer ${
                form.assessment?.canSolveAgain ? 'bg-light-secondary' : 'bg-light-outline'
              }`}
            >
              <span
                className={`w-6 h-6 rounded-full bg-light-on-secondary transition-transform ${
                  form.assessment?.canSolveAgain ? 'translate-x-6' : 'translate-x-0'
                }`}
              />
            </button>
          </div>
        </div>

        <p className="text-sm text-light-on-surface-variant tabular-nums">
          Suggested interval: {suggestedDays} {suggestedDays === 1 ? 'day' : 'days'} (Next revision on{' '}
          <span className="font-mono">{form.assessment?.nextRevisionDate || '—'}</span> · Confidence {confLevel}/5)
        </p>
      </section>

      {/* ── Bottom Action Bar ──────────────────────────────────────────────── */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pt-4 border-t border-light-outline-variant">
        <span className="text-sm text-light-on-surface-variant flex items-center gap-1.5">
          <CheckCircle2 size={16} className="text-light-secondary" />
          Stored in your DSA Vault journal.
        </span>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onCancel}
            className="inline-flex items-center justify-center px-5 py-2 min-h-12 rounded-lg border border-light-outline-variant bg-light-surface-container-lowest text-light-on-surface text-sm font-semibold hover:bg-light-surface-container-low transition-colors cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center justify-center gap-2 px-6 py-2 min-h-12 rounded-lg bg-light-primary text-light-on-primary text-sm font-semibold hover:bg-light-on-primary-container transition-colors disabled:opacity-60 disabled:cursor-not-allowed cursor-pointer"
          >
            <Save size={18} />
            <span>{saving ? 'Saving…' : isEdit ? 'Save Changes' : 'Save Problem'}</span>
          </button>
        </div>
      </div>
    </form>
  );
}
