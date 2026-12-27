import { useState, useEffect } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { format, addDays } from 'date-fns';
import { problemService } from '../services/problemService';
import { validateDriveUrl } from '../utils/driveUrl';
import { ProblemForm } from '../components/ProblemForm';

const TOPIC_SUGGESTIONS = [
  'Array', 'String', 'Hash Map', 'Two Pointers', 'Sliding Window',
  'Stack', 'Queue', 'Linked List', 'Tree', 'BFS', 'DFS',
  'Backtracking', 'Dynamic Programming', 'Greedy', 'Binary Search',
  'Heap', 'Graph', 'Trie', 'Divide & Conquer', 'Union Find',
];

const REVISION_INTERVALS = { 1: 1, 2: 3, 3: 7, 4: 14, 5: 30 };

const computeRevisionDate = (confidence) =>
  format(addDays(new Date(), REVISION_INTERVALS[confidence] ?? 1), 'yyyy-MM-dd');

const makeInitialForm = () => ({
  title: '',
  platform: '',
  problemUrl: '',
  submissionUrl: '',
  difficulty: 'Medium',
  topics: [],
  solvingDate: format(new Date(), 'yyyy-MM-dd'),
  timeTaken: '',
  status: 'Solved Independently',
  initialApproach: {
    description: '',
    timeComplexity: '',
    spaceComplexity: '',
    notesUrl: '',
    mainDifficulty: '',
  },
  improvedSolution: {
    reviewed: false,
    description: '',
    timeComplexity: '',
    spaceComplexity: '',
    notesUrl: '',
    keyInsight: '',
  },
  assessment: {
    confidenceRating: 3,
    canSolveAgain: true,
    mistakeCategories: [],
    nextRevisionDate: computeRevisionDate(3),
  },
});

function validateForm(form) {
  const errs = {};
  if (!form.title.trim()) errs.title = 'Problem title is required.';
  if (!form.platform) errs.platform = 'Platform is required.';
  if (!form.difficulty) errs.difficulty = 'Difficulty is required.';
  if (!form.problemUrl.trim()) {
    errs.problemUrl = 'Problem URL is required.';
  } else {
    try { new URL(form.problemUrl); } catch { errs.problemUrl = 'Enter a valid URL.'; }
  }
  if (!form.solvingDate) errs.solvingDate = 'Date solved is required.';
  if (!form.status) errs.status = 'Solving status is required.';
  if (form.submissionUrl?.trim()) {
    try { new URL(form.submissionUrl); } catch { errs.submissionUrl = 'Enter a valid URL or leave blank.'; }
  }
  const initDriveErr = validateDriveUrl(form.initialApproach?.notesUrl);
  if (initDriveErr) errs.initialNotesUrl = initDriveErr;
  const impDriveErr = validateDriveUrl(form.improvedSolution?.notesUrl);
  if (impDriveErr) errs.improvedNotesUrl = impDriveErr;
  return errs;
}

export default function AddProblem() {
  const [form, setForm] = useState(makeInitialForm);
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [topicSuggestions, setTopicSuggestions] = useState(TOPIC_SUGGESTIONS);
  const navigate = useNavigate();
  const location = useLocation();

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const timeFromQuery = params.get('timeTaken') || location.state?.timeTaken;
    if (timeFromQuery) {
      setForm((f) => ({ ...f, timeTaken: String(timeFromQuery) }));
    }
  }, [location.search, location.state]);

  useEffect(() => {
    problemService.getTopics()
      .then((data) => {
        if (Array.isArray(data) && data.length > 0) {
          setTopicSuggestions(data);
        }
      })
      .catch(() => {});
  }, []);

  const handleConfidenceChange = (v) => {
    setForm((f) => ({
      ...f,
      assessment: {
        ...f.assessment,
        confidenceRating: v,
        nextRevisionDate: computeRevisionDate(v),
      },
    }));
  };

  const handleSubmit = async () => {
    const errs = validateForm(form);
    if (Object.keys(errs).length) {
      setErrors(errs);
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }

    setSaving(true);
    try {
      await problemService.create(form);
      setSaved(true);
      setTimeout(() => navigate('/library'), 1200);
    } catch {
      setErrors({ submit: 'Failed to save. Your input has been preserved. Please try again.' });
      setSaving(false);
    }
  };

  if (saved) {
    return (
      <div className="flex flex-col items-center justify-center py-24 gap-4">
        <div className="w-16 h-16 bg-light-secondary-container text-light-secondary rounded-full flex items-center justify-center text-3xl border border-light-secondary/20">
          ✓
        </div>
        <p className="text-lg font-semibold text-light-on-surface">Problem saved!</p>
        <p className="text-sm text-light-on-surface-variant">Redirecting to your library…</p>
      </div>
    );
  }

  return (
    <ProblemForm
      mode="new"
      form={form}
      setForm={setForm}
      errors={errors}
      setErrors={setErrors}
      topicSuggestions={topicSuggestions}
      saving={saving}
      onConfidenceChange={handleConfidenceChange}
      onSubmit={handleSubmit}
      onCancel={() => navigate('/library')}
    />
  );
}
